import { prisma } from '../../../config/prisma.js';
import { AREAS, can, PERMISSIONS, ROLES, rolesIn } from '../../../permissions/permissions.js';
import { assertOfficeAccess, officeForNew, officeWhere } from '../../../permissions/scope.js';
import { diff, writeAudit } from '../../../utils/audit.js';
import { nextDocNo } from '../../../utils/docNumbers.js';
import { badRequest, forbidden, notFound } from '../../../utils/errors.js';
import { D } from '../../../utils/weights.js';
import { registerApprovalHandler, requestApproval } from '../../shared/approvals/approvals.service.js';
import { registerAttachable } from '../../shared/attachments/attachments.service.js';
import { completeItem, sampleWeights, stockWeights } from './pieces.js';

const MODULE = 'bullion';
const TABLE = 'bullion_reception';
const EDITABLE = ['received', 'in_lab', 'tested'];

// ---------------------------------------------------------------------------------------------
// Helpers

const isManager = (user) => rolesIn(user, MODULE).some((c) => c === ROLES.ADMIN || c === ROLES.INVENTORY_MANAGER);

async function openApproval(db, receptionId) {
  return db.approval_request.findFirst({
    where: { table_name: TABLE, record_id: receptionId, status: { in: ['pending', 'returned'] } },
    select: { id: true, status: true },
  });
}

async function checkParty(db, partyId) {
  const p = await db.party.findUnique({ where: { id: partyId }, select: { is_active: true, approval_status: true } });
  if (!p) throw badRequest('BAD_REFERENCE', 'Supplier/customer not found.');
  if (!p.is_active || p.approval_status === 'rejected') throw badRequest('PARTY_INACTIVE', 'This supplier/customer is not active.');
}

async function agentOfParty(db, partyId) {
  const p = await db.party.findUnique({ where: { id: partyId }, select: { agent_id: true } });
  return p?.agent_id ?? null;
}

/**
 * The lab report that counts for a piece: the one the user chose (after a retest), else the
 * latest one (decided 2026-12-11). Stock, invoices and processes all use this.
 */
export async function latestLab(db, receptionItemId) {
  const item = await db.bullion_reception_item.findUnique({ where: { id: receptionItemId }, select: { counting_lab_report_id: true } });
  if (item?.counting_lab_report_id) return db.bullion_lab_report.findUnique({ where: { id: item.counting_lab_report_id } });
  return db.bullion_lab_report.findFirst({
    where: { reception_item_id: receptionItemId },
    orderBy: [{ tested_at: 'desc' }, { id: 'desc' }],
  });
}

// ---------------------------------------------------------------------------------------------
// Stock: each piece has a stock record with an `in` movement; a kept sample has its own.

async function newStock(tx, { reception, item, user, itemType, weights, movementStatus }) {
  const stock = await tx.bullion_inventory.create({
    data: {
      stock_code: await nextDocNo(tx, { docType: 'ST', locationId: reception.location_id, at: reception.received_at }),
      metal: reception.metal,
      location_id: reception.location_id,
      reception_item_id: item.id,
      owner_party_id: reception.entry_type === 'inventory_only' ? reception.party_id : null,
      item_type: itemType,
      ...weights,
      status: 'in_stock',
      created_by: user.id,
      updated_by: user.id,
    },
  });
  await tx.bullion_inventory_movement.create({
    data: {
      inventory_id: stock.id,
      movement_type: 'in',
      to_location_id: reception.location_id,
      weight_g: weights.net_weight_g,
      moved_at: reception.received_at,
      status: movementStatus,
      ...(movementStatus === 'completed' && { approved_by: user.id, approved_at: new Date() }),
      created_by: user.id,
      updated_by: user.id,
    },
  });
  return stock;
}

async function removeStock(tx, stockId) {
  await tx.bullion_inventory_movement.deleteMany({ where: { inventory_id: stockId } });
  await tx.bullion_inventory.delete({ where: { id: stockId } });
}

/** Keeps a piece's stock records in step with the piece (until it is invoiced). */
export async function syncStock(tx, reception, item, user) {
  if (item.status === 'invoiced') return;
  const stocks = await tx.bullion_inventory.findMany({ where: { reception_item_id: item.id } });
  const piece = stocks.find((s) => s.item_type !== 'sample');
  const sample = stocks.find((s) => s.item_type === 'sample');
  const movementStatus = (await openApproval(tx, reception.id)) ? 'pending' : 'completed';

  const { source: _source, ...w } = stockWeights(item, await latestLab(tx, item.id));
  if (piece) {
    await tx.bullion_inventory.update({ where: { id: piece.id }, data: { ...w, item_type: item.item_type, updated_at: new Date(), updated_by: user.id } });
    await tx.bullion_inventory_movement.updateMany({
      where: { inventory_id: piece.id, movement_type: 'in' },
      data: { weight_g: w.net_weight_g, updated_at: new Date(), updated_by: user.id },
    });
  } else {
    await newStock(tx, { reception, item, user, itemType: item.item_type, weights: w, movementStatus });
  }

  const sw = sampleWeights(item, w.purity_pct);
  if (sw && sample) {
    await tx.bullion_inventory.update({ where: { id: sample.id }, data: { ...sw, updated_at: new Date(), updated_by: user.id } });
    await tx.bullion_inventory_movement.updateMany({ where: { inventory_id: sample.id, movement_type: 'in' }, data: { weight_g: sw.net_weight_g } });
  } else if (sw) {
    await newStock(tx, { reception, item, user, itemType: 'sample', weights: sw, movementStatus });
  } else if (sample) {
    await removeStock(tx, sample.id);
  }
}

async function setMovements(tx, receptionId, from, data) {
  const stocks = await tx.bullion_inventory.findMany({
    where: { bullion_reception_item: { reception_id: receptionId } },
    select: { id: true },
  });
  await tx.bullion_inventory_movement.updateMany({
    where: { inventory_id: { in: stocks.map((s) => s.id) }, movement_type: 'in', status: from },
    data: { ...data, updated_at: new Date() },
  });
  return stocks;
}

/** Cancelling (or rejecting) a reception: stock leaves, pending movements are rejected. */
async function cancelEffects(tx, receptionId, user, reason) {
  const stocks = await setMovements(tx, receptionId, 'pending', { status: 'rejected', updated_by: user.id });
  const reception = await tx.bullion_reception.findUnique({ where: { id: receptionId } });
  const now = new Date();
  for (const s of stocks) {
    // Stock that had already counted gets a movement out, so its history stays complete.
    const counted = await tx.bullion_inventory_movement.count({ where: { inventory_id: s.id, movement_type: 'in', status: 'completed' } });
    if (counted) {
      const stock = await tx.bullion_inventory.findUnique({ where: { id: s.id }, select: { net_weight_g: true } });
      await tx.bullion_inventory_movement.create({
        data: {
          inventory_id: s.id,
          movement_type: 'return_out',
          from_location_id: reception.location_id,
          weight_g: stock.net_weight_g,
          moved_at: now,
          status: 'completed',
          approved_by: user.id,
          approved_at: now,
          remarks: reason ?? null,
          created_by: user.id,
          updated_by: user.id,
        },
      });
    }
  }
  await tx.bullion_inventory.updateMany({
    where: { id: { in: stocks.map((s) => s.id) } },
    data: { status: 'returned', updated_at: now, updated_by: user.id },
  });
  await tx.bullion_reception_item.updateMany({ where: { reception_id: receptionId }, data: { status: 'returned', updated_at: now, updated_by: user.id } });
  await tx.bullion_reception.update({ where: { id: receptionId }, data: { status: 'cancelled', updated_at: now, updated_by: user.id } });
}

// What a decision on a reception does.
registerApprovalHandler(TABLE, {
  approve: async (tx, request, actor) => {
    await setMovements(tx, request.record_id, 'pending', { status: 'completed', approved_by: actor.id, approved_at: new Date(), updated_by: actor.id });
  },
  reject: (tx, request, actor) => cancelEffects(tx, request.record_id, actor, request.decision_note),
  cancel: (tx, request, actor) => cancelEffects(tx, request.record_id, actor, request.decision_note),
  // return: nothing changes; the Inventory Assistant edits and resubmits.
});

// Files on a reception (delivery note, photos): visible to whoever can see the reception,
// added or removed by whoever may change it.
registerAttachable(TABLE, async (db, recordId, user) => {
  const r = await db.bullion_reception.findUnique({ where: { id: recordId }, select: { location_id: true, status: true, created_by: true } });
  const scope = officeWhere(user, MODULE);
  const visible = r && can(user, PERMISSIONS.BULLION_RECEPTION_VIEW, MODULE) && (!('location_id' in scope) || scope.location_id === r.location_id);
  if (!visible) return { canView: false };
  // Whoever makes purchase invoices may attach files to a reception they made through an invoice, while it is still just received.
  const own = can(user, PERMISSIONS.BULLION_INVOICE_MANAGE, MODULE) && r.created_by === user.id && r.status === 'received';
  return { canView: true, canEdit: (can(user, PERMISSIONS.BULLION_RECEPTION_MANAGE, MODULE) && r.status !== 'cancelled') || own };
});

/**
 * A reception's status follows its pieces: any piece at the lab → in_lab; every piece tested
 * (or invoiced) → tested; otherwise received. Invoiced/closed/cancelled are set elsewhere.
 */
export async function refreshStatus(tx, receptionId, user) {
  const r = await tx.bullion_reception.findUnique({ where: { id: receptionId }, select: { status: true } });
  if (!EDITABLE.includes(r.status)) return;
  const items = await tx.bullion_reception_item.findMany({ where: { reception_id: receptionId, status: { not: 'returned' } }, select: { status: true } });
  if (!items.length) return;
  const status = items.some((i) => i.status === 'in_lab')
    ? 'in_lab'
    : items.every((i) => ['tested', 'invoiced'].includes(i.status))
      ? 'tested'
      : 'received';
  if (status !== r.status) {
    await tx.bullion_reception.update({ where: { id: receptionId }, data: { status, updated_at: new Date(), updated_by: user.id } });
  }
}

/** Marks pieces as sent to the lab (they appear in the lab queue as "at the lab"). */
export async function sendToLab(user, id, itemIds) {
  await prisma.$transaction(async (tx) => {
    await editable(tx, user, id);
    const items = await tx.bullion_reception_item.findMany({ where: { reception_id: id, id: { in: itemIds } } });
    if (items.length !== itemIds.length) throw notFound('Piece not found.');
    const wrong = items.find((i) => i.status !== 'received');
    if (wrong) throw badRequest('PIECE_STATUS', `Piece ${wrong.line_no} is ${wrong.status}.`);
    await tx.bullion_reception_item.updateMany({ where: { id: { in: itemIds } }, data: { status: 'in_lab', updated_at: new Date(), updated_by: user.id } });
    await refreshStatus(tx, id, user);
    await writeAudit(tx, { userId: user.id, action: 'send_to_lab', tableName: TABLE, recordId: id, changes: { lines: items.map((i) => i.line_no) } });
  });
  return get(user, id);
}

// ---------------------------------------------------------------------------------------------
// Reading

const itemSelect = {
  id: true,
  line_no: true,
  item_type: true,
  description: true,
  declared_gross_weight_g: true,
  declared_net_weight_g: true,
  declared_fine_weight_g: true,
  declared_purity_pct: true,
  declared_karat: true,
  declared_water_weight_g: true,
  declared_density: true,
  office_gross_weight_g: true,
  office_net_weight_g: true,
  office_fine_weight_g: true,
  office_purity_pct: true,
  office_karat: true,
  office_water_weight_g: true,
  office_density: true,
  office_test_method: true,
  office_tested_by: true,
  office_tested_at: true,
  weight_before_sampling_g: true,
  sample_weight_g: true,
  weight_after_sampling_g: true,
  net_loss_g: true,
  sample_disposition: true,
  status: true,
  remarks: true,
  counting_lab_report_id: true,
  bullion_lab_report: {
    orderBy: [{ tested_at: 'desc' }, { id: 'desc' }],
    select: {
      id: true, report_no: true, test_method: true, tested_at: true, purity_pct: true, fine_weight_g: true, net_weight_g: true, lab_ref: true,
      lab: { select: { id: true, code: true, name: true } },
    },
  },
  bullion_inventory: {
    orderBy: { id: 'asc' },
    select: {
      id: true,
      stock_code: true,
      item_type: true,
      gross_weight_g: true,
      net_weight_g: true,
      fine_weight_g: true,
      purity_pct: true,
      owner_party_id: true,
      status: true,
      bullion_inventory_movement: { where: { movement_type: 'in' }, select: { status: true }, take: 1 },
    },
  },
};

const select = {
  id: true,
  reception_no: true,
  ledger_ref: true,
  metal: true,
  entry_type: true,
  status: true,
  received_at: true,
  agreed_karat: true,
  agreed_purity_ppt: true,
  delivered_by_name: true,
  delivered_by_phone: true,
  remarks: true,
  created_at: true,
  updated_at: true,
  location: { select: { id: true, code: true, name: true, address: true, city: true, country: true, phone: true } },
  party: { select: { id: true, party_code: true, name: true, approval_status: true } },
  agent: { select: { id: true, agent_code: true, name: true } },
  user_bullion_reception_received_byTouser: { select: { id: true, first_name: true, last_name: true } },
};

function presentItem(item) {
  const { bullion_inventory: stocks, bullion_lab_report: reports, ...rest } = item;
  return {
    ...rest,
    lab_reports: reports, // newest first
    // The report that counts: the one chosen after a retest, else the latest.
    latest_lab: reports.find((r) => r.id === rest.counting_lab_report_id) ?? reports[0] ?? null,
    stock: stocks.map(({ bullion_inventory_movement: m, ...s }) => ({ ...s, counted: m[0]?.status === 'completed' })),
  };
}

function present(row) {
  const { user_bullion_reception_received_byTouser: received_by, bullion_reception_item: items, ...rest } = row;
  return { ...rest, received_by, ...(items && { items: items.map(presentItem) }) };
}

export async function list(user, { search, status, metal, entry_type, party_id, location_id, from, to, page, page_size }) {
  const where = {
    AND: [
      officeWhere(user, MODULE),
      status ? { status } : {},
      metal ? { metal } : {},
      entry_type ? { entry_type } : {},
      party_id ? { party_id } : {},
      location_id ? { location_id } : {},
      from || to ? { received_at: { ...(from && { gte: from }), ...(to && { lte: to }) } } : {},
      search
        ? { OR: [{ reception_no: { contains: search, mode: 'insensitive' } }, { ledger_ref: { contains: search, mode: 'insensitive' } }, { party: { name: { contains: search, mode: 'insensitive' } } }] }
        : {},
    ],
  };
  const [total, rows] = await prisma.$transaction([
    prisma.bullion_reception.count({ where }),
    prisma.bullion_reception.findMany({
      where,
      select: { ...select, _count: { select: { bullion_reception_item: true } } },
      orderBy: [{ received_at: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * page_size,
      take: page_size,
    }),
  ]);
  // Gross weight per reception: the office weight where tested, else the declared one.
  const items = await prisma.bullion_reception_item.findMany({
    where: { reception_id: { in: rows.map((r) => r.id) } },
    select: { reception_id: true, office_gross_weight_g: true, declared_gross_weight_g: true },
  });
  const gross = new Map();
  for (const i of items) {
    const w = i.office_gross_weight_g ?? i.declared_gross_weight_g;
    if (w != null) gross.set(i.reception_id, D(gross.get(i.reception_id)).plus(w));
  }
  return {
    total,
    page,
    page_size,
    data: rows.map(({ _count, ...r }) => ({
      ...present(r),
      piece_count: _count.bullion_reception_item,
      gross_weight_g: gross.has(r.id) ? gross.get(r.id).toString() : null,
    })),
  };
}

export async function get(user, id, db = prisma) {
  const row = await db.bullion_reception.findUnique({
    where: { id },
    select: { ...select, bullion_reception_item: { select: itemSelect, orderBy: { line_no: 'asc' } } },
  });
  if (!row) throw notFound('Reception not found.');
  assertOfficeAccess(user, MODULE, row.location.id, 'Reception');
  return { ...present(row), approval_request: await openApproval(db, id) };
}

// ---------------------------------------------------------------------------------------------
// Writing

function officeTestStamp(user, before, after) {
  const officeKeys = Object.keys(after).filter((k) => k.startsWith('office_') && !['office_tested_by', 'office_tested_at'].includes(k));
  const changed = officeKeys.some((k) => String(before?.[k] ?? '') !== String(after[k] ?? ''));
  const any = officeKeys.some((k) => after[k] != null);
  if (!changed) return {};
  return any ? { office_tested_by: user.id, office_tested_at: new Date() } : { office_tested_by: null, office_tested_at: null };
}

export async function create(user, body) {
  const id = await prisma.$transaction((tx) => createIn(tx, user, body));
  return get(user, id);
}

/**
 * A purchase invoice that brings its own bars (invoices `new_bars`): the same reception, made in the
 * invoice's transaction and counted at once, with no separate stock approval (decided 2026-12-19: the
 * person saving the invoice is responsible for it). Returns the reception id.
 */
export const createForInvoice = (tx, user, body) => createIn(tx, user, body, { skipApproval: true, via: 'invoice' });

async function createIn(tx, user, body, { skipApproval = false, via = null } = {}) {
  const { items, location_id: requested, ...header } = body;
  {
    const locationId = officeForNew(user, MODULE, requested);
    const office = await tx.location.findUnique({ where: { id: locationId } });
    if (!office || !office.is_active) throw badRequest('OFFICE_INACTIVE', 'This office is not active.');
    if (office.bullion_inventory_only && header.entry_type !== 'inventory_only') {
      throw badRequest('INVENTORY_ONLY_OFFICE', `Office ${office.code} makes inventory-only receptions.`);
    }
    await checkParty(tx, header.party_id);
    // The agent comes from the supplier/customer's own agent (decided 2026-12-16), not from the form.
    header.agent_id = await agentOfParty(tx, header.party_id);

    const received_at = header.received_at ?? new Date();
    const reception = await tx.bullion_reception.create({
      data: {
        ...header,
        received_at,
        location_id: locationId,
        reception_no: await nextDocNo(tx, { docType: 'RC', locationId, at: received_at }),
        received_by: user.id,
        status: 'received',
        created_by: user.id,
        updated_by: user.id,
      },
    });

    // Approval first, so the stock movements start as pending when one is needed.
    const request = skipApproval
      ? null
      : await requestApproval(tx, user, {
          module: MODULE,
          tableName: TABLE,
          recordId: reception.id,
          action: 'create',
          proposedChanges: { reception_no: reception.reception_no, pieces: items.length },
          locationId,
          area: AREAS.STOCK,
        });

    let line = 0;
    for (const raw of items) {
      const data = completeItem(header.metal, raw);
      const item = await tx.bullion_reception_item.create({
        data: {
          ...data,
          ...officeTestStamp(user, null, data),
          reception_id: reception.id,
          line_no: ++line,
          status: 'received',
          created_by: user.id,
          updated_by: user.id,
        },
      });
      await syncStock(tx, reception, item, user);
    }
    await writeAudit(tx, {
      userId: user.id,
      action: 'create',
      tableName: TABLE,
      recordId: reception.id,
      changes: { reception_no: reception.reception_no, ...header, location_id: locationId, pieces: items.length, approval: request ? 'pending' : 'none', ...(via && { created_with: via }) },
    });
    return reception.id;
  }
}

/** Who may change a reception now. */
async function editable(tx, user, id) {
  const reception = await tx.bullion_reception.findUnique({ where: { id } });
  if (!reception) throw notFound('Reception not found.');
  assertOfficeAccess(user, MODULE, reception.location_id, 'Reception');
  if (!EDITABLE.includes(reception.status)) throw badRequest('RECEPTION_LOCKED', `This reception is ${reception.status}.`);
  if (!isManager(user) && !(await openApproval(tx, id))) {
    throw forbidden('Only the Inventory Manager can change an approved reception.', 'RECEPTION_APPROVED');
  }
  return reception;
}

export async function update(user, id, data) {
  await prisma.$transaction(async (tx) => {
    const before = await editable(tx, user, id);
    if (data.party_id && data.party_id !== before.party_id) await checkParty(tx, data.party_id);
    // A new supplier/customer brings its own agent along.
    if (data.party_id && data.party_id !== before.party_id) data.agent_id = await agentOfParty(tx, data.party_id);
    else delete data.agent_id;
    const changes = diff(before, data);
    if (!Object.keys(changes).length) return;
    await tx.bullion_reception.update({ where: { id }, data: { ...data, updated_at: new Date(), updated_by: user.id } });
    if (data.party_id && before.entry_type === 'inventory_only') {
      await tx.bullion_inventory.updateMany({ where: { bullion_reception_item: { reception_id: id } }, data: { owner_party_id: data.party_id } });
    }
    await writeAudit(tx, { userId: user.id, action: 'update', tableName: TABLE, recordId: id, changes });
  });
  return get(user, id);
}

export async function addItem(user, id, raw) {
  await prisma.$transaction(async (tx) => {
    const reception = await editable(tx, user, id);
    const last = await tx.bullion_reception_item.aggregate({ where: { reception_id: id }, _max: { line_no: true } });
    const data = completeItem(reception.metal, raw);
    const item = await tx.bullion_reception_item.create({
      data: {
        ...data,
        ...officeTestStamp(user, null, data),
        reception_id: id,
        line_no: (last._max.line_no ?? 0) + 1,
        status: 'received',
        created_by: user.id,
        updated_by: user.id,
      },
    });
    await syncStock(tx, reception, item, user);
    await writeAudit(tx, { userId: user.id, action: 'add_piece', tableName: TABLE, recordId: id, changes: { line_no: item.line_no, ...data } });
  });
  return get(user, id);
}

/** Replaces a piece's values (send the whole piece); worked-out values are recalculated. */
export async function updateItem(user, id, itemId, raw) {
  await prisma.$transaction(async (tx) => {
    const reception = await editable(tx, user, id);
    const before = await tx.bullion_reception_item.findFirst({ where: { id: itemId, reception_id: id } });
    if (!before) throw notFound('Piece not found.');
    if (before.status === 'invoiced') throw badRequest('PIECE_INVOICED', 'This piece is already invoiced.');
    const data = completeItem(reception.metal, raw);
    // Values not sent are cleared, so old worked-out values do not linger.
    const cleared = Object.fromEntries(
      Object.keys(before)
        .filter((k) => /^(declared|office)_|_sampling_g$|^sample_|^net_loss_g$/.test(k) && !['office_tested_by', 'office_tested_at'].includes(k))
        .map((k) => [k, null]),
    );
    const next = { ...cleared, ...data };
    const changes = diff(before, next);
    if (!Object.keys(changes).length) return;
    const item = await tx.bullion_reception_item.update({
      where: { id: itemId },
      data: { ...next, ...officeTestStamp(user, before, next), updated_at: new Date(), updated_by: user.id },
    });
    await syncStock(tx, reception, item, user);
    await writeAudit(tx, { userId: user.id, action: 'update_piece', tableName: TABLE, recordId: id, changes: { line_no: before.line_no, ...changes } });
  });
  return get(user, id);
}

/**
 * After a retest the user chooses which report counts for a piece (null: back to the latest).
 * The piece's stock takes that report's values until it is invoiced.
 */
export async function setCountingReport(user, id, itemId, { lab_report_id }) {
  await prisma.$transaction(async (tx) => {
    const reception = await editable(tx, user, id);
    const item = await tx.bullion_reception_item.findFirst({ where: { id: itemId, reception_id: id } });
    if (!item) throw notFound('Piece not found.');
    if (item.status === 'invoiced') throw badRequest('PIECE_INVOICED', 'This piece is already invoiced.');
    if (lab_report_id != null) {
      const report = await tx.bullion_lab_report.findFirst({ where: { id: lab_report_id, reception_item_id: itemId }, select: { id: true } });
      if (!report) throw badRequest('NOT_THIS_PIECE', 'This lab report is not one of this piece.');
    }
    if ((item.counting_lab_report_id ?? null) === (lab_report_id ?? null)) return;
    const updated = await tx.bullion_reception_item.update({
      where: { id: itemId },
      data: { counting_lab_report_id: lab_report_id ?? null, updated_at: new Date(), updated_by: user.id },
    });
    await syncStock(tx, reception, updated, user);
    await writeAudit(tx, {
      userId: user.id, action: 'counting_report', tableName: TABLE, recordId: id,
      changes: { line_no: item.line_no, from: item.counting_lab_report_id, to: lab_report_id ?? null },
    });
  });
  return get(user, id);
}

export async function removeItem(user, id, itemId) {
  await prisma.$transaction(async (tx) => {
    await editable(tx, user, id);
    const item = await tx.bullion_reception_item.findFirst({ where: { id: itemId, reception_id: id } });
    if (!item) throw notFound('Piece not found.');
    if (item.status === 'invoiced') throw badRequest('PIECE_INVOICED', 'This piece is already invoiced.');
    if (await tx.bullion_lab_report.count({ where: { reception_item_id: itemId } })) {
      throw badRequest('PIECE_HAS_LAB', 'This piece has a lab report and cannot be removed.');
    }
    if ((await tx.bullion_reception_item.count({ where: { reception_id: id } })) === 1) {
      throw badRequest('LAST_PIECE', 'A reception needs at least one piece. Cancel the reception instead.');
    }
    for (const s of await tx.bullion_inventory.findMany({ where: { reception_item_id: itemId }, select: { id: true } })) {
      await removeStock(tx, s.id);
    }
    await tx.bullion_reception_item.delete({ where: { id: itemId } });
    await writeAudit(tx, { userId: user.id, action: 'remove_piece', tableName: TABLE, recordId: id, changes: { line_no: item.line_no } });
  });
  return get(user, id);
}

export async function cancel(user, id, { reason }) {
  await prisma.$transaction(async (tx) => {
    await editable(tx, user, id);
    if (await tx.bullion_reception_item.count({ where: { reception_id: id, status: 'invoiced' } })) {
      throw badRequest('RECEPTION_INVOICED', 'Pieces of this reception are invoiced; cancel the invoice first.');
    }
    const open = await openApproval(tx, id);
    if (open) {
      await tx.approval_request.update({
        where: { id: open.id },
        data: { status: 'cancelled', decided_by: user.id, decided_at: new Date(), decision_note: reason },
      });
      await writeAudit(tx, { userId: user.id, action: 'cancel', tableName: 'approval_request', recordId: open.id, changes: { note: reason } });
    }
    await cancelEffects(tx, id, user, reason);
    await writeAudit(tx, { userId: user.id, action: 'cancel', tableName: TABLE, recordId: id, changes: { reason } });
  });
  return get(user, id);
}
