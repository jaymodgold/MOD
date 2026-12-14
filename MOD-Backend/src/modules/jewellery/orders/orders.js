// Jewellery custom orders (A12.5). A saved customer orders pieces made by an outside supplier.
// - Sales, the Sales Manager and Admin take, edit (while `ordered`), cancel and bill orders.
// - Inventory Manager, Accounts, Finance and Admin send the order to the supplier (`sent`) and
//   receive it through an approved jewellery purchase from that supplier (`received`): each order
//   line gets one tagged piece of that purchase, held for the order (status `reserved`).
// - Rate: `locked` = the sheet's retail rate at order time (or typed), kept on the line; `delivery`
//   = the sheet at billing. Making from the line (default: the category's).
// - Advances now: the customer's own metal (old gold `order_metal`, exchange value). Money
//   advances come with payments (A13).
// - Bill: makes a final retail invoice of the received pieces (order_id set); the advances move to
//   it as paid (`old_gold_amount`) → `ready`. Delivery (A12.3) → order `delivered`. Cancelling the
//   invoice sends the order back to `received`.
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../../config/prisma.js';
import { signedIn } from '../../../middlewares/auth.js';
import { requirePermission } from '../../../middlewares/permission.js';
import { validate } from '../../../middlewares/validate.js';
import { PERMISSIONS, ROLES, rolesIn } from '../../../permissions/permissions.js';
import { assertOfficeAccess, officeForNew, officeWhere } from '../../../permissions/scope.js';
import { writeAudit } from '../../../utils/audit.js';
import { nextDocNo } from '../../../utils/docNumbers.js';
import { badRequest, conflict, notFound } from '../../../utils/errors.js';
import { decimal, idParams, optionalText, paging } from '../../../utils/validation.js';
import { D } from '../../../utils/weights.js';
import { freeAllocations, refreshInvoicePaid } from '../payments/paid.js';
import { rateFor } from '../rates/rates.js';
import { createTx, get as getInvoice, reserve } from '../sales/sales.service.js';

const MODULE = 'jewellery';
const TABLE = 'jewellery_order';
const s = (v) => (v == null ? null : v.toString());
const money = (v) => D(v).toDecimalPlaces(2);

function scopeWhere(user) {
  const codes = rolesIn(user, MODULE);
  const onlySales = codes.includes(ROLES.SALES) && !codes.some((c) => c !== ROLES.SALES);
  return { ...officeWhere(user, MODULE), ...(onlySales && { salesperson_id: user.id }) };
}

async function load(tx, user, id) {
  const order = await tx.jewellery_order.findUnique({ where: { id } });
  if (!order) throw notFound('Order not found.');
  assertOfficeAccess(user, MODULE, order.location_id, 'Order');
  return order;
}

function needStatus(order, ...allowed) {
  if (!allowed.includes(order.status)) throw badRequest('ORDER_STATUS', `This order is ${order.status}.`);
}

async function buildItems(tx, h, items) {
  const rows = [];
  for (const [i, it] of items.entries()) {
    const n = i + 1;
    const cat = it.category_id ? await tx.jewellery_category.findUnique({ where: { id: it.category_id } }) : null;
    if (it.category_id && !cat?.is_active) throw badRequest('BAD_REFERENCE', `Line ${n}: category not found or inactive.`);
    const sheet = await rateFor({ location_id: h.location_id, metal: it.metal, purity_name: it.purity_name, at: h.order_date }, tx);
    let rate = it.rate_per_g ?? null;
    let rateId = null;
    if (rate == null && sheet?.sell_rate_per_g) {
      rate = s(sheet.sell_rate_per_g);
      rateId = sheet.id;
    }
    if (h.rate_type === 'locked' && rate == null) throw badRequest('RATE_REQUIRED', `Line ${n}: no retail rate for ${it.metal} ${it.purity_name}; enter the rate to lock.`);
    const type = cat?.making_charge_type ?? 'per_gram';
    const def = cat?.making_charge_value != null && cat.currency_code === h.currency_code ? s(cat.making_charge_value) : null;
    const making = it.making_charge_value ?? def;
    const qty = it.quantity ?? 1;
    const weight = it.estimated_weight_g == null ? null : D(it.estimated_weight_g);
    let estimate = null;
    if (weight && rate != null) {
      const makingAmount = making == null ? D(0) : type === 'per_piece' ? D(qty).mul(making) : weight.mul(making);
      estimate = money(weight.mul(rate).plus(makingAmount));
    }
    rows.push({
      line_no: n,
      category_id: it.category_id ?? null,
      description: it.description ?? null,
      design_no: it.design_no ?? null,
      image_url: it.image_url ?? null,
      metal: it.metal,
      purity_name: it.purity_name,
      purity_pct: it.purity_pct ?? (sheet ? s(sheet.purity_pct) : null),
      quantity: qty,
      estimated_weight_g: s(weight),
      // A delivery-rate order keeps no rate: the sheet at billing decides.
      metal_rate_id: h.rate_type === 'locked' ? rateId : null,
      rate_per_g: h.rate_type === 'locked' ? rate : null,
      making_charge_type: type,
      default_making_charge: def,
      making_charge_value: making,
      estimated_amount: s(estimate),
    });
  }
  return rows;
}

async function header(tx, h) {
  const party = await tx.party.findUnique({ where: { id: h.party_id }, select: { is_active: true, party_type: true } });
  if (!party?.is_active || !['customer', 'both'].includes(party.party_type)) throw badRequest('BAD_REFERENCE', 'Customer not found or inactive.');
  if (h.agent_id) {
    const agent = await tx.agent.findUnique({ where: { id: h.agent_id } });
    if (!agent?.is_active) throw badRequest('BAD_REFERENCE', 'Agent not found or inactive.');
  } else if (h.commission_type || h.commission_value != null) {
    throw badRequest('NO_AGENT', 'Choose the agent for the commission.');
  }
  return {
    party_id: h.party_id, agent_id: h.agent_id ?? null, commission_type: h.agent_id ? (h.commission_type ?? 'per_gram') : null,
    commission_value: h.agent_id ? (h.commission_value ?? null) : null, expected_delivery_date: h.expected_delivery_date ?? null, remarks: h.remarks ?? null,
  };
}

const sumEstimate = (rows) => (rows.some((r) => r.estimated_amount == null) ? null : s(money(rows.reduce((t, r) => t.plus(r.estimated_amount), D(0)))));

export async function create(user, body) {
  const { items, location_id: requested, ...h } = body;
  const id = await prisma.$transaction(async (tx) => {
    const location_id = officeForNew(user, MODULE, requested);
    const office = await tx.location.findUnique({ where: { id: location_id }, select: { is_active: true, currency_code: true } });
    if (!office?.is_active) throw badRequest('OFFICE_INACTIVE', 'This office is not active.');
    const base = { location_id, currency_code: office.currency_code, order_date: h.order_date ?? new Date(), rate_type: h.rate_type };
    const rows = await buildItems(tx, base, items);
    const order = await tx.jewellery_order.create({
      data: {
        order_no: await nextDocNo(tx, { docType: 'JOR', locationId: location_id, at: base.order_date }),
        ...base, ...(await header(tx, h)), salesperson_id: user.id, estimated_amount: sumEstimate(rows), status: 'ordered', created_by: user.id, updated_by: user.id,
      },
    });
    for (const r of rows) await tx.jewellery_order_item.create({ data: { ...r, order_id: order.id, created_by: user.id, updated_by: user.id } });
    await writeAudit(tx, { userId: user.id, action: 'create', tableName: TABLE, recordId: order.id, changes: { order_no: order.order_no, rate_type: order.rate_type } });
    return order.id;
  });
  return get(user, id);
}

/** While `ordered`: header and lines are replaced (a locked rate is taken again unless typed). */
export async function update(user, id, body) {
  const { items, ...h } = body;
  await prisma.$transaction(async (tx) => {
    const order = await load(tx, user, id);
    needStatus(order, 'ordered');
    const rows = await buildItems(tx, { ...order, rate_type: h.rate_type ?? order.rate_type }, items);
    await tx.jewellery_order_item.deleteMany({ where: { order_id: id } });
    for (const r of rows) await tx.jewellery_order_item.create({ data: { ...r, order_id: id, created_by: user.id, updated_by: user.id } });
    await tx.jewellery_order.update({ where: { id }, data: { ...(await header(tx, h)), rate_type: h.rate_type ?? order.rate_type, estimated_amount: sumEstimate(rows), updated_at: new Date(), updated_by: user.id } });
    await writeAudit(tx, { userId: user.id, action: 'update', tableName: TABLE, recordId: id, changes: { lines: rows.length } });
  });
  return get(user, id);
}

export async function send(user, id, { supplier_party_id, sent_at }) {
  await prisma.$transaction(async (tx) => {
    const order = await load(tx, user, id);
    needStatus(order, 'ordered');
    const supplier = await tx.party.findUnique({ where: { id: supplier_party_id }, select: { is_active: true, party_type: true } });
    if (!supplier?.is_active || !['supplier', 'both'].includes(supplier.party_type)) throw badRequest('BAD_REFERENCE', 'Supplier not found or inactive.');
    await tx.jewellery_order.update({ where: { id }, data: { status: 'sent', supplier_party_id, sent_to_supplier_at: sent_at ?? new Date(), updated_at: new Date(), updated_by: user.id } });
    await writeAudit(tx, { userId: user.id, action: 'send', tableName: TABLE, recordId: id, changes: { supplier_party_id } });
  });
  return get(user, id);
}

/** Each order line takes one tagged piece of the supplier's approved purchase; held for the order. */
export async function receive(user, id, { purchase_id, lines }) {
  await prisma.$transaction(async (tx) => {
    const order = await load(tx, user, id);
    needStatus(order, 'sent');
    const p = await tx.jewellery_purchase.findUnique({ where: { id: purchase_id } });
    if (!p || p.location_id !== order.location_id) throw badRequest('BAD_REFERENCE', 'Purchase not found in this office.');
    if (p.status !== 'approved') throw badRequest('PURCHASE_STATUS', 'The purchase must be approved first.');
    if (p.party_id !== order.supplier_party_id) throw badRequest('OTHER_SUPPLIER', 'The purchase is from another supplier.');
    const items = await tx.jewellery_order_item.findMany({ where: { order_id: id } });
    const given = new Map(lines.map((l) => [l.order_item_id, l.stock_id]));
    if (given.size !== lines.length || new Set(lines.map((l) => l.stock_id)).size !== lines.length) throw badRequest('DUPLICATE_LINE', 'Each line and each piece once.');
    for (const it of items) {
      const stockId = given.get(it.id);
      if (!stockId) throw badRequest('LINE_MISSING', `Line ${it.line_no}: choose its piece.`);
      given.delete(it.id);
      const from = await tx.jewellery_purchase_item.count({ where: { purchase_id, stock_id: stockId } });
      const stock = await tx.jewellery_stock.findUnique({ where: { id: stockId } });
      if (!from || !stock?.tag_no) throw badRequest('BAD_REFERENCE', `Line ${it.line_no}: choose a tagged piece of this purchase.`);
      if (stock.status !== 'in_stock' || stock.location_id !== order.location_id) throw badRequest('STOCK_STATUS', `Line ${it.line_no}: tag ${stock.tag_no} is ${stock.status}.`);
      await reserve(tx, user, stock, {});
      await tx.jewellery_order_item.update({ where: { id: it.id }, data: { stock_id: stockId, updated_at: new Date(), updated_by: user.id } });
    }
    if (given.size) throw badRequest('BAD_REFERENCE', 'A line is not on this order.');
    await tx.jewellery_order.update({ where: { id }, data: { status: 'received', purchase_id, received_at: new Date(), updated_at: new Date(), updated_by: user.id } });
    await writeAudit(tx, { userId: user.id, action: 'receive', tableName: TABLE, recordId: id, changes: { purchase_id } });
  });
  return get(user, id);
}

async function freePieces(tx, user, orderId) {
  const items = await tx.jewellery_order_item.findMany({ where: { order_id: orderId, stock_id: { not: null } } });
  for (const it of items) {
    await tx.jewellery_stock.updateMany({ where: { id: it.stock_id, status: 'reserved' }, data: { status: 'in_stock', reserved_quantity: 0, reserved_weight_g: '0', updated_at: new Date(), updated_by: user.id } });
  }
  return items;
}

/** A final retail invoice of the received pieces; the customer's metal advances move to it. */
export async function bill(user, id) {
  const invoiceId = await prisma.$transaction(async (tx) => {
    const order = await load(tx, user, id);
    needStatus(order, 'received');
    const items = (await freePieces(tx, user, id)).sort((a, b) => a.line_no - b.line_no);
    const invId = await createTx(
      tx,
      user,
      {
        location_id: order.location_id, party_id: order.party_id, agent_id: order.agent_id, commission_type: order.commission_type,
        commission_value: s(order.commission_value), remarks: order.order_no,
        items: items.map((it) => ({ stock_id: it.stock_id, rate_per_g: order.rate_type === 'locked' ? s(it.rate_per_g) : null, making_charge_value: s(it.making_charge_value) })),
      },
      { order_id: id },
    );
    const advances = await tx.jewellery_old_gold.findMany({ where: { order_id: id, transaction_type: 'order_metal', status: 'completed', invoice_id: null } });
    const sum = advances.reduce((t, a) => t.plus(a.total_value ?? 0), D(0));
    const inv = await tx.jewellery_invoice.findUnique({ where: { id: invId } });
    if (sum.gt(inv.total_amount ?? 0)) throw badRequest('ADVANCE_ABOVE_TOTAL', `The customer's metal (${sum}) is more than the invoice (${inv.total_amount}).`);
    if (advances.length) {
      await tx.jewellery_old_gold.updateMany({ where: { id: { in: advances.map((a) => a.id) } }, data: { invoice_id: invId } });
      await tx.jewellery_invoice.update({ where: { id: invId }, data: { old_gold_amount: s(money(sum)) } });
    }
    await refreshInvoicePaid(tx, invId); // money advances on the order count on its invoice
    await tx.jewellery_order.update({ where: { id }, data: { status: 'ready', updated_at: new Date(), updated_by: user.id } });
    await writeAudit(tx, { userId: user.id, action: 'bill', tableName: TABLE, recordId: id, changes: { invoice_id: invId, advances: s(sum) } });
    return invId;
  });
  return { order: await get(user, id), invoice: await getInvoice(user, invoiceId) };
}

/** Before billing. The customer's metal must be cancelled (or kept) first; held pieces go back. */
export async function cancel(user, id, { reason }) {
  await prisma.$transaction(async (tx) => {
    const order = await load(tx, user, id);
    needStatus(order, 'ordered', 'sent', 'received');
    if (await tx.jewellery_old_gold.count({ where: { order_id: id, status: { in: ['pending', 'approved', 'completed'] } } })) {
      throw conflict('ORDER_ADVANCES', "The customer's metal is held on this order; cancel it first.");
    }
    await freePieces(tx, user, id);
    await freeAllocations(tx, { order_id: id }); // money advances stay on the payment
    await tx.jewellery_order.update({ where: { id }, data: { advance_amount: '0', status: 'cancelled', remarks: reason, updated_at: new Date(), updated_by: user.id } });
    await writeAudit(tx, { userId: user.id, action: 'cancel', tableName: TABLE, recordId: id, changes: { reason } });
  });
  return get(user, id);
}

export async function get(user, id) {
  const order = await prisma.jewellery_order.findUnique({
    where: { id },
    include: {
      party_jewellery_order_party_idToparty: { select: { id: true, name: true } },
      jewellery_order_item: { orderBy: { line_no: 'asc' }, include: { jewellery_stock: { select: { id: true, tag_no: true, net_weight_g: true } } } },
    },
  });
  const where = scopeWhere(user);
  if (!order || ('location_id' in where && where.location_id !== order.location_id) || (where.salesperson_id && where.salesperson_id !== order.salesperson_id)) throw notFound('Order not found.');
  const { jewellery_order_item: items, party_jewellery_order_party_idToparty: party, ...rest } = order;
  const [advances, invoice] = await Promise.all([
    prisma.jewellery_old_gold.findMany({ where: { order_id: id }, select: { id: true, receipt_no: true, status: true, total_value: true, invoice_id: true }, orderBy: { id: 'asc' } }),
    prisma.jewellery_invoice.findFirst({ where: { order_id: id, status: { not: 'cancelled' } }, select: { id: true, invoice_no: true, total_amount: true, delivery_status: true } }),
  ]);
  return { ...rest, party, items, advances, invoice };
}

export async function list(user, { search, status, party_id, from, to, page, page_size }) {
  const where = {
    ...scopeWhere(user),
    ...(status && { status }),
    ...(party_id && { party_id }),
    ...((from || to) && { order_date: { ...(from && { gte: from }), ...(to && { lte: to }) } }),
    ...(search && { order_no: { contains: search, mode: 'insensitive' } }),
  };
  const [total, data] = await prisma.$transaction([
    prisma.jewellery_order.count({ where }),
    prisma.jewellery_order.findMany({ where, orderBy: [{ order_date: 'desc' }, { id: 'desc' }], skip: (page - 1) * page_size, take: page_size }),
  ]);
  return { total, page, page_size, data };
}

// ---------------------------------------------------------------------------------------------
// Routes

const id = z.coerce.number().int().positive();
const positive = (places) => decimal({ places }).refine((v) => Number(v) > 0, 'More than 0.');
const item = z.object({
  category_id: id.nullish(),
  description: optionalText(500),
  design_no: optionalText(100),
  image_url: optionalText(1000),
  metal: z.enum(['gold', 'silver']),
  purity_name: z.string().trim().min(1).max(20),
  purity_pct: decimal({ places: 3 }).refine((v) => Number(v) > 0 && Number(v) <= 100, '0-100.').nullish(),
  quantity: z.coerce.number().int().positive().optional(),
  estimated_weight_g: positive(3).nullish(),
  rate_per_g: positive(4).nullish(), // locked: empty → the sheet's retail rate
  making_charge_value: decimal({ places: 4 }).nullish(), // empty → the category's
});
const head = {
  party_id: id,
  rate_type: z.enum(['locked', 'delivery']),
  expected_delivery_date: z.coerce.date().nullish(),
  agent_id: id.nullish(),
  commission_type: z.enum(['per_gram', 'per_invoice']).nullish(),
  commission_value: decimal({ places: 4 }).nullish(),
  remarks: optionalText(1000),
  items: z.array(item).min(1, 'Add at least one line.').max(100),
};
const createBody = z.object({ location_id: id.optional(), order_date: z.coerce.date().optional(), ...head });
const listQuery = z.object({
  search: z.string().trim().max(100).optional(),
  status: z.enum(['ordered', 'sent', 'received', 'ready', 'delivered', 'cancelled']).optional(),
  party_id: id.optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  ...paging,
});
const reason = z.object({ reason: z.string().trim().min(1).max(1000) });

const router = Router();
router.use(signedIn);
const view = requirePermission(PERMISSIONS.JEWELLERY_ORDER_VIEW, MODULE);
const manage = requirePermission(PERMISSIONS.JEWELLERY_ORDER_MANAGE, MODULE);
const supply = requirePermission(PERMISSIONS.JEWELLERY_ORDER_SUPPLY, MODULE);

router.get('/', view, validate({ query: listQuery }), async (req, res) => res.json(await list(req.user, req.valid.query)));
router.get('/:id', view, validate({ params: idParams }), async (req, res) => res.json({ data: await get(req.user, req.valid.params.id) }));
router.post('/', manage, validate({ body: createBody }), async (req, res) => res.status(201).json({ data: await create(req.user, req.valid.body) }));
router.put('/:id', manage, validate({ params: idParams, body: z.object(head) }), async (req, res) => res.json({ data: await update(req.user, req.valid.params.id, req.valid.body) }));
router.post('/:id/send', supply, validate({ params: idParams, body: z.object({ supplier_party_id: id, sent_at: z.coerce.date().optional() }) }), async (req, res) =>
  res.json({ data: await send(req.user, req.valid.params.id, req.valid.body) }),
);
router.post('/:id/receive', supply, validate({ params: idParams, body: z.object({ purchase_id: id, lines: z.array(z.object({ order_item_id: id, stock_id: id })).min(1).max(100) }) }), async (req, res) =>
  res.json({ data: await receive(req.user, req.valid.params.id, req.valid.body) }),
);
router.post('/:id/bill', manage, validate({ params: idParams }), async (req, res) => res.json({ data: await bill(req.user, req.valid.params.id) }));
router.post('/:id/cancel', manage, validate({ params: idParams, body: reason }), async (req, res) => res.json({ data: await cancel(req.user, req.valid.params.id, req.valid.body) }));

export default router;
