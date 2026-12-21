// Jewellery sales returns (A12.6a): lines of a delivered money invoice come back.
// - Sales, the Sales Manager and Admin of the office create a return; it waits for the Sales
//   Manager (the Manager's and Admin's apply at once).
// - Per line: a whole tagged piece, or grams (and pieces) of a lot line. Amount = what the line was really
//   charged (its amount less its share of the invoice's discount; pro rata for grams); refund = amount - deduction.
// - The agent's commission on the returned goods goes back: per gram on the returned net grams; a fixed amount per
//   invoice only when everything on the invoice has come back.
// - On approval: tagged pieces go back `in_stock`; lot grams go back to the lot at its average
//   cost; each line gets a `sale_return` movement; a saved customer is credited the refund (paid
//   out with payments, A13, when refund_type is `refund`). Walk-ins: no ledger.
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../../config/prisma.js';
import { signedIn } from '../../../middlewares/auth.js';
import { requirePermission } from '../../../middlewares/permission.js';
import { validate } from '../../../middlewares/validate.js';
import { AREAS, PERMISSIONS, ROLES, rolesIn } from '../../../permissions/permissions.js';
import { assertOfficeAccess, officeWhere } from '../../../permissions/scope.js';
import { writeAudit } from '../../../utils/audit.js';
import { nextDocNo } from '../../../utils/docNumbers.js';
import { badRequest, conflict, forbidden, notFound } from '../../../utils/errors.js';
import { decimal, idParams, optionalText, paging } from '../../../utils/validation.js';
import { D } from '../../../utils/weights.js';
import { registerApprovalHandler, requestApproval } from '../../shared/approvals/approvals.service.js';
import { postSource } from '../ledger/posting.js';
import { refreshReturnPaid } from '../payments/paid.js';
import { addToLot } from '../stock/stock.service.js';

const MODULE = 'jewellery';
const TABLE = 'jewellery_sale_return';
const LIVE = ['pending', 'approved', 'completed'];
const s = (v) => (v == null ? null : v.toString());
const money = (v) => D(v).toDecimalPlaces(2);
const grams = (v) => D(v).toDecimalPlaces(3);

const isSales = (user) => rolesIn(user, MODULE).some((c) => [ROLES.SALES, ROLES.SALES_MANAGER, ROLES.ADMIN].includes(c));

function scopeWhere(user) {
  const codes = rolesIn(user, MODULE);
  const onlySales = codes.includes(ROLES.SALES) && !codes.some((c) => c !== ROLES.SALES);
  return { ...officeWhere(user, MODULE), ...(onlySales && { salesperson_id: user.id }) };
}

/** Grams and pieces of an invoice line already in live returns. */
async function returnedSoFar(tx, invoiceItemId) {
  const rows = await tx.jewellery_sale_return_item.findMany({ where: { invoice_item_id: invoiceItemId, jewellery_sale_return: { status: { in: LIVE } } }, select: { net_weight_g: true, quantity: true } });
  return { weight: rows.reduce((t, r) => t.plus(r.net_weight_g ?? 0), D(0)), quantity: rows.reduce((t, r) => t + (r.quantity ?? 0), 0) };
}

/** What each line was really charged: its amount less its share of the header discount (the last line takes the rounding). */
async function chargedAmounts(tx, inv) {
  const lines = await tx.jewellery_invoice_item.findMany({ where: { invoice_id: inv.id }, orderBy: { line_no: 'asc' }, select: { id: true, amount: true } });
  const base = lines.reduce((t, l) => t.plus(l.amount ?? 0), D(0));
  const discount = D(inv.discount_amount ?? 0);
  const out = new Map();
  let left = discount;
  for (const [i, l] of lines.entries()) {
    const share = discount.lte(0) || base.lte(0) ? D(0) : i === lines.length - 1 ? left : money(discount.mul(l.amount ?? 0).div(base));
    left = left.minus(share);
    out.set(l.id, D(l.amount ?? 0).minus(share));
  }
  return out;
}

async function buildItems(tx, inv, items) {
  const charged = await chargedAmounts(tx, inv);
  const rows = [];
  const seen = new Set();
  for (const [i, it] of items.entries()) {
    const n = i + 1;
    if (seen.has(it.invoice_item_id)) throw badRequest('DUPLICATE_LINE', `Line ${n}: this invoice line is already on the return.`);
    seen.add(it.invoice_item_id);
    const line = await tx.jewellery_invoice_item.findUnique({ where: { id: it.invoice_item_id }, include: { jewellery_stock: true } });
    if (!line || line.invoice_id !== inv.id) throw badRequest('BAD_REFERENCE', `Line ${n}: not a line of this invoice.`);
    const done = await returnedSoFar(tx, line.id);
    const lineNet = D(line.net_weight_g ?? 0);
    let weight;
    let qty;
    if (line.jewellery_stock?.tag_no) {
      if (it.weight_g != null) throw badRequest('PIECE_WHOLE', `Line ${n}: tag ${line.jewellery_stock.tag_no} comes back whole.`);
      if (done.weight.gt(0)) throw badRequest('ALREADY_RETURNED', `Line ${n}: tag ${line.jewellery_stock.tag_no} is already returned.`);
      weight = lineNet;
      qty = 1;
    } else {
      weight = it.weight_g != null ? D(it.weight_g) : lineNet.minus(done.weight);
      qty = it.quantity ?? (it.weight_g == null ? (line.quantity ?? 0) - done.quantity : 0);
      if (weight.lte(0) || weight.gt(lineNet.minus(done.weight))) throw badRequest('RETURN_TOO_MUCH', `Line ${n}: only ${lineNet.minus(done.weight)} g of this line can come back.`);
      if (qty < 0 || qty > (line.quantity ?? 0) - done.quantity) throw badRequest('RETURN_TOO_MUCH', `Line ${n}: too many pieces.`);
    }
    // The whole line at once is exactly what it was charged; grams of it are pro rata.
    const lineCharged = charged.get(line.id) ?? D(line.amount ?? 0);
    const amount = lineNet.gt(0) ? (weight.eq(lineNet) ? money(lineCharged) : money(lineCharged.mul(weight).div(lineNet))) : D(0);
    const deduction = D(it.deduction_amount ?? 0);
    if (deduction.gt(amount)) throw badRequest('DEDUCTION_TOO_HIGH', `Line ${n}: the deduction is more than the amount.`);
    rows.push({ invoice_item_id: line.id, stock_id: line.stock_id, quantity: qty, net_weight_g: s(grams(weight)), amount: s(amount), deduction_amount: s(money(deduction)), remarks: it.remarks ?? null });
  }
  return rows;
}

/**
 * The agent's commission that goes back with this return. Per gram: the returned net grams x the invoice's rate. A fixed
 * amount per invoice: all of it, but only once every line of the invoice has come back. Never more than what is left.
 */
async function commissionBack(tx, r, items, { earlier = false } = {}) {
  const inv = await tx.jewellery_invoice.findUnique({ where: { id: r.invoice_id } });
  if (!inv.agent_id || D(inv.commission_amount ?? 0).lte(0)) return D(0);
  const prior = await tx.jewellery_sale_return.aggregate({ where: { invoice_id: inv.id, id: earlier ? { lt: r.id } : { not: r.id }, status: { in: ['approved', 'completed'] } }, _sum: { commission_reversed_amount: true } });
  const left = D(inv.commission_amount).minus(prior._sum.commission_reversed_amount ?? 0);
  if (left.lte(0)) return D(0);
  let back;
  if (inv.commission_type === 'per_invoice') {
    const lines = await tx.jewellery_invoice_item.findMany({ where: { invoice_id: inv.id }, select: { id: true, net_weight_g: true } });
    const before = await tx.jewellery_sale_return_item.findMany({ where: { sale_return_id: earlier ? { lt: r.id } : { not: r.id }, jewellery_sale_return: { invoice_id: inv.id, status: { in: ['approved', 'completed'] } } }, select: { invoice_item_id: true, net_weight_g: true } });
    const back_g = new Map();
    for (const it of [...before, ...items]) back_g.set(it.invoice_item_id, (back_g.get(it.invoice_item_id) ?? D(0)).plus(it.net_weight_g ?? 0));
    back = lines.every((l) => (back_g.get(l.id) ?? D(0)).gte(l.net_weight_g ?? 0)) ? left : D(0);
  } else {
    back = money(items.reduce((t, it) => t.plus(D(it.net_weight_g ?? 0).mul(inv.commission_value ?? 0)), D(0)));
  }
  return back.gt(left) ? left : back;
}

/**
 * Brings a return approved before B34 up to the rules (npm run recost): its lines come back at what they were charged (the
 * invoice's discount shared over the lines) and the agent's commission on them goes back, counted in the order the returns
 * were made. A refund already paid for more than the corrected amount is not changed (listed for review); the commission
 * is still given back. Without `apply` it only says what would change. Returns the plan, or null when nothing changes.
 */
export async function repairReturn(tx, actor, returnId, { apply = false } = {}) {
  const r = await tx.jewellery_sale_return.findUnique({ where: { id: returnId }, include: { jewellery_sale_return_item: { orderBy: { id: 'asc' } } } });
  if (!r || !['approved', 'completed'].includes(r.status)) return null;
  const inv = await tx.jewellery_invoice.findUnique({ where: { id: r.invoice_id } });
  const charged = await chargedAmounts(tx, inv);
  const lines = new Map((await tx.jewellery_invoice_item.findMany({ where: { invoice_id: inv.id }, select: { id: true, net_weight_g: true, amount: true } })).map((l) => [l.id, l]));
  const items = r.jewellery_sale_return_item.map((it) => {
    const line = lines.get(it.invoice_item_id);
    const lineNet = D(line.net_weight_g ?? 0);
    const w = D(it.net_weight_g ?? 0);
    const base = charged.get(line.id) ?? D(line.amount ?? 0);
    return { it, amount: lineNet.gt(0) ? (w.eq(lineNet) ? money(base) : money(base.mul(w).div(lineNet))) : D(0) };
  });
  const total = items.reduce((t, x) => t.plus(x.amount), D(0));
  const deduction = items.reduce((t, x) => t.plus(x.it.deduction_amount ?? 0), D(0));
  const refund = total.minus(deduction);
  const paid = D((await tx.jewellery_payment_allocation.aggregate({ where: { sale_return_id: r.id, jewellery_payment: { status: 'approved' } }, _sum: { amount: true } }))._sum.amount ?? 0);
  const amountsChange = items.some((x) => !D(x.it.amount ?? -1).eq(x.amount)) || !D(r.total_amount ?? -1).eq(total) || !D(r.refund_amount ?? -1).eq(refund);
  const review = amountsChange && (paid.gt(refund) || items.some((x) => D(x.it.deduction_amount ?? 0).gt(x.amount)));
  const back = await commissionBack(tx, r, r.jewellery_sale_return_item, { earlier: true });
  const commissionChange = !D(r.commission_reversed_amount ?? 0).eq(back);
  if (!(amountsChange && !review) && !commissionChange) return review ? { return_no: r.return_no, review: true, refund: { from: s(r.refund_amount), to: s(refund) }, paid: s(paid) } : null;
  const plan = {
    return_no: r.return_no,
    review,
    refund: amountsChange ? { from: s(r.refund_amount), to: s(refund) } : null,
    commission: commissionChange ? { from: s(r.commission_reversed_amount), to: s(back) } : null,
    paid: s(paid),
  };
  if (!apply) return plan;
  if (amountsChange && !review) {
    for (const x of items) await tx.jewellery_sale_return_item.update({ where: { id: x.it.id }, data: { amount: s(x.amount), updated_at: new Date(), updated_by: actor.id } });
    await tx.jewellery_sale_return.update({ where: { id: r.id }, data: { total_amount: s(total), refund_amount: s(refund), updated_at: new Date(), updated_by: actor.id } });
  }
  if (commissionChange) await tx.jewellery_sale_return.update({ where: { id: r.id }, data: { commission_reversed_amount: s(back), updated_at: new Date(), updated_by: actor.id } });
  await refreshReturnPaid(tx, r.id);
  await postSource(tx, actor, 'sale_return', r.id);
  await writeAudit(tx, { userId: actor.id, action: 'repair_return', tableName: TABLE, recordId: r.id, changes: { refund: plan.refund, commission: plan.commission, review } });
  return plan;
}

async function apply(tx, actor, id) {
  const r = await tx.jewellery_sale_return.findUnique({ where: { id }, include: { jewellery_sale_return_item: true } });
  if (r.status !== 'pending') throw badRequest('RETURN_STATUS', `This return is ${r.status}.`);
  const now = new Date();
  for (const it of r.jewellery_sale_return_item) {
    const stock = await tx.jewellery_stock.findUnique({ where: { id: it.stock_id } });
    let target = stock;
    if (stock.tag_no) {
      await tx.jewellery_stock.update({ where: { id: stock.id }, data: { status: 'in_stock', location_id: r.location_id, updated_at: now, updated_by: actor.id } });
    } else {
      // Back to the lot at its average cost per gram (or the office's lot if this one is gone).
      const net = D(stock.net_weight_g ?? 0);
      const cost = stock.cost_amount != null && net.gt(0) ? money(D(stock.cost_amount).div(net).mul(it.net_weight_g)) : null;
      target = await addToLot(tx, actor, {
        location_id: r.location_id, category_id: stock.category_id, metal: stock.metal, purity_name: stock.purity_name, purity_pct: stock.purity_pct,
        net: it.net_weight_g, quantity: it.quantity ?? 0, cost, currency: stock.cost_currency_code,
      });
    }
    await tx.jewellery_sale_return_item.update({ where: { id: it.id }, data: { stock_id: target.id, updated_at: now, updated_by: actor.id } });
    await tx.jewellery_stock_movement.create({
      data: {
        stock_id: target.id, movement_type: 'sale_return', to_location_id: r.location_id, sale_return_item_id: it.id, quantity: it.quantity, weight_g: it.net_weight_g,
        moved_at: now, status: 'completed', approved_by: actor.id, approved_at: now, remarks: r.return_no, created_by: actor.id, updated_by: actor.id,
      },
    });
  }
  const back = await commissionBack(tx, r, r.jewellery_sale_return_item);
  await tx.jewellery_sale_return.update({ where: { id }, data: { status: 'approved', commission_reversed_amount: s(back), approved_by: actor.id, approved_at: now, updated_at: now, updated_by: actor.id } });
  await postSource(tx, actor, 'sale_return', id);
}

export async function create(user, body) {
  const id = await prisma.$transaction(async (tx) => {
    if (!isSales(user)) throw forbidden('Sales staff take returns.');
    const inv = await tx.jewellery_invoice.findUnique({ where: { id: body.invoice_id } });
    if (!inv) throw badRequest('BAD_REFERENCE', 'Invoice not found.');
    assertOfficeAccess(user, MODULE, inv.location_id, 'Invoice');
    if (inv.status !== 'final' || inv.delivery_status !== 'delivered') throw badRequest('INVOICE_STATUS', 'Only a delivered invoice takes a return; edit or cancel it otherwise.');
    if (inv.settlement_type !== 'money') throw badRequest('RETURN_MONEY', 'Returns are for money sales.');
    const rows = await buildItems(tx, inv, body.items);
    const total = rows.reduce((t, r) => t.plus(r.amount), D(0));
    const deduction = rows.reduce((t, r) => t.plus(r.deduction_amount), D(0));
    const return_date = body.return_date ?? new Date();
    const r = await tx.jewellery_sale_return.create({
      data: {
        return_no: await nextDocNo(tx, { docType: 'JSR', locationId: inv.location_id, at: return_date }),
        invoice_id: inv.id, location_id: inv.location_id, party_id: inv.party_id, salesperson_id: user.id, return_date, currency_code: inv.currency_code,
        total_amount: s(money(total)), deduction_amount: s(money(deduction)), refund_amount: s(money(total.minus(deduction))), refund_type: body.refund_type ?? 'credit',
        status: 'pending', remarks: body.remarks ?? null, created_by: user.id, updated_by: user.id,
      },
    });
    for (const row of rows) await tx.jewellery_sale_return_item.create({ data: { ...row, sale_return_id: r.id, created_by: user.id, updated_by: user.id } });
    const request = await requestApproval(tx, user, {
      module: MODULE, tableName: TABLE, recordId: r.id, action: 'create',
      proposedChanges: { return_no: r.return_no, invoice_no: inv.invoice_no, refund_amount: r.refund_amount }, locationId: inv.location_id, area: AREAS.SALES,
    });
    if (!request) await apply(tx, user, r.id);
    await writeAudit(tx, { userId: user.id, action: 'create', tableName: TABLE, recordId: r.id, changes: { return_no: r.return_no, invoice_id: inv.id, refund_amount: r.refund_amount } });
    return r.id;
  });
  return get(user, id);
}

/** Why an approved return cannot be taken back (what it returned has been sold or moved again, or a refund was paid), or null. */
async function returnBlocker(db, r) {
  if (D((await db.jewellery_payment_allocation.aggregate({ where: { sale_return_id: r.id }, _sum: { amount: true } }))._sum.amount ?? 0).gt(0)) return `${r.return_no}: the refund has payments; reverse them first.`;
  for (const it of r.jewellery_sale_return_item) {
    const stock = await db.jewellery_stock.findUnique({ where: { id: it.stock_id } });
    if (!stock) return `${r.return_no}: its stock is gone.`;
    if (await db.jewellery_stock_movement.count({ where: { stock_id: stock.id, status: 'pending' } })) return `${r.return_no}: its stock has a movement waiting.`;
    if (stock.tag_no) {
      if (stock.status !== 'in_stock') return `${r.return_no}: tag ${stock.tag_no} is ${stock.status}, no longer where the return put it.`;
      const later = await db.jewellery_stock_movement.count({ where: { stock_id: stock.id, status: 'completed', movement_type: { not: 'sale_return' }, id: { gt: (await db.jewellery_stock_movement.findFirst({ where: { sale_return_item_id: it.id }, orderBy: { id: 'desc' } }))?.id ?? 0 } } });
      if (later) return `${r.return_no}: tag ${stock.tag_no} has moved since the return.`;
    } else if (D(stock.net_weight_g ?? 0).minus(stock.reserved_weight_g ?? 0).lt(it.net_weight_g) || stock.quantity < (it.quantity ?? 0)) {
      return `${r.return_no}: the lot no longer has what came back.`;
    }
  }
  return null;
}

registerApprovalHandler(TABLE, {
  approve: (tx, request, actor) => apply(tx, actor, request.record_id),
  reject: (tx, request, actor) => tx.jewellery_sale_return.update({ where: { id: request.record_id }, data: { status: 'rejected', updated_at: new Date(), updated_by: actor.id } }),
  cancel: (tx, request, actor) => tx.jewellery_sale_return.update({ where: { id: request.record_id }, data: { status: 'cancelled', updated_at: new Date(), updated_by: actor.id } }),
  // taking a decision back: an approved return (not yet refunded) puts the pieces and grams back where they were sold from and waits
  canReopen: async (db, request) => {
    const r = await db.jewellery_sale_return.findUnique({ where: { id: request.record_id }, include: { jewellery_sale_return_item: true } });
    if (!r) return false;
    if (request.status !== 'approved') return r.status === 'rejected';
    return r.status === 'approved' && !(await returnBlocker(db, r));
  },
  reopenApproved: async (tx, request, actor) => {
    const r = await tx.jewellery_sale_return.findUnique({ where: { id: request.record_id }, include: { jewellery_sale_return_item: true } });
    const why = await returnBlocker(tx, r);
    if (why) throw conflict('STOCK_USED', why);
    const now = new Date();
    for (const it of r.jewellery_sale_return_item) {
      const stock = await tx.jewellery_stock.findUnique({ where: { id: it.stock_id } });
      if (stock.tag_no) {
        await tx.jewellery_stock.update({ where: { id: stock.id }, data: { status: 'sold', updated_at: now, updated_by: actor.id } });
      } else {
        const net = D(stock.net_weight_g ?? 0);
        const share = net.gt(0) ? D(it.net_weight_g).div(net) : D(0);
        await tx.jewellery_stock.update({
          where: { id: stock.id },
          data: {
            net_weight_g: s(grams(net.minus(it.net_weight_g))),
            gross_weight_g: s(grams(D(stock.gross_weight_g ?? net).mul(D(1).minus(share)))),
            quantity: Math.max(0, stock.quantity - (it.quantity ?? 0)),
            cost_amount: stock.cost_amount == null ? null : s(money(D(stock.cost_amount).mul(D(1).minus(share)))),
            updated_at: now,
            updated_by: actor.id,
          },
        });
      }
    }
    await tx.jewellery_stock_movement.updateMany({ where: { sale_return_item_id: { in: r.jewellery_sale_return_item.map((i) => i.id) }, movement_type: 'sale_return' }, data: { status: 'rejected', remarks: `${r.return_no} taken back` } });
    await tx.jewellery_sale_return.update({ where: { id: r.id }, data: { status: 'pending', approved_by: null, approved_at: null, commission_reversed_amount: '0', updated_at: now, updated_by: actor.id } });
    await postSource(tx, actor, 'sale_return', r.id);
  },
  // a rejected return waits again (a return that was already approved is not touched)
  reopen: (tx, request, actor) => tx.jewellery_sale_return.updateMany({ where: { id: request.record_id, status: 'rejected' }, data: { status: 'pending', updated_at: new Date(), updated_by: actor.id } }),
});

/** Only while pending (an approved return is undone by a new sale). */
export async function cancel(user, id, { reason }) {
  await prisma.$transaction(async (tx) => {
    const r = await tx.jewellery_sale_return.findUnique({ where: { id } });
    if (!r) throw notFound('Return not found.');
    assertOfficeAccess(user, MODULE, r.location_id, 'Return');
    if (r.status !== 'pending') throw badRequest('RETURN_STATUS', `This return is ${r.status}.`);
    const now = new Date();
    await tx.approval_request.updateMany({ where: { table_name: TABLE, record_id: id, status: { in: ['pending', 'returned'] } }, data: { status: 'cancelled', decided_by: user.id, decided_at: now, decision_note: reason } });
    await tx.jewellery_sale_return.update({ where: { id }, data: { status: 'cancelled', remarks: reason, updated_at: now, updated_by: user.id } });
    await writeAudit(tx, { userId: user.id, action: 'cancel', tableName: TABLE, recordId: id, changes: { reason } });
  });
  return get(user, id);
}

export async function get(user, id) {
  const r = await prisma.jewellery_sale_return.findUnique({ where: { id }, include: { jewellery_sale_return_item: { orderBy: { id: 'asc' } } } });
  const where = scopeWhere(user);
  if (!r || ('location_id' in where && where.location_id !== r.location_id) || (where.salesperson_id && where.salesperson_id !== r.salesperson_id)) throw notFound('Return not found.');
  const { jewellery_sale_return_item: items, ...rest } = r;
  const approval = await prisma.approval_request.findFirst({ where: { table_name: TABLE, record_id: id, status: { in: ['pending', 'returned'] } }, select: { id: true, status: true } });
  return { ...rest, items, approval_request: approval };
}

export async function list(user, { search, status, invoice_id, party_id, from, to, page, page_size }) {
  const where = {
    ...scopeWhere(user),
    ...(status && { status }),
    ...(invoice_id && { invoice_id }),
    ...(party_id && { party_id }),
    ...((from || to) && { return_date: { ...(from && { gte: from }), ...(to && { lte: to }) } }),
    ...(search && { return_no: { contains: search, mode: 'insensitive' } }),
  };
  const [total, data] = await prisma.$transaction([
    prisma.jewellery_sale_return.count({ where }),
    prisma.jewellery_sale_return.findMany({ where, orderBy: [{ return_date: 'desc' }, { id: 'desc' }], skip: (page - 1) * page_size, take: page_size }),
  ]);
  return { total, page, page_size, data };
}

// ---------------------------------------------------------------------------------------------
// Routes

const id = z.coerce.number().int().positive();
const createBody = z.object({
  invoice_id: id,
  return_date: z.coerce.date().optional(),
  refund_type: z.enum(['refund', 'credit']).optional(), // default credit
  remarks: optionalText(1000),
  items: z.array(z.object({
    invoice_item_id: id,
    weight_g: decimal({ places: 3 }).refine((v) => Number(v) > 0, 'More than 0.').optional(), // lot lines; empty → what is left
    quantity: z.coerce.number().int().min(0).optional(),
    deduction_amount: decimal({ places: 2 }).refine((v) => Number(v) >= 0, '0 or more.').nullish(),
    remarks: optionalText(500),
  })).min(1, 'Add at least one line.').max(300),
});
const listQuery = z.object({
  search: z.string().trim().max(100).optional(),
  status: z.enum(['pending', 'approved', 'rejected', 'completed', 'cancelled']).optional(),
  invoice_id: id.optional(),
  party_id: id.optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  ...paging,
});

const router = Router();
router.use(signedIn);
const view = requirePermission(PERMISSIONS.JEWELLERY_SALE_VIEW, MODULE);
const manage = requirePermission(PERMISSIONS.JEWELLERY_SALE_MANAGE, MODULE);

router.get('/', view, validate({ query: listQuery }), async (req, res) => res.json(await list(req.user, req.valid.query)));
router.get('/:id', view, validate({ params: idParams }), async (req, res) => res.json({ data: await get(req.user, req.valid.params.id) }));
router.post('/', manage, validate({ body: createBody }), async (req, res) => res.status(201).json({ data: await create(req.user, req.valid.body) }));
router.post('/:id/cancel', manage, validate({ params: idParams, body: z.object({ reason: z.string().trim().min(1).max(1000) }) }), async (req, res) =>
  res.json({ data: await cancel(req.user, req.valid.params.id, req.valid.body) }),
);

export default router;
