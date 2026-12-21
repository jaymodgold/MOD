// Jewellery instalments (A13.3). A plan splits what a final, saved-customer invoice still owes
// into parts: equal parts (count, first due date, every week or month; the last part takes the
// rounding) or typed rows that add up to it. Made, replaced and removed by the Sales Manager,
// Accounts, Finance and Admin. Payments stay on the invoice; they are spread over the parts
// oldest due first (due / partly_paid / paid / overdue). A plan does not change delivery.
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../../config/prisma.js';
import { signedIn } from '../../../middlewares/auth.js';
import { requirePermission } from '../../../middlewares/permission.js';
import { validate } from '../../../middlewares/validate.js';
import { PERMISSIONS, ROLES, rolesIn } from '../../../permissions/permissions.js';
import { assertOfficeAccess, officeWhere } from '../../../permissions/scope.js';
import { writeAudit } from '../../../utils/audit.js';
import { badRequest, notFound } from '../../../utils/errors.js';
import { decimal, idParams, paging } from '../../../utils/validation.js';
import { D } from '../../../utils/weights.js';
import { returnedOn, spreadInstallments } from './paid.js';

const MODULE = 'jewellery';
const TABLE = 'jewellery_installment';
const s = (v) => (v == null ? null : v.toString());

function addPeriod(date, every, n) {
  const d = new Date(date);
  if (every === 'week') d.setUTCDate(d.getUTCDate() + 7 * n);
  else d.setUTCMonth(d.getUTCMonth() + n);
  return d;
}

/** Equal parts in whole currency units; the last part takes the rest. */
function equalParts(total, count) {
  const part = total.div(count).toDecimalPlaces(0, 1); // round down
  return Array.from({ length: count }, (_, i) => (i === count - 1 ? total.minus(part.mul(count - 1)) : part));
}

async function loadInvoice(tx, user, id) {
  const inv = await tx.jewellery_invoice.findUnique({ where: { id } });
  if (!inv) throw notFound('Invoice not found.');
  assertOfficeAccess(user, MODULE, inv.location_id, 'Invoice');
  return inv;
}

export async function plan(user, invoiceId, body) {
  await prisma.$transaction(async (tx) => {
    const inv = await loadInvoice(tx, user, invoiceId);
    if (inv.status !== 'final') throw badRequest('INVOICE_STATUS', 'Only a final invoice gets a plan.');
    if (!inv.party_id) throw badRequest('CUSTOMER_REQUIRED', 'A plan is for a saved customer.');
    const owed = D(inv.total_amount ?? 0).minus(inv.old_gold_amount ?? 0).minus(await returnedOn(tx, inv.id)).minus(inv.paid_amount ?? 0);
    if (owed.lte(0)) throw badRequest('NOTHING_OWED', 'This invoice is paid.');
    let rows;
    if (body.parts?.length) {
      rows = body.parts.map((p) => ({ due_date: p.due_date, amount: D(p.amount) })).sort((a, b) => a.due_date - b.due_date);
      const sum = rows.reduce((t, r) => t.plus(r.amount), D(0));
      if (!sum.eq(owed)) throw badRequest('PLAN_TOTAL', `The parts add up to ${sum}; ${owed} is owed.`);
    } else {
      if (!body.count || !body.first_due_date) throw badRequest('PLAN_REQUIRED', 'Give the number of parts and the first due date, or the parts.');
      rows = equalParts(owed, body.count).map((amount, i) => ({ due_date: addPeriod(body.first_due_date, body.every ?? 'month', i), amount }));
    }
    await tx.jewellery_installment.deleteMany({ where: { invoice_id: invoiceId } });
    for (const [i, r] of rows.entries()) {
      await tx.jewellery_installment.create({ data: { invoice_id: invoiceId, installment_no: i + 1, due_date: r.due_date, amount: s(r.amount), status: 'due', created_by: user.id, updated_by: user.id } });
    }
    await spreadInstallments(tx, invoiceId);
    await writeAudit(tx, { userId: user.id, action: 'plan', tableName: TABLE, recordId: invoiceId, changes: { parts: rows.length, owed: s(owed) } });
  });
  return get(user, invoiceId);
}

export async function remove(user, invoiceId) {
  await prisma.$transaction(async (tx) => {
    await loadInvoice(tx, user, invoiceId);
    await tx.jewellery_installment.deleteMany({ where: { invoice_id: invoiceId } });
    await writeAudit(tx, { userId: user.id, action: 'remove_plan', tableName: TABLE, recordId: invoiceId, changes: {} });
  });
  return get(user, invoiceId);
}

export async function get(user, invoiceId) {
  await prisma.$transaction(async (tx) => {
    await loadInvoice(tx, user, invoiceId);
    await spreadInstallments(tx, invoiceId); // overdue follows the clock
  });
  return prisma.jewellery_installment.findMany({ where: { invoice_id: invoiceId }, orderBy: { installment_no: 'asc' } });
}

/** Instalments in scope (Sales: their own sales); `overdue` = past due and not fully paid. */
export async function list(user, { status, party_id, due_before, page, page_size }) {
  const codes = rolesIn(user, MODULE);
  const onlySales = codes.includes(ROLES.SALES) && !codes.some((c) => c !== ROLES.SALES);
  const now = new Date();
  const where = {
    jewellery_invoice: { ...officeWhere(user, MODULE), status: 'final', ...(onlySales && { salesperson_id: user.id }), ...(party_id && { party_id }) },
    ...(status === 'overdue' ? { status: { not: 'paid' }, due_date: { lt: now } } : status ? { status } : {}),
    ...(due_before && { due_date: { lte: due_before } }),
  };
  const [total, data] = await prisma.$transaction([
    prisma.jewellery_installment.count({ where }),
    prisma.jewellery_installment.findMany({
      where,
      include: { jewellery_invoice: { select: { id: true, invoice_no: true, party_id: true, location_id: true, party: { select: { id: true, name: true } } } } },
      orderBy: [{ due_date: 'asc' }, { id: 'asc' }],
      skip: (page - 1) * page_size,
      take: page_size,
    }),
  ]);
  const shown = data.map((r) => ({ ...r, status: r.status !== 'paid' && r.due_date < now ? 'overdue' : r.status }));
  return { total, page, page_size, data: shown };
}

// ---------------------------------------------------------------------------------------------
// Routes

const planBody = z.object({
  count: z.coerce.number().int().min(1).max(60).optional(),
  first_due_date: z.coerce.date().optional(),
  every: z.enum(['week', 'month']).optional(), // default month
  parts: z.array(z.object({ due_date: z.coerce.date(), amount: decimal({ places: 2 }).refine((v) => Number(v) > 0, 'More than 0.') })).max(60).optional(),
});
const listQuery = z.object({
  status: z.enum(['due', 'partly_paid', 'paid', 'overdue']).optional(),
  party_id: z.coerce.number().int().positive().optional(),
  due_before: z.coerce.date().optional(),
  ...paging,
});

const router = Router();
router.use(signedIn);
const view = requirePermission(PERMISSIONS.JEWELLERY_SALE_VIEW, MODULE);
const manage = requirePermission(PERMISSIONS.JEWELLERY_INSTALLMENT_MANAGE, MODULE);

router.get('/', view, validate({ query: listQuery }), async (req, res) => res.json(await list(req.user, req.valid.query)));
router.get('/invoice/:id', view, validate({ params: idParams }), async (req, res) => res.json({ data: await get(req.user, req.valid.params.id) }));
router.post('/invoice/:id', manage, validate({ params: idParams, body: planBody }), async (req, res) => res.json({ data: await plan(req.user, req.valid.params.id, req.valid.body) }));
router.delete('/invoice/:id', manage, validate({ params: idParams }), async (req, res) => res.json({ data: await remove(req.user, req.valid.params.id) }));

export default router;
