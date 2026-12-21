import { prisma } from '../../../config/prisma.js';
import { AREAS, ROLES, rolesIn } from '../../../permissions/permissions.js';
import { assertOfficeAccess, officeWhere } from '../../../permissions/scope.js';
import { writeAudit } from '../../../utils/audit.js';
import { badRequest, conflict, forbidden, notFound } from '../../../utils/errors.js';
import { D, fineWeight } from '../../../utils/weights.js';
import { registerApprovalHandler, requestApproval } from '../../shared/approvals/approvals.service.js';
import { latestLab, refreshStatus } from '../receptions/receptions.service.js';

/*
 * Bullion stock (A8.1): stock list, transfers between offices and adjustments.
 * Transfers and adjustments are movements; until approved or received they are `pending`,
 * and the stock record does not take part in anything else meanwhile.
 * - Transfer: sent by the office (an Assistant's waits for the Inventory Manager); then
 *   "in transit"; the receiving office's Inventory Manager confirms with the arrival weight.
 *   A different weight is explained by an adjustment, created at once.
 * - Adjustment: correct weights/purity or write off, with a reason. An Assistant's waits for the
 *   Inventory Manager; the Manager's and Admin's apply at once.
 */
const MODULE = 'bullion';
const TABLE = 'bullion_inventory_movement';
const s = (v) => (v == null ? null : v.toString());

const isManager = (user) => rolesIn(user, MODULE).some((c) => c === ROLES.ADMIN || c === ROLES.INVENTORY_MANAGER);

async function openApproval(db, movementId) {
  return db.approval_request.findFirst({ where: { table_name: TABLE, record_id: movementId, status: { in: ['pending', 'returned'] } }, select: { id: true, status: true } });
}

/** Stock that can be moved or adjusted: in stock, in the user's offices, nothing waiting. */
export async function usableStock(tx, user, id) {
  const stock = await tx.bullion_inventory.findUnique({ where: { id } });
  if (!stock) throw notFound('Stock record not found.');
  assertOfficeAccess(user, MODULE, stock.location_id, 'Stock record');
  if (stock.status !== 'in_stock') throw badRequest('STOCK_STATUS', `Stock ${stock.stock_code} is ${stock.status}.`);
  if (await tx.bullion_inventory_movement.count({ where: { inventory_id: id, status: 'pending' } })) {
    throw conflict('STOCK_BUSY', `Stock ${stock.stock_code} has a transfer or adjustment waiting.`);
  }
  return stock;
}

// ---------------------------------------------------------------------------------------------
// Adjustments

/** New weights for a correction: empty values keep the current ones; fine is recalculated. */
function corrected(stock, b) {
  const gross = b.gross_weight_g ?? s(stock.gross_weight_g);
  const net = b.net_weight_g ?? s(stock.net_weight_g);
  const purity = b.purity_pct ?? s(stock.purity_pct);
  if (gross != null && net != null && D(net).gt(gross)) throw badRequest('NET_ABOVE_GROSS', 'Net weight cannot be more than gross weight.');
  return { gross_weight_g: gross, net_weight_g: net, purity_pct: purity, fine_weight_g: s(fineWeight(net, purity) ?? stock.fine_weight_g) };
}

async function applyAdjustment(tx, actor, movementId, proposed) {
  const m = await tx.bullion_inventory_movement.findUnique({ where: { id: movementId } });
  const now = new Date();
  if (proposed.kind === 'write_off') {
    await tx.bullion_inventory.update({ where: { id: m.inventory_id }, data: { status: 'written_off', updated_at: now, updated_by: actor.id } });
  } else {
    await tx.bullion_inventory.update({ where: { id: m.inventory_id }, data: { ...proposed.weights, updated_at: now, updated_by: actor.id } });
  }
  await tx.bullion_inventory_movement.update({ where: { id: movementId }, data: { status: 'completed', approved_by: actor.id, approved_at: now, updated_by: actor.id } });
}

/** Creates the adjustment movement; applies it unless it waits for approval. */
async function adjustTx(tx, user, stock, b) {
  const weights = b.kind === 'correct' ? corrected(stock, b) : null;
  const delta = b.kind === 'write_off' ? D(stock.net_weight_g ?? 0).neg() : D(weights.net_weight_g ?? 0).minus(stock.net_weight_g ?? 0);
  const m = await tx.bullion_inventory_movement.create({
    data: {
      inventory_id: stock.id,
      movement_type: 'adjust',
      from_location_id: stock.location_id,
      weight_g: s(delta),
      moved_at: new Date(),
      status: 'pending',
      remarks: b.reason,
      created_by: user.id,
      updated_by: user.id,
    },
  });
  const proposed = { kind: b.kind, weights, before: { gross_weight_g: s(stock.gross_weight_g), net_weight_g: s(stock.net_weight_g), purity_pct: s(stock.purity_pct) }, reason: b.reason };
  const request = await requestApproval(tx, user, { module: MODULE, tableName: TABLE, recordId: m.id, action: 'update', proposedChanges: proposed, locationId: stock.location_id, area: AREAS.STOCK });
  if (!request) await applyAdjustment(tx, user, m.id, proposed);
  await writeAudit(tx, { userId: user.id, action: 'adjust', tableName: 'bullion_inventory', recordId: stock.id, changes: { ...proposed, approval: request ? 'pending' : 'none' } });
  return m;
}

export async function adjust(user, id, body) {
  await prisma.$transaction(async (tx) => {
    const stock = await usableStock(tx, user, id);
    if (stock.reception_item_id) {
      const item = await tx.bullion_reception_item.findUnique({ where: { id: stock.reception_item_id }, select: { status: true } });
      if (item.status !== 'invoiced') throw badRequest('ADJUST_RECEPTION', 'This stock follows its received piece; change the reception instead.');
    }
    await adjustTx(tx, user, stock, body);
  });
  return get(user, id);
}

// ---------------------------------------------------------------------------------------------
// Transfers

async function dispatch(tx, actor, movementId) {
  const m = await tx.bullion_inventory_movement.update({ where: { id: movementId }, data: { approved_by: actor.id, approved_at: new Date(), updated_by: actor.id } });
  await tx.bullion_inventory.update({ where: { id: m.inventory_id }, data: { status: 'in_transit', updated_at: new Date(), updated_by: actor.id } });
}

async function stopTransfer(tx, actor, movementId, note) {
  const m = await tx.bullion_inventory_movement.update({ where: { id: movementId }, data: { status: 'rejected', remarks: note ?? undefined, updated_by: actor.id } });
  await tx.bullion_inventory.update({ where: { id: m.inventory_id }, data: { status: 'in_stock', updated_at: new Date(), updated_by: actor.id } });
}

export async function sendTransfer(user, { inventory_ids, to_location_id, carrier_id, remarks }) {
  const ids = await prisma.$transaction(async (tx) => {
    const to = await tx.location.findUnique({ where: { id: to_location_id } });
    if (!to?.is_active) throw badRequest('OFFICE_INACTIVE', 'The receiving office is not active.');
    const carrier = await tx.delivery_party.findUnique({ where: { id: carrier_id } });
    if (!carrier) throw badRequest('BAD_REFERENCE', 'Shipping party not found.');
    if (!carrier.is_active) throw badRequest('CARRIER_INACTIVE', `${carrier.name} is not active.`);
    if (carrier.kind === 'recipient') throw badRequest('NOT_A_CARRIER', `${carrier.name} is a recipient, not a shipping party.`);
    const out = [];
    for (const id of new Set(inventory_ids)) {
      const stock = await usableStock(tx, user, id);
      if (stock.location_id === to_location_id) throw badRequest('SAME_OFFICE', `Stock ${stock.stock_code} is already in ${to.code}.`);
      const m = await tx.bullion_inventory_movement.create({
        data: {
          inventory_id: id,
          movement_type: 'transfer',
          from_location_id: stock.location_id,
          to_location_id,
          carrier_id,
          weight_g: s(stock.net_weight_g),
          moved_at: new Date(),
          status: 'pending',
          remarks: remarks ?? null,
          created_by: user.id,
          updated_by: user.id,
        },
      });
      const request = await requestApproval(tx, user, { module: MODULE, tableName: TABLE, recordId: m.id, action: 'create', proposedChanges: { stock_code: stock.stock_code, to: to.code, carrier: carrier.name }, locationId: stock.location_id, area: AREAS.STOCK });
      if (!request) await dispatch(tx, user, m.id);
      await writeAudit(tx, { userId: user.id, action: 'transfer', tableName: 'bullion_inventory', recordId: id, changes: { to: to.code, carrier: carrier.name, approval: request ? 'pending' : 'none' } });
      out.push(m.id);
    }
    return out;
  });
  return Promise.all(ids.map((id) => getTransfer(user, id)));
}

async function transferFor(tx, id) {
  const m = await tx.bullion_inventory_movement.findUnique({ where: { id } });
  if (!m || m.movement_type !== 'transfer') throw notFound('Transfer not found.');
  return m;
}

/** The receiving office's Inventory Manager confirms arrival with the reweighed weight. */
export async function receiveTransfer(user, id, { received_weight_g, remarks }) {
  await prisma.$transaction(async (tx) => {
    const m = await transferFor(tx, id);
    assertOfficeAccess(user, MODULE, m.to_location_id, 'Transfer');
    if (!isManager(user)) throw forbidden('Only the receiving Inventory Manager confirms arrival.');
    if (m.status !== 'pending' || !m.approved_at) throw badRequest('TRANSFER_STATUS', m.status === 'pending' ? 'This transfer has not left yet.' : `This transfer is ${m.status}.`);
    const now = new Date();
    await tx.bullion_inventory_movement.update({
      where: { id },
      data: { status: 'completed', received_by: user.id, received_at: now, received_weight_g, ...(remarks && { remarks }), updated_by: user.id },
    });
    const stock = await tx.bullion_inventory.update({ where: { id: m.inventory_id }, data: { location_id: m.to_location_id, status: 'in_stock', updated_at: now, updated_by: user.id } });
    // A different weight on arrival is explained by an adjustment.
    if (!D(received_weight_g).eq(m.weight_g ?? 0)) {
      const diff = D(received_weight_g).minus(m.weight_g ?? 0);
      await adjustTx(tx, user, stock, {
        kind: 'correct',
        net_weight_g: received_weight_g,
        gross_weight_g: stock.gross_weight_g == null ? null : s(D(stock.gross_weight_g).plus(diff)),
        reason: `Transfer difference: sent ${s(m.weight_g)} g, received ${received_weight_g} g`,
      });
    }
    await writeAudit(tx, { userId: user.id, action: 'receive', tableName: 'bullion_inventory', recordId: m.inventory_id, changes: { sent: s(m.weight_g), received: received_weight_g } });
  });
  return getTransfer(user, id);
}

/** The sending office stops a transfer that has not arrived. */
export async function cancelTransfer(user, id, { reason }) {
  await prisma.$transaction(async (tx) => {
    const m = await transferFor(tx, id);
    assertOfficeAccess(user, MODULE, m.from_location_id, 'Transfer');
    if (m.status !== 'pending') throw badRequest('TRANSFER_STATUS', `This transfer is ${m.status}.`);
    const open = await openApproval(tx, id);
    if (open) await tx.approval_request.update({ where: { id: open.id }, data: { status: 'cancelled', decided_by: user.id, decided_at: new Date(), decision_note: reason } });
    await stopTransfer(tx, user, id, reason);
    await writeAudit(tx, { userId: user.id, action: 'cancel_transfer', tableName: 'bullion_inventory', recordId: m.inventory_id, changes: { reason } });
  });
  return getTransfer(user, id);
}

// ---------------------------------------------------------------------------------------------
// Returns to the supplier/customer (A8.4)

/** What may go back: a received piece not invoiced, or stock held for its owner. */
async function returnable(tx, stock) {
  if (stock.owner_party_id) return { party_id: stock.owner_party_id };
  if (stock.reception_item_id) {
    const item = await tx.bullion_reception_item.findUnique({ where: { id: stock.reception_item_id }, include: { bullion_reception: true } });
    if (item.status === 'invoiced') throw badRequest('PIECE_INVOICED', `Stock ${stock.stock_code} is invoiced; take it off the invoice first.`);
    if (stock.item_type === 'sample') throw badRequest('NOT_RETURNABLE', `Stock ${stock.stock_code} is a sample kept by the office.`);
    return { party_id: item.bullion_reception.party_id, item };
  }
  throw badRequest('NOT_RETURNABLE', `Stock ${stock.stock_code} is company stock; it is not returned to a supplier/customer.`);
}

/** The reception follows its pieces: all returned → returned; the rest invoiced → invoiced. */
async function receptionAfterReturn(tx, actor, receptionId) {
  const items = await tx.bullion_reception_item.findMany({ where: { reception_id: receptionId }, select: { status: true } });
  const open = items.filter((i) => i.status !== 'returned');
  const status = !open.length ? 'returned' : open.every((i) => i.status === 'invoiced') ? 'invoiced' : null;
  if (status) await tx.bullion_reception.update({ where: { id: receptionId }, data: { status, updated_at: new Date(), updated_by: actor.id } });
  else await refreshStatus(tx, receptionId, actor);
}

async function applyReturn(tx, actor, movementId) {
  const now = new Date();
  const m = await tx.bullion_inventory_movement.update({ where: { id: movementId }, data: { status: 'completed', approved_by: actor.id, approved_at: now, updated_by: actor.id } });
  const stock = await tx.bullion_inventory.update({ where: { id: m.inventory_id }, data: { status: 'returned', updated_at: now, updated_by: actor.id } });
  if (stock.reception_item_id && stock.item_type !== 'sample') {
    const item = await tx.bullion_reception_item.update({ where: { id: stock.reception_item_id }, data: { status: 'returned', updated_at: now, updated_by: actor.id } });
    await receptionAfterReturn(tx, actor, item.reception_id);
  }
}

export async function returnStock(user, { inventory_ids, reason }) {
  const ids = await prisma.$transaction(async (tx) => {
    const out = [];
    for (const id of new Set(inventory_ids)) {
      const stock = await usableStock(tx, user, id);
      const { party_id } = await returnable(tx, stock);
      const m = await tx.bullion_inventory_movement.create({
        data: { inventory_id: id, movement_type: 'return_out', from_location_id: stock.location_id, weight_g: s(stock.net_weight_g), moved_at: new Date(), status: 'pending', remarks: reason, created_by: user.id, updated_by: user.id },
      });
      const request = await requestApproval(tx, user, { module: MODULE, tableName: TABLE, recordId: m.id, action: 'create', proposedChanges: { stock_code: stock.stock_code, return_to_party: party_id, reason }, locationId: stock.location_id, area: AREAS.STOCK });
      if (!request) await applyReturn(tx, user, m.id);
      await writeAudit(tx, { userId: user.id, action: 'return', tableName: 'bullion_inventory', recordId: id, changes: { party_id, reason, approval: request ? 'pending' : 'none' } });
      out.push(id);
    }
    return out;
  });
  return Promise.all(ids.map((id) => get(user, id)));
}

registerApprovalHandler(TABLE, {
  approve: async (tx, request, actor) => {
    const m = await tx.bullion_inventory_movement.findUnique({ where: { id: request.record_id } });
    if (m.movement_type === 'transfer') return dispatch(tx, actor, m.id);
    if (m.movement_type === 'adjust') return applyAdjustment(tx, actor, m.id, request.proposed_changes);
    if (m.movement_type === 'return_out') return applyReturn(tx, actor, m.id);
  },
  reject: async (tx, request, actor) => {
    const m = await tx.bullion_inventory_movement.findUnique({ where: { id: request.record_id } });
    if (m.movement_type === 'transfer') return stopTransfer(tx, actor, m.id, request.decision_note);
    await tx.bullion_inventory_movement.update({ where: { id: m.id }, data: { status: 'rejected', updated_by: actor.id } });
  },
  cancel: async (tx, request, actor) => {
    const m = await tx.bullion_inventory_movement.findUnique({ where: { id: request.record_id } });
    if (m.movement_type === 'transfer') return stopTransfer(tx, actor, m.id, request.decision_note);
    await tx.bullion_inventory_movement.update({ where: { id: m.id }, data: { status: 'rejected', updated_by: actor.id } });
  },
  // Taking a decision back (transfers, adjustments, returns to the supplier). Rejected: the movement waits again (the stock must still be
  // free). Approved: a transfer that has not arrived yet goes back to waiting (the stock is in the office again); an adjustment puts the
  // weights (or the status) back as they were, while the stock is still as the adjustment left it; a return to the supplier brings the
  // piece back to the office (its received piece and reception are reopened).
  canReopen: async (db, request) => {
    const m = await db.bullion_inventory_movement.findUnique({ where: { id: request.record_id } });
    if (!m) return false;
    const stock = await db.bullion_inventory.findUnique({ where: { id: m.inventory_id } });
    if (!stock) return false;
    if (request.status === 'rejected') {
      if (m.status !== 'rejected' || stock.status !== 'in_stock') return false;
      return (await db.bullion_inventory_movement.count({ where: { inventory_id: m.inventory_id, status: 'pending', id: { not: m.id } } })) === 0;
    }
    if (m.movement_type === 'transfer') return m.status === 'pending' && m.approved_at != null && stock.status === 'in_transit';
    if (m.movement_type === 'return_out') return m.status === 'completed' && stock.status === 'returned';
    if (m.movement_type === 'adjust') {
      const p = request.proposed_changes ?? {};
      if (m.status !== 'completed') return false;
      if (p.kind === 'write_off') return stock.status === 'written_off';
      return stock.status === 'in_stock' && Boolean(p.before) && Boolean(p.weights) && D(stock.net_weight_g ?? 0).eq(p.weights.net_weight_g ?? 0) && D(stock.gross_weight_g ?? 0).eq(p.weights.gross_weight_g ?? 0) && D(stock.purity_pct ?? 0).eq(p.weights.purity_pct ?? 0);
    }
    return false;
  },
  reopen: async (tx, request, actor) => {
    await tx.bullion_inventory_movement.update({ where: { id: request.record_id }, data: { status: 'pending', updated_by: actor.id } });
  },
  reopenApproved: async (tx, request, actor) => {
    const now = new Date();
    const m = await tx.bullion_inventory_movement.findUnique({ where: { id: request.record_id } });
    const waiting = { status: 'pending', approved_by: null, approved_at: null, updated_by: actor.id };
    if (m.movement_type === 'transfer') {
      await tx.bullion_inventory.update({ where: { id: m.inventory_id }, data: { status: 'in_stock', updated_at: now, updated_by: actor.id } });
    } else if (m.movement_type === 'adjust') {
      const p = request.proposed_changes;
      if (p.kind === 'write_off') {
        await tx.bullion_inventory.update({ where: { id: m.inventory_id }, data: { status: 'in_stock', updated_at: now, updated_by: actor.id } });
      } else {
        const stock = await tx.bullion_inventory.findUnique({ where: { id: m.inventory_id } });
        await tx.bullion_inventory.update({
          where: { id: m.inventory_id },
          data: { gross_weight_g: p.before.gross_weight_g, net_weight_g: p.before.net_weight_g, purity_pct: p.before.purity_pct, fine_weight_g: s(fineWeight(p.before.net_weight_g, p.before.purity_pct) ?? stock.fine_weight_g), updated_at: now, updated_by: actor.id },
        });
      }
    } else if (m.movement_type === 'return_out') {
      const stock = await tx.bullion_inventory.update({ where: { id: m.inventory_id }, data: { status: 'in_stock', updated_at: now, updated_by: actor.id } });
      if (stock.reception_item_id && stock.item_type !== 'sample') {
        const lab = await latestLab(tx, stock.reception_item_id);
        const item = await tx.bullion_reception_item.update({ where: { id: stock.reception_item_id }, data: { status: lab ? 'tested' : 'received', updated_at: now, updated_by: actor.id } });
        const reception = await tx.bullion_reception.findUnique({ where: { id: item.reception_id }, select: { status: true } });
        if (reception.status === 'returned' || reception.status === 'invoiced') await tx.bullion_reception.update({ where: { id: item.reception_id }, data: { status: 'received', updated_at: now, updated_by: actor.id } });
        await refreshStatus(tx, item.reception_id, actor);
      }
    }
    await tx.bullion_inventory_movement.update({ where: { id: m.id }, data: waiting });
  },
});

// ---------------------------------------------------------------------------------------------
// Reading

const stockSelect = {
  id: true,
  stock_code: true,
  metal: true,
  item_type: true,
  serial_no: true,
  gross_weight_g: true,
  net_weight_g: true,
  fine_weight_g: true,
  purity_pct: true,
  cost_amount: true,
  cost_currency_code: true,
  status: true,
  created_at: true,
  location: { select: { id: true, code: true, name: true } },
  party: { select: { id: true, party_code: true, name: true } }, // owner of held (inventory-only) stock
  bullion_reception_item: { select: { line_no: true, bullion_reception: { select: { id: true, reception_no: true } } } },
};

function presentStock({ party: owner, bullion_reception_item: piece, ...r }) {
  return { ...r, owner, held_for_party: Boolean(owner), reception: piece ? { ...piece.bullion_reception, line_no: piece.line_no } : null };
}

export async function list(user, { search, metal, status, item_type, ownership, location_id, page, page_size }) {
  const where = {
    AND: [
      officeWhere(user, MODULE),
      metal ? { metal } : {},
      status ? { status } : {},
      item_type ? { item_type } : {},
      location_id ? { location_id } : {},
      ownership === 'company' ? { owner_party_id: null } : ownership === 'held' ? { owner_party_id: { not: null } } : {},
      search ? { OR: [{ stock_code: { contains: search, mode: 'insensitive' } }, { serial_no: { contains: search, mode: 'insensitive' } }] } : {},
    ],
  };
  const [total, rows] = await prisma.$transaction([
    prisma.bullion_inventory.count({ where }),
    prisma.bullion_inventory.findMany({ where, select: stockSelect, orderBy: { id: 'desc' }, skip: (page - 1) * page_size, take: page_size }),
  ]);
  return { total, page, page_size, data: rows.map(presentStock) };
}

/** In-stock totals per office and metal: company stock and stock held for others. */
export async function summary(user) {
  const rows = await prisma.bullion_inventory.findMany({
    where: { ...officeWhere(user, MODULE), status: { in: ['in_stock', 'in_transit'] } },
    select: { metal: true, status: true, item_type: true, owner_party_id: true, net_weight_g: true, fine_weight_g: true, cost_amount: true, location: { select: { id: true, code: true } } },
  });
  const map = new Map();
  for (const r of rows) {
    const key = `${r.location.id}|${r.metal}`;
    const e = map.get(key) ?? { location: r.location, metal: r.metal, pieces: 0, net_weight_g: D(0), fine_weight_g: D(0), held_fine_weight_g: D(0), in_transit_fine_weight_g: D(0), cost_amount: D(0), in_transit_pieces: 0, by_type: {} };
    e.pieces += 1;
    e.net_weight_g = e.net_weight_g.plus(r.net_weight_g ?? 0);
    if (r.owner_party_id) e.held_fine_weight_g = e.held_fine_weight_g.plus(r.fine_weight_g ?? 0);
    else {
      e.fine_weight_g = e.fine_weight_g.plus(r.fine_weight_g ?? 0);
      e.by_type[r.item_type] = (e.by_type[r.item_type] ?? D(0)).plus(r.fine_weight_g ?? 0); // company fine grams per bar / scrap / sample
      e.cost_amount = e.cost_amount.plus(r.cost_amount ?? 0); // held stock has no cost
    }
    if (r.status === 'in_transit') {
      e.in_transit_fine_weight_g = e.in_transit_fine_weight_g.plus(r.fine_weight_g ?? 0);
      e.in_transit_pieces += 1;
    }
    map.set(key, e);
  }
  const WEIGHTS = ['net_weight_g', 'fine_weight_g', 'held_fine_weight_g', 'in_transit_fine_weight_g', 'cost_amount'];
  return [...map.values()].map((e) => ({ ...e, ...Object.fromEntries(WEIGHTS.map((k) => [k, e[k].toString()])), by_type: Object.fromEntries(Object.entries(e.by_type).map(([k, v]) => [k, v.toString()])) }));
}

export async function get(user, id) {
  const row = await prisma.bullion_inventory.findUnique({
    where: { id },
    select: {
      ...stockSelect,
      bullion_inventory_movement: {
        orderBy: [{ moved_at: 'asc' }, { id: 'asc' }],
        select: {
          id: true, movement_type: true, weight_g: true, received_weight_g: true, moved_at: true, received_at: true, status: true, approved_at: true, remarks: true,
          location_bullion_inventory_movement_from_location_idTolocation: { select: { id: true, code: true } },
          location_bullion_inventory_movement_to_location_idTolocation: { select: { id: true, code: true } },
        },
      },
    },
  });
  if (!row) throw notFound('Stock record not found.');
  // The receiving office can already see stock on its way to it.
  const { bullion_inventory_movement: moves, ...stock } = row;
  const coming = moves.find((m) => m.movement_type === 'transfer' && m.status === 'pending')?.location_bullion_inventory_movement_to_location_idTolocation;
  const scope = officeWhere(user, MODULE);
  if ('location_id' in scope && scope.location_id !== row.location.id && scope.location_id !== coming?.id) throw notFound('Stock record not found.');
  return {
    ...presentStock(stock),
    movements: moves.map(({ location_bullion_inventory_movement_from_location_idTolocation: from, location_bullion_inventory_movement_to_location_idTolocation: to, ...m }) => ({ ...m, from: from?.code ?? null, to: to?.code ?? null })),
  };
}

const transferSelect = {
  id: true,
  weight_g: true,
  received_weight_g: true,
  moved_at: true,
  approved_at: true,
  received_at: true,
  status: true,
  remarks: true,
  bullion_inventory: { select: { id: true, stock_code: true, metal: true, item_type: true, serial_no: true, gross_weight_g: true, net_weight_g: true, purity_pct: true, fine_weight_g: true } },
  location_bullion_inventory_movement_from_location_idTolocation: { select: { id: true, code: true, name: true } },
  location_bullion_inventory_movement_to_location_idTolocation: { select: { id: true, code: true, name: true } },
  delivery_party: { select: { id: true, name: true, phone: true } },
};

const transferState = (m) => (m.status === 'pending' ? (m.approved_at ? 'in_transit' : 'waiting_approval') : m.status === 'completed' ? 'received' : 'cancelled');

function presentTransfer({ bullion_inventory: stock, location_bullion_inventory_movement_from_location_idTolocation: from, location_bullion_inventory_movement_to_location_idTolocation: to, delivery_party: carrier, ...m }) {
  return { ...m, state: transferState(m), stock, from, to, carrier };
}

export async function getTransfer(user, id) {
  const m = await prisma.bullion_inventory_movement.findUnique({ where: { id }, select: { ...transferSelect, movement_type: true } });
  if (!m || m.movement_type !== 'transfer') throw notFound('Transfer not found.');
  const scope = officeWhere(user, MODULE);
  const mine = !('location_id' in scope) || [m.location_bullion_inventory_movement_from_location_idTolocation.id, m.location_bullion_inventory_movement_to_location_idTolocation.id].includes(scope.location_id);
  if (!mine) throw notFound('Transfer not found.');
  const { movement_type: _t, ...rest } = m;
  return { ...presentTransfer(rest), approval_request: await openApproval(prisma, id) };
}

/** Transfers into or out of the user's offices. state: waiting_approval | in_transit | received | cancelled. */
export async function listTransfers(user, { state, direction, page, page_size }) {
  const scope = officeWhere(user, MODULE);
  const office = 'location_id' in scope ? scope.location_id : null;
  const side =
    office == null ? {} : direction === 'incoming' ? { to_location_id: office } : direction === 'outgoing' ? { from_location_id: office } : { OR: [{ from_location_id: office }, { to_location_id: office }] };
  const stateWhere = {
    waiting_approval: { status: 'pending', approved_at: null },
    in_transit: { status: 'pending', approved_at: { not: null } },
    received: { status: 'completed' },
    cancelled: { status: 'rejected' },
  }[state] ?? {};
  const where = { movement_type: 'transfer', ...side, ...stateWhere };
  const [total, rows] = await prisma.$transaction([
    prisma.bullion_inventory_movement.count({ where }),
    prisma.bullion_inventory_movement.findMany({ where, select: transferSelect, orderBy: { id: 'desc' }, skip: (page - 1) * page_size, take: page_size }),
  ]);
  return { total, page, page_size, data: rows.map(presentTransfer) };
}
