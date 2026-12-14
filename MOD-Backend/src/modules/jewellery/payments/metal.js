// Jewellery metal payments (A13.2), like bullion: fine grams settle metal / unfixed documents of
// the same party and metal; left-over grams are a metal advance.
// - Out (to a supplier → their metal / unfixed purchases): chosen company stock of the office
//   (a tagged piece whole, or grams of a lot, old gold lots included); fine = grams x its purity.
//   Waits for Finance like money out; the stock is held by a pending `payment_out` movement and
//   leaves on approval (a piece `used_as_payment`, lot grams with their share of cost).
// - In (from a customer → their metal / unfixed wholesale invoices): weight and purity typed;
//   counts at once like money in; the metal goes to the office's OLD GOLD lot (no cost) with a
//   `payment_in` movement.
// - Settled grams reduce the document's open grams; an unfixed one is fully fixed when fixings +
//   settled grams cover it. Ledger: fine grams (in = credit, out = debit). An approved metal
//   payment is not cancelled; make one the other way.
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../../config/prisma.js';
import { signedIn } from '../../../middlewares/auth.js';
import { requirePermission } from '../../../middlewares/permission.js';
import { validate } from '../../../middlewares/validate.js';
import { PERMISSIONS } from '../../../permissions/permissions.js';
import { officeForNew } from '../../../permissions/scope.js';
import { writeAudit } from '../../../utils/audit.js';
import { nextDocNo } from '../../../utils/docNumbers.js';
import { badRequest, conflict, forbidden } from '../../../utils/errors.js';
import { decimal, optionalText } from '../../../utils/validation.js';
import { D } from '../../../utils/weights.js';
import { recomputeInvoice, recomputePurchase } from '../fixings/allocation.js';
import { oldGoldCategory } from '../oldgold/oldgold.js';
import { addToLot, notCounting } from '../stock/stock.service.js';
import { refreshInvoicePaid, refreshPurchasePaid } from './paid.js';
import { get, onApprove, onDrop, payee, payer, submit } from './payments.js';

const MODULE = 'jewellery';
const s = (v) => (v == null ? null : v.toString());
const money = (v) => D(v).toDecimalPlaces(2);
const grams = (v) => D(v).toDecimalPlaces(3);
const holding = { jewellery_payment: { status: { in: ['approved', 'pending'] } } };

async function gramsTo(tx, where) {
  const r = await tx.jewellery_payment_allocation.aggregate({ where: { ...where, ...holding }, _sum: { weight_g: true } });
  return D(r._sum.weight_g ?? 0);
}

/** Open fine grams of a metal / unfixed purchase (out) or wholesale invoice (in). */
async function gramRoom(tx, p, a) {
  const doc = p.direction === 'out'
    ? a.purchase_id && (await tx.jewellery_purchase.findUnique({ where: { id: a.purchase_id } }))
    : a.invoice_id && (await tx.jewellery_invoice.findUnique({ where: { id: a.invoice_id } }));
  const what = p.direction === 'out' ? 'purchase' : 'invoice';
  if (!doc) throw badRequest('WRONG_DIRECTION', p.direction === 'out' ? 'Metal out settles purchases.' : 'Metal in settles invoices.');
  if (doc.status !== (p.direction === 'out' ? 'approved' : 'final')) throw badRequest('BAD_REFERENCE', `The ${what} is ${doc.status}.`);
  if (doc.settlement_type === 'money') throw badRequest('MONEY_DOCUMENT', `A money ${what} is paid in money.`);
  if (doc.party_id !== p.party_id) throw badRequest('OTHER_CUSTOMER', `This ${what} is for another party.`);
  if (doc.metal !== p.metal) throw badRequest('OTHER_METAL', `The ${what} is in ${doc.metal}.`);
  const key = p.direction === 'out' ? { purchase_id: doc.id } : { invoice_id: doc.id };
  return D(doc.total_fine_weight_g ?? 0).minus(doc.fixed_weight_g ?? 0).minus(await gramsTo(tx, key));
}

async function gramsLeft(tx, p) {
  const r = await tx.jewellery_payment_allocation.aggregate({ where: { payment_id: p.id }, _sum: { weight_g: true } });
  return D(p.metal_fine_weight_g).minus(r._sum.weight_g ?? 0);
}

async function addGrams(tx, user, p, a) {
  const w = grams(a.weight_g);
  if (w.gt(await gramsLeft(tx, p))) throw badRequest('PAYMENT_SHORT', 'The payment has not that many grams left.');
  const open = await gramRoom(tx, p, a);
  if (w.gt(open)) throw badRequest('ABOVE_OWED', `Only ${open.lt(0) ? 0 : open} g are open.`);
  await tx.jewellery_payment_allocation.create({
    data: { payment_id: p.id, purchase_id: a.purchase_id ?? null, invoice_id: a.invoice_id ?? null, weight_g: s(w), allocated_at: new Date(), created_by: user.id, updated_by: user.id },
  });
}

async function autoGrams(tx, user, p) {
  let left = await gramsLeft(tx, p);
  const where = { party_id: p.party_id, metal: p.metal, settlement_type: { in: ['metal', 'unfixed'] } };
  const docs = p.direction === 'out'
    ? (await tx.jewellery_purchase.findMany({ where: { ...where, status: 'approved' }, orderBy: [{ purchase_date: 'asc' }, { id: 'asc' }] })).map((d) => ({ purchase_id: d.id }))
    : (await tx.jewellery_invoice.findMany({ where: { ...where, status: 'final' }, orderBy: [{ invoice_date: 'asc' }, { id: 'asc' }] })).map((d) => ({ invoice_id: d.id }));
  for (const d of docs) {
    if (left.lte(0)) break;
    const open = await gramRoom(tx, p, d);
    if (open.lte(0)) continue;
    const w = open.lt(left) ? open : left;
    await addGrams(tx, user, p, { ...d, weight_g: s(w) });
    left = left.minus(w);
  }
}

/** Out: the chosen stock, its grams and fine weight. */
async function stockOut(tx, location_id, metal, { stock_id, weight_g }) {
  if (!stock_id) throw badRequest('STOCK_REQUIRED', 'Choose the stock that pays.');
  const st = await tx.jewellery_stock.findUnique({ where: { id: stock_id } });
  if (!st || st.location_id !== location_id || st.status !== 'in_stock') throw badRequest('BAD_REFERENCE', 'Stock not found in this office or not in stock.');
  if (st.metal !== metal) throw badRequest('OTHER_METAL', `This stock is ${st.metal}.`);
  if (st.purity_pct == null) throw badRequest('PURITY_REQUIRED', 'This stock has no purity.');
  await notCounting(tx, st);
  if (await tx.jewellery_stock_movement.count({ where: { stock_id: st.id, status: 'pending' } })) throw conflict('STOCK_BUSY', 'This stock has a movement waiting.');
  let w;
  if (st.tag_no) {
    if (weight_g != null) throw badRequest('PIECE_WHOLE', `Tag ${st.tag_no} pays whole.`);
    w = D(st.net_weight_g);
  } else {
    if (weight_g == null) throw badRequest('WEIGHT_REQUIRED', 'Enter the grams taken from the lot.');
    w = D(weight_g);
    const free = D(st.net_weight_g ?? 0).minus(st.reserved_weight_g ?? 0);
    if (w.gt(free)) throw badRequest('LOT_SHORT', `The lot has only ${free} g free.`);
  }
  return { st, w, pct: D(st.purity_pct) };
}

export async function create(user, body) {
  const { allocations, location_id: requested, ...h } = body;
  const id = await prisma.$transaction(async (tx) => {
    const location_id = officeForNew(user, MODULE, requested);
    if (h.direction === 'out' && !payer(user)) throw forbidden('Accounts, Finance and Admin pay out.');
    if (!h.party_id) throw badRequest('PAYEE', 'A metal payment is with a saved party.');
    await payee(tx, h.direction, h, allocations);
    const office = await tx.location.findUnique({ where: { id: location_id }, select: { currency_code: true } });
    let weight;
    let pct;
    let held = null;
    if (h.direction === 'out') {
      if (h.purity_pct != null) throw badRequest('PURITY_FROM_STOCK', 'The purity comes from the stock.');
      held = await stockOut(tx, location_id, h.metal, h);
      weight = held.w;
      pct = held.pct;
    } else {
      if (h.stock_id) throw badRequest('NO_STOCK', 'Metal in is weighed, not picked from stock.');
      if (h.weight_g == null || h.purity_pct == null) throw badRequest('WEIGHT_REQUIRED', 'Enter the weight and purity received.');
      weight = D(h.weight_g);
      pct = D(h.purity_pct);
    }
    const paid_at = h.paid_at ?? new Date();
    const p = await tx.jewellery_payment.create({
      data: {
        payment_no: await nextDocNo(tx, { docType: h.direction === 'in' ? 'JRV' : 'JPV', locationId: location_id, at: paid_at }),
        direction: h.direction, method: 'metal', party_id: h.party_id, location_id, currency_code: office.currency_code, metal: h.metal,
        metal_weight_g: s(grams(weight)), purity_pct: s(pct), metal_fine_weight_g: s(grams(weight.mul(pct).div(100))),
        paid_at, status: 'pending', remarks: h.remarks ?? null, created_by: user.id, updated_by: user.id,
      },
    });
    if (held) {
      // Holds the stock until the payment is approved or dropped.
      await tx.jewellery_stock_movement.create({
        data: {
          stock_id: held.st.id, movement_type: 'payment_out', from_location_id: location_id, payment_id: p.id, quantity: held.st.tag_no ? 1 : 0, weight_g: s(grams(weight)),
          moved_at: paid_at, status: 'pending', remarks: p.payment_no, created_by: user.id, updated_by: user.id,
        },
      });
    }
    if (allocations?.length) for (const a of allocations) await addGrams(tx, user, p, a);
    else await autoGrams(tx, user, p);
    await writeAudit(tx, { userId: user.id, action: 'create', tableName: 'jewellery_payment', recordId: p.id, changes: { payment_no: p.payment_no, direction: h.direction, fine_g: p.metal_fine_weight_g } });
    await submit(tx, user, p);
    return p.id;
  });
  return get(user, id);
}

onApprove(async (tx, actor, p) => {
  if (p.method !== 'metal') return;
  const now = new Date();
  if (p.direction === 'out') {
    const mv = await tx.jewellery_stock_movement.findFirst({ where: { payment_id: p.id, status: 'pending' } });
    const st = await tx.jewellery_stock.findUnique({ where: { id: mv.stock_id } });
    if (st.tag_no) {
      await tx.jewellery_stock.update({ where: { id: st.id }, data: { status: 'used_as_payment', updated_at: now, updated_by: actor.id } });
    } else {
      const net = D(st.net_weight_g ?? 0);
      const share = net.gt(0) ? D(mv.weight_g).div(net) : D(0);
      await tx.jewellery_stock.update({
        where: { id: st.id },
        data: {
          net_weight_g: s(grams(net.minus(mv.weight_g))),
          gross_weight_g: s(grams(D(st.gross_weight_g ?? net).mul(D(1).minus(share)))),
          cost_amount: st.cost_amount == null ? null : s(money(D(st.cost_amount).mul(D(1).minus(share)))),
          updated_at: now, updated_by: actor.id,
        },
      });
    }
    await tx.jewellery_stock_movement.update({ where: { id: mv.id }, data: { status: 'completed', approved_by: actor.id, approved_at: now, updated_at: now, updated_by: actor.id } });
  } else {
    const cat = await oldGoldCategory(tx, actor);
    const lot = await addToLot(tx, actor, { location_id: p.location_id, category_id: cat.id, metal: p.metal, purity_name: `${s(p.purity_pct)}%`, purity_pct: p.purity_pct, net: p.metal_weight_g, quantity: 0, cost: null, currency: p.currency_code });
    await tx.jewellery_stock_movement.create({
      data: {
        stock_id: lot.id, movement_type: 'payment_in', to_location_id: p.location_id, payment_id: p.id, quantity: 0, weight_g: p.metal_weight_g,
        moved_at: now, status: 'completed', approved_by: actor.id, approved_at: now, remarks: p.payment_no, created_by: actor.id, updated_by: actor.id,
      },
    });
  }
  // Settled grams first, then the fixing status of unfixed documents.
  for (const a of p.jewellery_payment_allocation) {
    if (a.purchase_id) {
      await refreshPurchasePaid(tx, a.purchase_id);
      const pu = await tx.jewellery_purchase.findUnique({ where: { id: a.purchase_id } });
      if (pu.settlement_type === 'unfixed') await recomputePurchase(tx, actor, pu.id);
    } else if (a.invoice_id) {
      await refreshInvoicePaid(tx, a.invoice_id);
      const inv = await tx.jewellery_invoice.findUnique({ where: { id: a.invoice_id } });
      if (inv.settlement_type === 'unfixed') await recomputeInvoice(tx, actor, inv.id);
    }
  }
});

onDrop(async (tx, actor, p) => {
  if (p.method !== 'metal') return;
  await tx.jewellery_stock_movement.updateMany({ where: { payment_id: p.id, status: 'pending' }, data: { status: 'rejected', updated_at: new Date(), updated_by: actor.id } });
});

// ---------------------------------------------------------------------------------------------
// Routes (mounted at /jewellery/payments/metal)

const id = z.coerce.number().int().positive();
const g = decimal({ places: 3 }).refine((v) => Number(v) > 0, 'More than 0.');
const body = z.object({
  location_id: id.optional(),
  direction: z.enum(['in', 'out']),
  party_id: id,
  metal: z.enum(['gold', 'silver']),
  stock_id: id.optional(), // out
  weight_g: g.optional(), // out: grams of a lot; in: grams received
  purity_pct: decimal({ places: 3 }).refine((v) => Number(v) > 0 && Number(v) <= 100, '0-100.').optional(), // in
  paid_at: z.coerce.date().optional(),
  remarks: optionalText(1000),
  allocations: z
    .array(z.object({ purchase_id: id.optional(), invoice_id: id.optional(), weight_g: g }).refine((a) => Boolean(a.purchase_id) !== Boolean(a.invoice_id), 'Choose one purchase or invoice.'))
    .max(100)
    .optional(), // empty → oldest open first
});

const router = Router();
router.use(signedIn);
router.post('/', requirePermission(PERMISSIONS.JEWELLERY_PAYMENT_MANAGE, MODULE), validate({ body }), async (req, res) => res.status(201).json({ data: await create(req.user, req.valid.body) }));

export default router;
