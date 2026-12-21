// Jewellery stock (A10.2): opening stock, transfers between offices and adjustments.
// - Tagged categories: one record per piece (tag auto <OFFICE>-<CATEGORY>-00001 unless typed).
// - Weight categories: one running lot per office, category, metal and karat; adding weight adds
//   its cost (average cost). Part of a lot can be sent: it is split off into its own record, which
//   is merged into the receiving office's lot on arrival (status `merged`).
// - An Inventory Assistant's entries, transfers and adjustments wait for the Inventory Manager;
//   the Manager's and Admin's apply at once. Waiting movements lock the record.
// - The receiving office (Manager or Assistant) confirms arrival with the reweighed weight; a
//   difference becomes an adjustment.
import { prisma } from '../../../config/prisma.js';
import { AREAS, can, PERMISSIONS } from '../../../permissions/permissions.js';
import { assertOfficeAccess, officeForNew, officeWhere } from '../../../permissions/scope.js';
import { writeAudit } from '../../../utils/audit.js';
import { badRequest, conflict, notFound } from '../../../utils/errors.js';
import { D } from '../../../utils/weights.js';
import { registerApprovalHandler, requestApproval } from '../../shared/approvals/approvals.service.js';
import { registerAttachable } from '../../shared/attachments/attachments.service.js';
import { assertCurrency } from '../../shared/currencies/currencies.service.js';

const MODULE = 'jewellery';
const STOCK = 'jewellery_stock';
const MOVEMENT = 'jewellery_stock_movement';
const s = (v) => (v == null ? null : v.toString());
const money = (v) => D(v).toDecimalPlaces(2);
const grams = (v) => D(v).toDecimalPlaces(3);

const isLot = (stock) => stock.tag_no == null;

async function openApproval(db, tableName, recordId) {
  return db.approval_request.findFirst({ where: { table_name: tableName, record_id: recordId, status: { in: ['pending', 'returned'] } }, select: { id: true } });
}

/** Stock that can be moved or adjusted: in stock, in the user's office, nothing waiting. */
export async function usableStock(tx, user, id) {
  const stock = await tx.jewellery_stock.findUnique({ where: { id } });
  if (!stock) throw notFound('Stock record not found.');
  assertOfficeAccess(user, MODULE, stock.location_id, 'Stock record');
  if (stock.status !== 'in_stock') throw badRequest('STOCK_STATUS', `${label(stock)} is ${stock.status}.`);
  if (await tx.jewellery_stock_movement.count({ where: { stock_id: id, status: 'pending' } })) {
    throw conflict('STOCK_BUSY', `${label(stock)} has a transfer or adjustment waiting.`);
  }
  await notCounting(tx, stock);
  return stock;
}

/** Stock on an open or submitted count is locked until the count is approved or cancelled. */
export async function notCounting(tx, stock) {
  const line = await tx.jewellery_stock_count_line.findFirst({
    where: { stock_id: stock.id, jewellery_stock_count: { status: { in: ['open', 'submitted'] } } },
    select: { jewellery_stock_count: { select: { count_no: true } } },
  });
  if (line) throw conflict('STOCK_COUNTING', `${label(stock)} is being counted (${line.jewellery_stock_count.count_no}).`);
}

const label = (stock) => (stock.tag_no ? `Tag ${stock.tag_no}` : `Lot ${stock.id} (${stock.purity_name})`);

// ---------------------------------------------------------------------------------------------
// Opening stock

export async function nextTag(tx, officeCode, categoryCode) {
  const prefix = `${officeCode}-${categoryCode}-`;
  const tags = await tx.jewellery_stock.findMany({ where: { tag_no: { startsWith: prefix } }, select: { tag_no: true } });
  const max = tags.reduce((m, t) => Math.max(m, Number(t.tag_no.slice(prefix.length)) || 0), 0);
  return `${prefix}${String(max + 1).padStart(5, '0')}`;
}

/** Checks the lines before anything is saved (and again when approved). */
async function checkOpening(tx, location_id, items) {
  const office = await tx.location.findUnique({ where: { id: location_id }, select: { is_active: true, currency_code: true, code: true } });
  if (!office?.is_active) throw badRequest('OFFICE_INACTIVE', 'This office is not active.');
  const typed = new Set();
  const lines = [];
  for (const [i, it] of items.entries()) {
    const cat = await tx.jewellery_category.findUnique({ where: { id: it.category_id } });
    if (!cat?.is_active) throw badRequest('BAD_REFERENCE', `Line ${i + 1}: category not found or inactive.`);
    if (it.gross_weight_g != null && D(it.net_weight_g).gt(it.gross_weight_g)) throw badRequest('NET_ABOVE_GROSS', `Line ${i + 1}: net weight is more than gross.`);
    const currency = it.cost_currency_code ?? office.currency_code;
    if (it.cost_amount != null) await assertCurrency(tx, currency);
    if (cat.tracking_type === 'tagged') {
      if (it.quantity != null && it.quantity !== 1) throw badRequest('TAGGED_ONE', `Line ${i + 1}: a tagged piece is one piece; add a line per piece.`);
      if (it.tag_no) {
        if (typed.has(it.tag_no) || (await tx.jewellery_stock.count({ where: { tag_no: it.tag_no } }))) throw conflict('TAG_EXISTS', `Tag ${it.tag_no} is already used.`);
        typed.add(it.tag_no);
      }
    } else if (it.tag_no) {
      throw badRequest('LOT_NO_TAG', `Line ${i + 1}: ${cat.code} is tracked by weight; no tag.`);
    }
    lines.push({ it, cat, currency });
  }
  return { office, lines };
}

/** Adds weight (and its cost) to the office's lot of that category and karat, or starts one. */
export async function addToLot(tx, user, { location_id, category_id, metal, purity_name, purity_pct, gross, net, quantity, cost, currency, extra = {} }) {
  const lot = await tx.jewellery_stock.findFirst({ where: { location_id, category_id, metal, purity_name, tag_no: null, status: 'in_stock' } });
  if (!lot) {
    return tx.jewellery_stock.create({
      data: {
        location_id, category_id, metal, purity_name, purity_pct, quantity: quantity ?? 0,
        gross_weight_g: s(gross ?? net), net_weight_g: s(net), cost_amount: cost == null ? null : s(money(cost)),
        cost_currency_code: cost == null ? null : currency, status: 'in_stock', ...extra, created_by: user.id, updated_by: user.id,
      },
    });
  }
  await notCounting(tx, lot);
  if (cost != null && lot.cost_currency_code && lot.cost_currency_code !== currency) {
    throw badRequest('LOT_CURRENCY', `The ${purity_name} lot is costed in ${lot.cost_currency_code}.`);
  }
  return tx.jewellery_stock.update({
    where: { id: lot.id },
    data: {
      quantity: lot.quantity + (quantity ?? 0),
      gross_weight_g: s(grams(D(lot.gross_weight_g ?? lot.net_weight_g ?? 0).plus(gross ?? net))),
      net_weight_g: s(grams(D(lot.net_weight_g ?? 0).plus(net))),
      ...(cost != null && { cost_amount: s(money(D(lot.cost_amount ?? 0).plus(cost))), cost_currency_code: currency }),
      updated_at: new Date(),
      updated_by: user.id,
    },
  });
}

async function applyOpening(tx, actor, { location_id, items, remarks }) {
  const { office, lines } = await checkOpening(tx, location_id, items);
  const ids = [];
  for (const { it, cat, currency } of lines) {
    const base = { location_id, category_id: cat.id, metal: it.metal, purity_name: it.purity_name, purity_pct: it.purity_pct };
    let stock;
    if (cat.tracking_type === 'tagged') {
      stock = await tx.jewellery_stock.create({
        data: {
          ...base,
          tag_no: it.tag_no ?? (await nextTag(tx, office.code, cat.code)),
          description: it.description ?? null,
          design_no: it.design_no ?? null,
          quantity: 1,
          gross_weight_g: it.gross_weight_g ?? it.net_weight_g,
          net_weight_g: it.net_weight_g,
          making_charge_type: it.making_charge_type ?? null,
          making_charge_value: it.making_charge_value ?? null,
          cost_amount: it.cost_amount ?? null,
          cost_currency_code: it.cost_amount == null ? null : currency,
          status: 'in_stock',
          created_by: actor.id,
          updated_by: actor.id,
        },
      });
    } else {
      stock = await addToLot(tx, actor, { ...base, gross: it.gross_weight_g, net: it.net_weight_g, quantity: it.quantity, cost: it.cost_amount, currency });
    }
    await tx.jewellery_stock_movement.create({
      data: {
        stock_id: stock.id, movement_type: 'opening', to_location_id: location_id, quantity: it.quantity ?? 1, weight_g: it.net_weight_g,
        moved_at: new Date(), status: 'completed', approved_by: actor.id, approved_at: new Date(), remarks: remarks ?? null, created_by: actor.id, updated_by: actor.id,
      },
    });
    ids.push(stock.id);
  }
  return ids;
}

/** Returns { pending, stock }: an Assistant's entry waits for the Inventory Manager. */
export async function enterOpening(user, { location_id: requested, items, remarks }) {
  const result = await prisma.$transaction(async (tx) => {
    const location_id = officeForNew(user, MODULE, requested);
    await checkOpening(tx, location_id, items);
    const payload = JSON.parse(JSON.stringify({ location_id, items, remarks: remarks ?? null }));
    const request = await requestApproval(tx, user, { module: MODULE, tableName: STOCK, action: 'create', proposedChanges: payload, locationId: location_id, area: AREAS.STOCK });
    if (request) return { pending: true, approval_request_id: request.id, ids: [] };
    const ids = await applyOpening(tx, user, payload);
    await writeAudit(tx, { userId: user.id, action: 'opening_stock', tableName: STOCK, changes: { location_id, lines: items.length } });
    return { pending: false, ids };
  });
  const stock = await Promise.all([...new Set(result.ids)].map((id) => get(user, id)));
  return { pending: result.pending, approval_request_id: result.approval_request_id ?? null, stock };
}

registerApprovalHandler(STOCK, {
  approve: async (tx, request, actor) => {
    await applyOpening(tx, actor, request.proposed_changes);
  },
  reject: async () => {},
  cancel: async () => {},
  reopen: async () => {}, // nothing was changed by the rejection
});

// ---------------------------------------------------------------------------------------------
// Adjustments

/**
 * The change an adjustment makes. Piece: new weights/purity (absolute). Lot: the difference in
 * grams (so other entries to the lot meanwhile are kept); cost follows the weight down.
 */
function adjustmentOf(stock, b) {
  if (b.kind === 'write_off') return { kind: 'write_off', delta_net: s(D(stock.net_weight_g ?? 0).neg()) };
  if (isLot(stock)) {
    if (b.purity_pct != null || b.purity_name != null) throw badRequest('LOT_PURITY', 'A lot keeps its karat; move the weight to another lot instead.');
    if (b.net_weight_g == null && b.gross_weight_g == null) throw badRequest('NOTHING_TO_ADJUST', 'Enter the corrected weight.');
    const net = b.net_weight_g ?? s(stock.net_weight_g);
    const gross = b.gross_weight_g ?? s(D(stock.gross_weight_g ?? stock.net_weight_g).plus(D(net).minus(stock.net_weight_g ?? 0)));
    if (D(net).gt(gross)) throw badRequest('NET_ABOVE_GROSS', 'Net weight cannot be more than gross weight.');
    return { kind: 'correct', delta_net: s(D(net).minus(stock.net_weight_g ?? 0)), delta_gross: s(D(gross).minus(stock.gross_weight_g ?? stock.net_weight_g ?? 0)), delta_quantity: b.quantity == null ? 0 : b.quantity - stock.quantity };
  }
  const weights = {
    gross_weight_g: b.gross_weight_g ?? s(stock.gross_weight_g),
    net_weight_g: b.net_weight_g ?? s(stock.net_weight_g),
    purity_pct: b.purity_pct ?? s(stock.purity_pct),
    purity_name: b.purity_name ?? stock.purity_name,
  };
  if (weights.gross_weight_g != null && D(weights.net_weight_g).gt(weights.gross_weight_g)) throw badRequest('NET_ABOVE_GROSS', 'Net weight cannot be more than gross weight.');
  return { kind: 'correct', weights, delta_net: s(D(weights.net_weight_g).minus(stock.net_weight_g ?? 0)) };
}

async function applyAdjustment(tx, actor, movementId, p) {
  const m = await tx.jewellery_stock_movement.findUnique({ where: { id: movementId } });
  const stock = await tx.jewellery_stock.findUnique({ where: { id: m.stock_id } });
  const now = new Date();
  let data;
  if (p.kind === 'write_off') {
    data = { status: 'written_off' };
  } else if (p.weights) {
    data = p.weights;
  } else {
    const before = D(stock.net_weight_g ?? 0);
    const net = grams(before.plus(p.delta_net));
    if (net.lt(0)) throw badRequest('LOT_NEGATIVE', `${label(stock)} has only ${before} g.`);
    // Average cost: weight taken off takes its share of the cost; weight found adds none.
    const cost = stock.cost_amount != null && D(p.delta_net).lt(0) && before.gt(0) ? s(money(D(stock.cost_amount).mul(net).div(before))) : s(stock.cost_amount);
    data = {
      net_weight_g: s(net),
      gross_weight_g: s(grams(D(stock.gross_weight_g ?? stock.net_weight_g ?? 0).plus(p.delta_gross ?? p.delta_net))),
      quantity: Math.max(0, stock.quantity + (p.delta_quantity ?? 0)),
      cost_amount: cost,
    };
  }
  await tx.jewellery_stock.update({ where: { id: stock.id }, data: { ...data, updated_at: now, updated_by: actor.id } });
  await tx.jewellery_stock_movement.update({ where: { id: movementId }, data: { status: 'completed', approved_by: actor.id, approved_at: now, updated_by: actor.id } });
}

async function adjustTx(tx, user, stock, b) {
  const proposed = { ...adjustmentOf(stock, b), reason: b.reason, before: { net_weight_g: s(stock.net_weight_g), gross_weight_g: s(stock.gross_weight_g), purity_pct: s(stock.purity_pct) } };
  const m = await tx.jewellery_stock_movement.create({
    data: { stock_id: stock.id, movement_type: 'adjust', from_location_id: stock.location_id, weight_g: proposed.delta_net, moved_at: new Date(), status: 'pending', remarks: b.reason, created_by: user.id, updated_by: user.id },
  });
  const request = await requestApproval(tx, user, { module: MODULE, tableName: MOVEMENT, recordId: m.id, action: 'update', proposedChanges: proposed, locationId: stock.location_id, area: AREAS.STOCK });
  if (!request) await applyAdjustment(tx, user, m.id, proposed);
  await writeAudit(tx, { userId: user.id, action: 'adjust', tableName: STOCK, recordId: stock.id, changes: { ...proposed, approval: request ? 'pending' : 'none' } });
}

/** A count's difference, applied at once (the count itself was approved) and linked to its line. */
export async function countAdjustment(tx, actor, stock, body, lineId) {
  const proposed = { ...adjustmentOf(stock, body), reason: body.reason };
  const m = await tx.jewellery_stock_movement.create({
    data: { stock_id: stock.id, movement_type: 'adjust', from_location_id: stock.location_id, weight_g: proposed.delta_net, stock_count_line_id: lineId, moved_at: new Date(), status: 'pending', remarks: body.reason, created_by: actor.id, updated_by: actor.id },
  });
  await applyAdjustment(tx, actor, m.id, proposed);
}

export async function adjust(user, id, body) {
  await prisma.$transaction(async (tx) => adjustTx(tx, user, await usableStock(tx, user, id), body));
  return get(user, id);
}

// ---------------------------------------------------------------------------------------------
// Transfers

/** Takes `net` grams off a lot into its own record (cost and gross shared by weight). */
async function splitLot(tx, user, lot, net, quantity) {
  const available = D(lot.net_weight_g ?? 0).minus(lot.reserved_weight_g ?? 0);
  if (D(net).gt(available)) throw badRequest('LOT_SHORT', `${label(lot)} has only ${available} g free.`);
  if ((quantity ?? 0) > lot.quantity) throw badRequest('LOT_SHORT', `${label(lot)} has only ${lot.quantity} pieces.`);
  const share = D(net).div(lot.net_weight_g);
  const gross = grams(D(lot.gross_weight_g ?? lot.net_weight_g).mul(share));
  const cost = lot.cost_amount == null ? null : money(D(lot.cost_amount).mul(share));
  await tx.jewellery_stock.update({
    where: { id: lot.id },
    data: {
      net_weight_g: s(grams(D(lot.net_weight_g).minus(net))),
      gross_weight_g: s(grams(D(lot.gross_weight_g ?? lot.net_weight_g).minus(gross))),
      quantity: lot.quantity - (quantity ?? 0),
      cost_amount: cost == null ? null : s(money(D(lot.cost_amount).minus(cost))),
      updated_at: new Date(),
      updated_by: user.id,
    },
  });
  return tx.jewellery_stock.create({
    data: {
      location_id: lot.location_id, category_id: lot.category_id, metal: lot.metal, purity_name: lot.purity_name, purity_pct: lot.purity_pct,
      quantity: quantity ?? 0, gross_weight_g: s(gross), net_weight_g: s(grams(net)), cost_amount: s(cost), cost_currency_code: lot.cost_currency_code,
      status: 'reserved', created_by: user.id, updated_by: user.id,
    },
  });
}

/** A split-off part goes into the office's lot (or becomes it). */
async function mergeIntoLot(tx, user, part, location_id) {
  const lot = await tx.jewellery_stock.findFirst({
    where: { location_id, category_id: part.category_id, metal: part.metal, purity_name: part.purity_name, tag_no: null, status: 'in_stock', id: { not: part.id } },
  });
  if (!lot) return tx.jewellery_stock.update({ where: { id: part.id }, data: { location_id, status: 'in_stock', updated_at: new Date(), updated_by: user.id } });
  const merged = await addToLot(tx, user, {
    location_id, category_id: part.category_id, metal: part.metal, purity_name: part.purity_name, purity_pct: part.purity_pct,
    gross: part.gross_weight_g, net: part.net_weight_g, quantity: part.quantity, cost: part.cost_amount, currency: part.cost_currency_code,
  });
  await tx.jewellery_stock.update({ where: { id: part.id }, data: { location_id, status: 'merged', updated_at: new Date(), updated_by: user.id } });
  return merged;
}

async function dispatch(tx, actor, movementId) {
  const m = await tx.jewellery_stock_movement.update({ where: { id: movementId }, data: { approved_by: actor.id, approved_at: new Date(), updated_by: actor.id } });
  await tx.jewellery_stock.update({ where: { id: m.stock_id }, data: { status: 'in_transit', updated_at: new Date(), updated_by: actor.id } });
}

async function stopTransfer(tx, actor, movementId, note) {
  const m = await tx.jewellery_stock_movement.update({ where: { id: movementId }, data: { status: 'rejected', remarks: note ?? undefined, updated_by: actor.id } });
  const stock = await tx.jewellery_stock.findUnique({ where: { id: m.stock_id } });
  if (isLot(stock)) await mergeIntoLot(tx, actor, stock, m.from_location_id);
  else await tx.jewellery_stock.update({ where: { id: stock.id }, data: { status: 'in_stock', updated_at: new Date(), updated_by: actor.id } });
}

/** items: [{ stock_id, weight_g?, quantity? }]; a lot needs the grams sent (all of it if empty). */
export async function sendTransfer(user, { items, to_location_id, remarks }) {
  const ids = await prisma.$transaction(async (tx) => {
    const to = await tx.location.findUnique({ where: { id: to_location_id } });
    if (!to?.is_active) throw badRequest('OFFICE_INACTIVE', 'The receiving office is not active.');
    const out = [];
    for (const it of items) {
      let stock = await usableStock(tx, user, it.stock_id);
      if (stock.location_id === to_location_id) throw badRequest('SAME_OFFICE', `${label(stock)} is already in ${to.code}.`);
      if (isLot(stock)) stock = await splitLot(tx, user, stock, it.weight_g ?? s(stock.net_weight_g), it.quantity ?? (it.weight_g ? 0 : stock.quantity));
      else if (it.weight_g != null) throw badRequest('PIECE_WHOLE', `${label(stock)} is a tagged piece; it moves whole.`);
      const m = await tx.jewellery_stock_movement.create({
        data: {
          stock_id: stock.id, movement_type: 'transfer', from_location_id: stock.location_id, to_location_id, quantity: stock.quantity,
          weight_g: s(stock.net_weight_g), moved_at: new Date(), status: 'pending', remarks: remarks ?? null, created_by: user.id, updated_by: user.id,
        },
      });
      const request = await requestApproval(tx, user, { module: MODULE, tableName: MOVEMENT, recordId: m.id, action: 'create', proposedChanges: { stock: label(stock), weight_g: s(stock.net_weight_g), to: to.code }, locationId: stock.location_id, area: AREAS.STOCK });
      if (!request) await dispatch(tx, user, m.id);
      await writeAudit(tx, { userId: user.id, action: 'transfer', tableName: STOCK, recordId: stock.id, changes: { to: to.code, weight_g: s(stock.net_weight_g), approval: request ? 'pending' : 'none' } });
      out.push(m.id);
    }
    return out;
  });
  return Promise.all(ids.map((id) => getTransfer(user, id)));
}

async function transferFor(tx, id) {
  const m = await tx.jewellery_stock_movement.findUnique({ where: { id } });
  if (!m || m.movement_type !== 'transfer') throw notFound('Transfer not found.');
  return m;
}

/** The receiving office confirms arrival with the reweighed weight. */
export async function receiveTransfer(user, id, { received_weight_g, remarks }) {
  await prisma.$transaction(async (tx) => {
    const m = await transferFor(tx, id);
    assertOfficeAccess(user, MODULE, m.to_location_id, 'Transfer');
    if (m.status !== 'pending' || !m.approved_at) throw badRequest('TRANSFER_STATUS', m.status === 'pending' ? 'This transfer has not left yet.' : `This transfer is ${m.status}.`);
    const now = new Date();
    await tx.jewellery_stock_movement.update({ where: { id }, data: { status: 'completed', received_by: user.id, received_at: now, received_weight_g, ...(remarks && { remarks }), updated_by: user.id } });
    const moved = await tx.jewellery_stock.findUnique({ where: { id: m.stock_id } });
    const arrived = isLot(moved)
      ? await mergeIntoLot(tx, user, moved, m.to_location_id)
      : await tx.jewellery_stock.update({ where: { id: moved.id }, data: { location_id: m.to_location_id, status: 'in_stock', updated_at: now, updated_by: user.id } });
    // A different weight on arrival is explained by an adjustment.
    const diff = D(received_weight_g).minus(m.weight_g ?? 0);
    if (!diff.eq(0)) {
      await adjustTx(tx, user, arrived, {
        kind: 'correct',
        net_weight_g: s(D(arrived.net_weight_g).plus(diff)),
        gross_weight_g: s(D(arrived.gross_weight_g ?? arrived.net_weight_g).plus(diff)),
        reason: `Transfer difference: sent ${s(m.weight_g)} g, received ${received_weight_g} g`,
      });
    }
    await writeAudit(tx, { userId: user.id, action: 'receive', tableName: STOCK, recordId: arrived.id, changes: { sent: s(m.weight_g), received: received_weight_g } });
  });
  return getTransfer(user, id);
}

/** The sending office stops a transfer that has not arrived; a lot part goes back to its lot. */
export async function cancelTransfer(user, id, { reason }) {
  await prisma.$transaction(async (tx) => {
    const m = await transferFor(tx, id);
    assertOfficeAccess(user, MODULE, m.from_location_id, 'Transfer');
    if (m.status !== 'pending') throw badRequest('TRANSFER_STATUS', `This transfer is ${m.status}.`);
    const open = await openApproval(tx, MOVEMENT, id);
    if (open) await tx.approval_request.update({ where: { id: open.id }, data: { status: 'cancelled', decided_by: user.id, decided_at: new Date(), decision_note: reason } });
    await stopTransfer(tx, user, id, reason);
    await writeAudit(tx, { userId: user.id, action: 'cancel_transfer', tableName: STOCK, recordId: m.stock_id, changes: { reason } });
  });
  return getTransfer(user, id);
}

registerApprovalHandler(MOVEMENT, {
  approve: async (tx, request, actor) => {
    const m = await tx.jewellery_stock_movement.findUnique({ where: { id: request.record_id } });
    if (m.movement_type === 'transfer') return dispatch(tx, actor, m.id);
    if (m.movement_type === 'adjust') return applyAdjustment(tx, actor, m.id, request.proposed_changes);
  },
  reject: async (tx, request, actor) => {
    const m = await tx.jewellery_stock_movement.findUnique({ where: { id: request.record_id } });
    if (m.movement_type === 'transfer') return stopTransfer(tx, actor, m.id, request.decision_note);
    await tx.jewellery_stock_movement.update({ where: { id: m.id }, data: { status: 'rejected', updated_by: actor.id } });
  },
  cancel: async (tx, request, actor) => {
    const m = await tx.jewellery_stock_movement.findUnique({ where: { id: request.record_id } });
    if (m.movement_type === 'transfer') return stopTransfer(tx, actor, m.id, request.decision_note);
    await tx.jewellery_stock_movement.update({ where: { id: m.id }, data: { status: 'rejected', updated_by: actor.id } });
  },
});

// ---------------------------------------------------------------------------------------------
// Reading

const stockSelect = {
  id: true, tag_no: true, metal: true, purity_name: true, purity_pct: true, description: true, design_no: true, quantity: true,
  gross_weight_g: true, net_weight_g: true, reserved_quantity: true, reserved_weight_g: true, making_charge_type: true, making_charge_value: true,
  cost_amount: true, cost_currency_code: true, status: true, location_id: true, created_at: true, updated_at: true,
  jewellery_category: { select: { id: true, code: true, name: true, tracking_type: true } },
  location: { select: { id: true, code: true, name: true } },
};
const present = (r, photos = new Map()) => ({ ...r, tracking: r.tag_no ? 'tagged' : 'weight', photo_id: photos.get(r.id) ?? null });

/** The first picture (JPG/PNG file) of each stock record: its photo on the stock screens. */
export async function photosOf(ids) {
  if (!ids.length) return new Map();
  const rows = await prisma.attachment.findMany({ where: { table_name: 'jewellery_stock', record_id: { in: ids }, mime_type: { startsWith: 'image/' } }, select: { id: true, record_id: true }, orderBy: { id: 'asc' } });
  const out = new Map();
  for (const r of rows) if (!out.has(r.record_id)) out.set(r.record_id, r.id);
  return out;
}

// Pictures of a piece (B, decided 2026-12-12): visible to whoever sees the stock record, added or
// removed by stock managers while it is in stock.
registerAttachable('jewellery_stock', async (db, recordId, user) => {
  const st = await db.jewellery_stock.findUnique({ where: { id: recordId }, select: { location_id: true, status: true } });
  const scope = officeWhere(user, MODULE);
  const visible = st && can(user, PERMISSIONS.JEWELLERY_STOCK_VIEW, MODULE) && (!('location_id' in scope) || scope.location_id === st.location_id);
  if (!visible) return { canView: false };
  return { canView: true, canEdit: can(user, PERMISSIONS.JEWELLERY_STOCK_MANAGE, MODULE) && st.status === 'in_stock' };
});

export async function list(user, { search, metal, status, category_id, purity_name, tracking, location_id, ids, page, page_size }) {
  const where = {
    ...officeWhere(user, MODULE),
    ...(location_id && { location_id }),
    ...(ids ? { id: { in: ids } } : { status: status ?? 'in_stock' }),
    ...(metal && { metal }),
    ...(category_id && { category_id }),
    ...(purity_name && { purity_name }),
    ...(tracking === 'tagged' && { tag_no: { not: null } }),
    ...(tracking === 'weight' && { tag_no: null }),
    ...(search && { OR: [{ tag_no: { contains: search, mode: 'insensitive' } }, { description: { contains: search, mode: 'insensitive' } }, { design_no: { contains: search, mode: 'insensitive' } }] }),
  };
  if (location_id) assertOfficeAccess(user, MODULE, location_id, 'Office');
  const [total, rows] = await prisma.$transaction([
    prisma.jewellery_stock.count({ where }),
    prisma.jewellery_stock.findMany({ where, select: stockSelect, orderBy: [{ id: 'desc' }], skip: (page - 1) * page_size, take: page_size }),
  ]);
  const photos = await photosOf(rows.map((r) => r.id));
  return { total, page, page_size, data: rows.map((r) => present(r, photos)) };
}

/** In-stock totals per office, category, metal and karat. */
export async function summary(user) {
  const rows = await prisma.jewellery_stock.groupBy({
    by: ['location_id', 'category_id', 'metal', 'purity_name'],
    where: { ...officeWhere(user, MODULE), status: 'in_stock' },
    _sum: { quantity: true, net_weight_g: true, gross_weight_g: true, cost_amount: true },
    _count: { _all: true },
    orderBy: [{ location_id: 'asc' }, { category_id: 'asc' }, { metal: 'asc' }, { purity_name: 'asc' }],
  });
  return rows.map((r) => ({
    location_id: r.location_id, category_id: r.category_id, metal: r.metal, purity_name: r.purity_name, records: r._count._all,
    quantity: r._sum.quantity ?? 0, net_weight_g: s(r._sum.net_weight_g ?? 0), gross_weight_g: s(r._sum.gross_weight_g ?? 0), cost_amount: s(r._sum.cost_amount),
  }));
}

/** Whoever may see the stock's office, or the office it is travelling to, sees it. */
async function visibleStock(user, id) {
  const stock = await prisma.jewellery_stock.findUnique({ where: { id }, select: stockSelect });
  if (!stock) throw notFound('Stock record not found.');
  try {
    assertOfficeAccess(user, MODULE, stock.location_id, 'Stock record');
  } catch (e) {
    const incoming = await prisma.jewellery_stock_movement.findFirst({ where: { stock_id: id, movement_type: 'transfer', status: 'pending', to_location_id: user.location_id ?? -1 } });
    if (!incoming) throw e;
  }
  return stock;
}

export async function get(user, id) {
  const stock = await visibleStock(user, id);
  const movements = await prisma.jewellery_stock_movement.findMany({ where: { stock_id: id }, orderBy: { id: 'asc' } });
  return { ...present(stock, await photosOf([id])), movements };
}

function transferState(m, approval) {
  if (m.status === 'completed') return 'received';
  if (m.status === 'rejected') return 'cancelled';
  return m.approved_at ? 'in_transit' : approval ? 'waiting_approval' : 'in_transit';
}

export async function getTransfer(user, id) {
  const m = await prisma.jewellery_stock_movement.findUnique({
    where: { id },
    include: { jewellery_stock: { select: stockSelect } },
  });
  if (!m || m.movement_type !== 'transfer') throw notFound('Transfer not found.');
  const scope = officeWhere(user, MODULE);
  if ('location_id' in scope && ![m.from_location_id, m.to_location_id].includes(scope.location_id)) throw notFound('Transfer not found.');
  const approval = await openApproval(prisma, MOVEMENT, id);
  const { jewellery_stock: stock, ...rest } = m;
  return { ...rest, stock: present(stock), state: transferState(m, approval), approval_request: approval };
}

export async function listTransfers(user, { state, direction, page, page_size }) {
  const scope = officeWhere(user, MODULE);
  const mine = 'location_id' in scope ? scope.location_id : null;
  const where = {
    movement_type: 'transfer',
    ...(mine && (direction === 'incoming' ? { to_location_id: mine } : direction === 'outgoing' ? { from_location_id: mine } : { OR: [{ from_location_id: mine }, { to_location_id: mine }] })),
    ...(state === 'received' && { status: 'completed' }),
    ...(state === 'cancelled' && { status: 'rejected' }),
    ...(state === 'in_transit' && { status: 'pending', approved_at: { not: null } }),
    ...(state === 'waiting_approval' && { status: 'pending', approved_at: null }),
  };
  const [total, rows] = await prisma.$transaction([
    prisma.jewellery_stock_movement.count({ where }),
    prisma.jewellery_stock_movement.findMany({ where, select: { id: true }, orderBy: { id: 'desc' }, skip: (page - 1) * page_size, take: page_size }),
  ]);
  return { total, page, page_size, data: await Promise.all(rows.map((r) => getTransfer(user, r.id))) };
}
