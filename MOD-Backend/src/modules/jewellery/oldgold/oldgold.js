// Jewellery old gold (A12.4): Sales, the Sales Manager and Admin take old gold from customers.
// - buy: we pay the customer (cash, A13). Waits for the Sales Manager (the Manager's and Admin's
//   apply at once) → `approved`; the customer is credited and the gold enters stock.
// - exchange: against a final, undelivered money invoice of the same office; no approval →
//   `completed`; its value counts as paid on the invoice (`old_gold_amount`).
// - order_metal: the customer's own metal for an order (A12.5), at exchange value, no approval →
//   `completed`; an advance that moves to the invoice when the order is billed.
// Value per item: calculated = net x the sheet's old gold buy / exchange rate (or typed) less an
// optional deduction %; or agreed (typed amount). Stock: one OLD GOLD lot per office, metal and
// karat at the paid value (average cost), with an `old_gold_in` movement.
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../../config/prisma.js';
import { signedIn } from '../../../middlewares/auth.js';
import { requirePermission } from '../../../middlewares/permission.js';
import { validate } from '../../../middlewares/validate.js';
import { AREAS, PERMISSIONS, ROLES, rolesIn } from '../../../permissions/permissions.js';
import { assertOfficeAccess, officeForNew, officeWhere } from '../../../permissions/scope.js';
import { writeAudit } from '../../../utils/audit.js';
import { nextDocNo } from '../../../utils/docNumbers.js';
import { badRequest, conflict, forbidden, notFound } from '../../../utils/errors.js';
import { decimal, idParams, optionalText, paging } from '../../../utils/validation.js';
import { D } from '../../../utils/weights.js';
import { registerApprovalHandler, requestApproval } from '../../shared/approvals/approvals.service.js';
import { postSource } from '../ledger/posting.js';
import { rateFor } from '../rates/rates.js';
import { addToLot, notCounting } from '../stock/stock.service.js';

const MODULE = 'jewellery';
const TABLE = 'jewellery_old_gold';
export const OLD_GOLD_CATEGORY = 'OLDGOLD';
const s = (v) => (v == null ? null : v.toString());
const money = (v) => D(v).toDecimalPlaces(2);
const grams = (v) => D(v).toDecimalPlaces(3);
const LIVE = ['pending', 'approved', 'completed'];

const isSales = (user) => rolesIn(user, MODULE).some((c) => [ROLES.SALES, ROLES.SALES_MANAGER, ROLES.ADMIN].includes(c));
const isManager = (user) => rolesIn(user, MODULE).some((c) => [ROLES.SALES_MANAGER, ROLES.ADMIN].includes(c));

function scopeWhere(user) {
  const codes = rolesIn(user, MODULE);
  const onlySales = codes.includes(ROLES.SALES) && !codes.some((c) => c !== ROLES.SALES);
  return { ...officeWhere(user, MODULE), ...(onlySales && { salesperson_id: user.id }) };
}

export async function oldGoldCategory(tx, user) {
  const have = await tx.jewellery_category.findFirst({ where: { code: OLD_GOLD_CATEGORY } });
  if (have) return have;
  return tx.jewellery_category.create({ data: { code: OLD_GOLD_CATEGORY, name: 'Old gold', tracking_type: 'weight', created_by: user.id, updated_by: user.id } });
}

async function buildItems(tx, h, items) {
  const field = h.transaction_type === 'buy' ? 'old_gold_buy_rate_per_g' : 'exchange_value_per_g';
  const rows = [];
  for (const [i, it] of items.entries()) {
    const n = i + 1;
    const net = D(it.net_weight_g);
    if (it.gross_weight_g != null && net.gt(it.gross_weight_g)) throw badRequest('NET_ABOVE_GROSS', `Line ${n}: net is more than gross.`);
    const method = it.valuation_method ?? 'calculated';
    const sheet = await rateFor({ location_id: h.location_id, metal: it.metal, purity_name: it.purity_name, at: h.received_at }, tx);
    const pct = it.purity_pct ?? (sheet ? s(sheet.purity_pct) : null);
    let rate = it.rate_per_g ?? null;
    let rateId = null;
    let amount;
    if (method === 'agreed') {
      if (it.amount == null) throw badRequest('AMOUNT_REQUIRED', `Line ${n}: enter the agreed amount.`);
      amount = money(it.amount);
    } else {
      if (it.amount != null) throw badRequest('AMOUNT_CALCULATED', `Line ${n}: a calculated line has no typed amount; choose agreed.`);
      if (rate == null) {
        if (!sheet?.[field]) throw badRequest('RATE_REQUIRED', `Line ${n}: no ${h.transaction_type} rate for ${it.metal} ${it.purity_name}; enter the rate.`);
        rate = s(sheet[field]);
        rateId = sheet.id;
      }
      amount = money(net.mul(rate).mul(D(100).minus(it.deduction_pct ?? 0)).div(100));
    }
    rows.push({
      line_no: n,
      description: it.description ?? null,
      metal: it.metal,
      purity_name: it.purity_name,
      purity_pct: pct,
      gross_weight_g: it.gross_weight_g ?? s(net),
      net_weight_g: s(net),
      fine_weight_g: pct == null ? null : s(grams(net.mul(pct).div(100))),
      valuation_method: method,
      deduction_pct: method === 'calculated' ? (it.deduction_pct ?? null) : null,
      metal_rate_id: rateId,
      rate_per_g: rate,
      amount: s(amount),
    });
  }
  return rows;
}

/** The exchange invoice: final, money, not delivered, same office; the value fits what is owed. */
async function exchangeInvoice(tx, h, value) {
  if (!h.invoice_id) throw badRequest('INVOICE_REQUIRED', 'Choose the invoice this old gold is exchanged against.');
  const inv = await tx.jewellery_invoice.findUnique({ where: { id: h.invoice_id } });
  if (!inv || inv.location_id !== h.location_id) throw badRequest('BAD_REFERENCE', 'Invoice not found in this office.');
  if (inv.status !== 'final' || inv.delivery_status === 'delivered') throw badRequest('INVOICE_STATUS', 'Exchange only against a final invoice not yet delivered.');
  if (inv.settlement_type !== 'money') throw badRequest('INVOICE_MONEY', 'Exchange only against a money invoice.');
  const owed = D(inv.total_amount ?? 0).minus(inv.paid_amount ?? 0).minus(inv.old_gold_amount ?? 0);
  if (D(value).gt(owed)) throw badRequest('EXCHANGE_TOO_HIGH', `The old gold (${value}) is more than the invoice still owes (${owed}).`);
  return inv;
}

/** The order's customer metal (fine grams) from its live order_metal receipts. */
async function orderMetal(tx, actor, orderId) {
  const items = await tx.jewellery_old_gold_item.findMany({ where: { jewellery_old_gold: { order_id: orderId, status: { in: ['approved', 'completed'] } } }, select: { fine_weight_g: true } });
  const fine = items.reduce((t, i) => t.plus(i.fine_weight_g ?? 0), D(0));
  await tx.jewellery_order.update({ where: { id: orderId }, data: { customer_metal_fine_g: s(grams(fine)), updated_at: new Date(), updated_by: actor.id } });
}

/** Gold enters the office's OLD GOLD lot; the receipt is posted. */
async function apply(tx, actor, id, status) {
  const og = await tx.jewellery_old_gold.findUnique({ where: { id }, include: { jewellery_old_gold_item: { orderBy: { line_no: 'asc' } } } });
  if (og.status !== 'pending') throw badRequest('OLD_GOLD_STATUS', `This receipt is ${og.status}.`);
  const cat = await oldGoldCategory(tx, actor);
  const now = new Date();
  for (const it of og.jewellery_old_gold_item) {
    const lot = await addToLot(tx, actor, {
      location_id: og.location_id, category_id: cat.id, metal: it.metal, purity_name: it.purity_name, purity_pct: it.purity_pct,
      gross: it.gross_weight_g, net: it.net_weight_g, quantity: 0, cost: it.amount, currency: og.currency_code,
    });
    await tx.jewellery_old_gold_item.update({ where: { id: it.id }, data: { stock_id: lot.id, updated_at: now, updated_by: actor.id } });
    await tx.jewellery_stock_movement.create({
      data: {
        stock_id: lot.id, movement_type: 'old_gold_in', to_location_id: og.location_id, old_gold_item_id: it.id, quantity: 0, weight_g: it.net_weight_g,
        moved_at: now, status: 'completed', approved_by: actor.id, approved_at: now, remarks: og.receipt_no, created_by: actor.id, updated_by: actor.id,
      },
    });
  }
  await tx.jewellery_old_gold.update({ where: { id }, data: { status, approved_by: actor.id, approved_at: now, updated_at: now, updated_by: actor.id } });
  if (og.invoice_id) {
    const inv = await tx.jewellery_invoice.findUnique({ where: { id: og.invoice_id } });
    await tx.jewellery_invoice.update({ where: { id: inv.id }, data: { old_gold_amount: s(money(D(inv.old_gold_amount ?? 0).plus(og.total_value))), updated_at: now, updated_by: actor.id } });
  }
  if (og.order_id) await orderMetal(tx, actor, og.order_id);
  await postSource(tx, actor, 'old_gold', id);
}

export async function create(user, body) {
  const { items, location_id: requested, ...h } = body;
  const id = await prisma.$transaction(async (tx) => {
    if (!isSales(user)) throw forbidden('Sales staff take old gold.');
    const location_id = officeForNew(user, MODULE, requested);
    const office = await tx.location.findUnique({ where: { id: location_id }, select: { is_active: true, currency_code: true } });
    if (!office?.is_active) throw badRequest('OFFICE_INACTIVE', 'This office is not active.');
    const head = { ...h, location_id, received_at: h.received_at ?? new Date() };
    const rows = await buildItems(tx, head, items);
    const total = money(rows.reduce((t, r) => t.plus(r.amount), D(0)));

    let who;
    if (head.transaction_type === 'order_metal') {
      if (!head.order_id) throw badRequest('ORDER_REQUIRED', 'Choose the order this metal is for.');
      const order = await tx.jewellery_order.findUnique({ where: { id: head.order_id } });
      if (!order || order.location_id !== location_id) throw badRequest('BAD_REFERENCE', 'Order not found in this office.');
      if (!['ordered', 'sent', 'received'].includes(order.status)) throw badRequest('ORDER_STATUS', `This order is ${order.status}.`);
      who = { party_id: order.party_id, walk_in_name: null, walk_in_phone: null, order_id: order.id };
    } else if (head.order_id) {
      throw badRequest('NO_ORDER', 'Only customer metal for an order is linked to an order.');
    } else if (head.transaction_type === 'exchange') {
      const inv = await exchangeInvoice(tx, head, total);
      who = { party_id: inv.party_id, walk_in_name: inv.walk_in_name, walk_in_phone: inv.walk_in_phone, invoice_id: inv.id };
    } else {
      if (head.invoice_id) throw badRequest('NO_INVOICE', 'A buy is not linked to an invoice.');
      if (head.party_id) {
        const party = await tx.party.findUnique({ where: { id: head.party_id }, select: { is_active: true, party_type: true } });
        if (!party?.is_active || !['customer', 'both'].includes(party.party_type)) throw badRequest('BAD_REFERENCE', 'Customer not found or inactive.');
        who = { party_id: head.party_id, walk_in_name: null, walk_in_phone: null };
      } else {
        if (!head.walk_in_name) throw badRequest('CUSTOMER_REQUIRED', 'Choose a customer or enter the walk-in name.');
        who = { party_id: null, walk_in_name: head.walk_in_name, walk_in_phone: head.walk_in_phone ?? null };
      }
    }

    const og = await tx.jewellery_old_gold.create({
      data: {
        receipt_no: await nextDocNo(tx, { docType: 'JOG', locationId: location_id, at: head.received_at }),
        transaction_type: head.transaction_type, location_id, received_at: head.received_at, ...who,
        salesperson_id: user.id, currency_code: office.currency_code, total_value: s(total), status: 'pending',
        remarks: head.remarks ?? null, created_by: user.id, updated_by: user.id,
      },
    });
    for (const r of rows) await tx.jewellery_old_gold_item.create({ data: { ...r, old_gold_id: og.id, created_by: user.id, updated_by: user.id } });

    if (head.transaction_type !== 'buy') {
      await apply(tx, user, og.id, 'completed');
    } else {
      const request = await requestApproval(tx, user, {
        module: MODULE, tableName: TABLE, recordId: og.id, action: 'create',
        proposedChanges: { receipt_no: og.receipt_no, total_value: s(total) }, locationId: location_id, area: AREAS.SALES,
      });
      if (!request) await apply(tx, user, og.id, 'approved');
    }
    await writeAudit(tx, { userId: user.id, action: 'create', tableName: TABLE, recordId: og.id, changes: { receipt_no: og.receipt_no, type: og.transaction_type, total_value: s(total) } });
    return og.id;
  });
  return get(user, id);
}

registerApprovalHandler(TABLE, {
  approve: (tx, request, actor) => apply(tx, actor, request.record_id, 'approved'),
  reject: (tx, request, actor) => tx.jewellery_old_gold.update({ where: { id: request.record_id }, data: { status: 'rejected', updated_at: new Date(), updated_by: actor.id } }),
  cancel: (tx, request, actor) => tx.jewellery_old_gold.update({ where: { id: request.record_id }, data: { status: 'cancelled', updated_at: new Date(), updated_by: actor.id } }),
  // taking a decision back: an approved receipt leaves the lot again (while unpaid, its exchange invoice not delivered, its grams still free) and waits
  canReopen: async (db, request) => {
    const og = await db.jewellery_old_gold.findUnique({ where: { id: request.record_id }, include: { jewellery_old_gold_item: true } });
    if (!og) return false;
    if (request.status !== 'approved') return og.status === 'rejected';
    if (og.status !== 'approved' || D(og.paid_amount ?? 0).gt(0)) return false;
    if (og.invoice_id && (await db.jewellery_invoice.findUnique({ where: { id: og.invoice_id }, select: { delivery_status: true } }))?.delivery_status === 'delivered') return false;
    for (const it of og.jewellery_old_gold_item) {
      const lot = it.stock_id ? await db.jewellery_stock.findUnique({ where: { id: it.stock_id } }) : null;
      if (!lot || lot.status !== 'in_stock' || D(lot.net_weight_g ?? 0).minus(lot.reserved_weight_g ?? 0).lt(it.net_weight_g)) return false;
    }
    return true;
  },
  reopenApproved: async (tx, request, actor) => {
    const og = await tx.jewellery_old_gold.findUnique({ where: { id: request.record_id }, include: { jewellery_old_gold_item: true } });
    const now = new Date();
    await takeOut(tx, actor, og, now, 'Approval taken back');
    await tx.jewellery_old_gold.update({ where: { id: og.id }, data: { status: 'pending', approved_by: null, approved_at: null, updated_at: now, updated_by: actor.id } });
    if (og.order_id) await orderMetal(tx, actor, og.order_id);
    await postSource(tx, actor, 'old_gold', og.id);
  },
  // a rejected old gold receipt waits again
  reopen: (tx, request, actor) => tx.jewellery_old_gold.updateMany({ where: { id: request.record_id, status: 'rejected' }, data: { status: 'pending', updated_at: new Date(), updated_by: actor.id } }),
});

/**
 * Takes an applied receipt's grams out of the lot again, with its value (checks first: unpaid, the exchange invoice not delivered,
 * the grams still free in the lot). Used by cancelling an approved receipt and by taking its approval back.
 */
async function takeOut(tx, user, og, now, label) {
  if (D(og.paid_amount).gt(0)) throw badRequest('OLD_GOLD_PAID', 'This receipt is paid; reverse the payment first.');
  if (og.invoice_id) {
    const inv = await tx.jewellery_invoice.findUnique({ where: { id: og.invoice_id } });
    if (inv.delivery_status === 'delivered') throw badRequest('INVOICE_DELIVERED', 'The invoice is delivered; use a sales return.');
    await tx.jewellery_invoice.update({ where: { id: inv.id }, data: { old_gold_amount: s(money(D(inv.old_gold_amount ?? 0).minus(og.total_value))), updated_at: now, updated_by: user.id } });
  }
  for (const it of og.jewellery_old_gold_item) {
    const lot = await tx.jewellery_stock.findUnique({ where: { id: it.stock_id } });
    const free = D(lot.net_weight_g ?? 0).minus(lot.reserved_weight_g ?? 0);
    if (lot.status !== 'in_stock' || free.lt(it.net_weight_g)) throw conflict('STOCK_USED', `Line ${it.line_no}: the old gold has already left the lot.`);
    await notCounting(tx, lot);
    const cost = D(lot.cost_amount ?? 0).minus(it.amount ?? 0);
    await tx.jewellery_stock.update({
      where: { id: lot.id },
      data: {
        net_weight_g: s(grams(D(lot.net_weight_g).minus(it.net_weight_g))),
        gross_weight_g: s(grams(D(lot.gross_weight_g ?? lot.net_weight_g).minus(it.gross_weight_g ?? it.net_weight_g))),
        cost_amount: lot.cost_amount == null ? null : s(money(cost.lt(0) ? D(0) : cost)),
        updated_at: now, updated_by: user.id,
      },
    });
    await tx.jewellery_stock_movement.create({
      data: {
        stock_id: lot.id, movement_type: 'adjust', from_location_id: og.location_id, old_gold_item_id: it.id, quantity: 0, weight_g: s(D(it.net_weight_g).neg()),
        moved_at: now, status: 'completed', approved_by: user.id, approved_at: now, remarks: `${label} ${og.receipt_no}`, created_by: user.id, updated_by: user.id,
      },
    });
  }
}

/**
 * Pending: cancelled at once. Applied: the Sales Manager / Admin, while unpaid, the exchange
 * invoice undelivered and the grams still free in the lot; they leave with their value.
 */
export async function cancel(user, id, { reason }) {
  await prisma.$transaction(async (tx) => {
    const og = await tx.jewellery_old_gold.findUnique({ where: { id }, include: { jewellery_old_gold_item: true } });
    if (!og) throw notFound('Old gold receipt not found.');
    assertOfficeAccess(user, MODULE, og.location_id, 'Old gold receipt');
    if (!LIVE.includes(og.status)) throw badRequest('OLD_GOLD_STATUS', `This receipt is ${og.status}.`);
    const now = new Date();
    if (og.status === 'pending') {
      await tx.approval_request.updateMany({ where: { table_name: TABLE, record_id: id, status: { in: ['pending', 'returned'] } }, data: { status: 'cancelled', decided_by: user.id, decided_at: now, decision_note: reason } });
    } else {
      if (!isManager(user)) throw forbidden('The Sales Manager cancels an approved receipt.');
      await takeOut(tx, user, og, now, 'Cancel');
    }
    await tx.jewellery_old_gold.update({ where: { id }, data: { status: 'cancelled', remarks: reason, updated_at: now, updated_by: user.id } });
    if (og.order_id) await orderMetal(tx, user, og.order_id);
    await postSource(tx, user, 'old_gold', id);
    await writeAudit(tx, { userId: user.id, action: 'cancel', tableName: TABLE, recordId: id, changes: { reason } });
  });
  return get(user, id);
}

export async function get(user, id) {
  const og = await prisma.jewellery_old_gold.findUnique({
    where: { id },
    include: { party: { select: { id: true, name: true } }, jewellery_old_gold_item: { orderBy: { line_no: 'asc' } } },
  });
  const where = scopeWhere(user);
  if (!og || ('location_id' in where && where.location_id !== og.location_id) || (where.salesperson_id && where.salesperson_id !== og.salesperson_id)) throw notFound('Old gold receipt not found.');
  const { jewellery_old_gold_item: items, ...rest } = og;
  const approval = await prisma.approval_request.findFirst({ where: { table_name: TABLE, record_id: id, status: { in: ['pending', 'returned'] } }, select: { id: true, status: true } });
  return { ...rest, items, approval_request: approval };
}

export async function list(user, { search, status, transaction_type, party_id, invoice_id, from, to, page, page_size }) {
  const where = {
    ...scopeWhere(user),
    ...(status && { status }),
    ...(transaction_type && { transaction_type }),
    ...(party_id && { party_id }),
    ...(invoice_id && { invoice_id }),
    ...((from || to) && { received_at: { ...(from && { gte: from }), ...(to && { lte: to }) } }),
    ...(search && { OR: [{ receipt_no: { contains: search, mode: 'insensitive' } }, { walk_in_name: { contains: search, mode: 'insensitive' } }, { walk_in_phone: { contains: search } }] }),
  };
  const [total, data] = await prisma.$transaction([
    prisma.jewellery_old_gold.count({ where }),
    prisma.jewellery_old_gold.findMany({ where, include: { party: { select: { id: true, name: true } } }, orderBy: [{ received_at: 'desc' }, { id: 'desc' }], skip: (page - 1) * page_size, take: page_size }),
  ]);
  return { total, page, page_size, data };
}

// ---------------------------------------------------------------------------------------------
// Routes

const id = z.coerce.number().int().positive();
const positive = (places) => decimal({ places }).refine((v) => Number(v) > 0, 'More than 0.');
const item = z.object({
  description: optionalText(500),
  metal: z.enum(['gold', 'silver']),
  purity_name: z.string().trim().min(1).max(20),
  purity_pct: decimal({ places: 3 }).refine((v) => Number(v) > 0 && Number(v) <= 100, '0-100.').nullish(), // empty → the sheet's
  gross_weight_g: positive(3).nullish(),
  net_weight_g: positive(3),
  valuation_method: z.enum(['calculated', 'agreed']).optional(),
  deduction_pct: decimal({ places: 4 }).refine((v) => Number(v) >= 0 && Number(v) < 100, '0-100.').nullish(),
  rate_per_g: positive(4).nullish(), // empty → the sheet's
  amount: positive(2).nullish(), // agreed only
});
const createBody = z.object({
  location_id: id.optional(),
  transaction_type: z.enum(['buy', 'exchange', 'order_metal']),
  order_id: id.nullish(), // order_metal
  party_id: id.nullish(),
  walk_in_name: optionalText(200),
  walk_in_phone: optionalText(50),
  invoice_id: id.nullish(), // exchange
  received_at: z.coerce.date().optional(),
  remarks: optionalText(1000),
  items: z.array(item).min(1, 'Add at least one line.').max(100),
});
const listQuery = z.object({
  search: z.string().trim().max(100).optional(),
  status: z.enum(['pending', 'approved', 'completed', 'rejected', 'cancelled']).optional(),
  transaction_type: z.enum(['buy', 'exchange', 'order_metal']).optional(),
  party_id: id.optional(),
  invoice_id: id.optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  ...paging,
});

const router = Router();
router.use(signedIn);
const view = requirePermission(PERMISSIONS.JEWELLERY_OLD_GOLD_VIEW, MODULE);
const manage = requirePermission(PERMISSIONS.JEWELLERY_OLD_GOLD_MANAGE, MODULE);

router.get('/', view, validate({ query: listQuery }), async (req, res) => res.json(await list(req.user, req.valid.query)));
router.get('/:id', view, validate({ params: idParams }), async (req, res) => res.json({ data: await get(req.user, req.valid.params.id) }));
router.post('/', manage, validate({ body: createBody }), async (req, res) => res.status(201).json({ data: await create(req.user, req.valid.body) }));
router.post('/:id/cancel', manage, validate({ params: idParams, body: z.object({ reason: z.string().trim().min(1).max(1000) }) }), async (req, res) =>
  res.json({ data: await cancel(req.user, req.valid.params.id, req.valid.body) }),
);

export default router;
