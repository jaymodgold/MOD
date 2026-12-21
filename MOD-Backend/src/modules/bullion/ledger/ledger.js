// Bullion party/agent ledger (A7): statement, balances and opening balances.
// Posting from documents lives in posting.js. Sides: debit = they owe the company.
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../../config/prisma.js';
import { signedIn } from '../../../middlewares/auth.js';
import { requirePermission } from '../../../middlewares/permission.js';
import { validate } from '../../../middlewares/validate.js';
import { AREAS, isAdmin, PERMISSIONS, ROLES, rolesIn } from '../../../permissions/permissions.js';
import { officeForNew } from '../../../permissions/scope.js';
import { writeAudit } from '../../../utils/audit.js';
import { badRequest, forbidden, notFound } from '../../../utils/errors.js';
import { decimal, idParams, optionalText, paging } from '../../../utils/validation.js';
import { D } from '../../../utils/weights.js';
import { registerApprovalHandler, requestApproval } from '../../shared/approvals/approvals.service.js';
import { assertCurrency } from '../../shared/currencies/currencies.service.js';

const MODULE = 'bullion';
const TABLE = 'bullion_party_ledger';
const s = (v) => (v == null ? null : v.toString());
const id = z.coerce.number().int().positive();
const whose = (b) => (b.party_id ? { party_id: b.party_id } : { agent_id: b.agent_id });
const oneOf = (b, ctx) => {
  if (Boolean(b.party_id) === Boolean(b.agent_id)) ctx.addIssue({ code: 'custom', path: ['party_id'], message: 'Choose a supplier/customer or an agent.' });
};

// ---------------------------------------------------------------------------------------------
// Validation

const amount = decimal({ places: 2 }).refine((v) => Number(v) > 0, 'More than 0.').nullish();
const grams = decimal({ places: 3 }).refine((v) => Number(v) > 0, 'More than 0.').nullish();

const openingBody = z
  .object({
    party_id: id.nullish(),
    agent_id: id.nullish(),
    location_id: id.optional(),
    entry_date: z.coerce.date(),
    currency_code: z.string().trim().toUpperCase().length(3).optional(),
    money_debit: amount, // they owe the company
    money_credit: amount, // the company owes them
    metal: z.enum(['gold', 'silver']).nullish(),
    metal_debit_g: grams,
    metal_credit_g: grams,
    remarks: optionalText(500),
  })
  .superRefine((b, ctx) => {
    oneOf(b, ctx);
    const hasMoney = b.money_debit || b.money_credit;
    const hasMetal = b.metal_debit_g || b.metal_credit_g;
    if (!hasMoney && !hasMetal) ctx.addIssue({ code: 'custom', path: ['money_debit'], message: 'Enter a money or metal balance.' });
    if (b.money_debit && b.money_credit) ctx.addIssue({ code: 'custom', path: ['money_credit'], message: 'Use debit or credit, not both.' });
    if (b.metal_debit_g && b.metal_credit_g) ctx.addIssue({ code: 'custom', path: ['metal_credit_g'], message: 'Use debit or credit, not both.' });
    if (hasMetal && !b.metal) ctx.addIssue({ code: 'custom', path: ['metal'], message: 'Choose the metal.' });
    if (b.agent_id && hasMetal) ctx.addIssue({ code: 'custom', path: ['metal'], message: 'Agents have no metal balance.' });
  });

const statementQuery = z
  .object({
    party_id: id.optional(),
    agent_id: id.optional(),
    currency_code: z.string().trim().toUpperCase().length(3).optional(),
    metal: z.enum(['gold', 'silver']).optional(),
    from: z.coerce.date().optional(),
    to: z.coerce.date().optional(),
  })
  .superRefine(oneOf);

const balancesQuery = z.object({
  kind: z.enum(['party', 'agent']).default('party'),
  search: z.string().trim().max(100).optional(),
  // Only these parties/agents (the list screen asks for the rows it shows), e.g. ids=3,8,12.
  ids: z.string().regex(/^\d+(,\d+)*$/).transform((v) => v.split(',').map(Number)).optional(),
  ...paging,
});

// ---------------------------------------------------------------------------------------------
// Opening balances

async function insertOpening(tx, userId, b, requestId = null) {
  const row = await tx.bullion_party_ledger.create({
    data: {
      ...whose(b),
      location_id: b.location_id,
      entry_date: new Date(b.entry_date),
      source_type: 'opening',
      currency_code: b.money_debit || b.money_credit ? b.currency_code : null,
      money_debit: b.money_debit ?? null,
      money_credit: b.money_credit ?? null,
      metal: b.metal_debit_g || b.metal_credit_g ? b.metal : null,
      metal_debit_g: b.metal_debit_g ?? null,
      metal_credit_g: b.metal_credit_g ?? null,
      remarks: b.remarks ?? 'Opening balance',
      created_by: userId,
      updated_by: userId,
    },
  });
  await tx.bullion_party_ledger.update({ where: { id: row.id }, data: { source_id: row.id } });
  // the approval it came from is kept in the audit row, so that approval can be taken back later
  await writeAudit(tx, { userId, action: 'opening', tableName: TABLE, recordId: row.id, changes: requestId ? { ...b, approval_request_id: requestId } : b });
  return row;
}

/** The opening balance an approved request created (null for one approved before the link was kept). */
async function openingOf(db, requestId) {
  const log = await db.audit_log.findFirst({ where: { table_name: TABLE, action: 'opening', changes: { path: ['approval_request_id'], equals: requestId } }, orderBy: { id: 'desc' } });
  const row = log?.record_id ? await db.bullion_party_ledger.findUnique({ where: { id: log.record_id } }) : null;
  return row?.source_type === 'opening' ? row : null;
}

/** Accounts' opening balances wait for Finance; Finance and Admin's count at once. */
async function createOpening(user, body) {
  return prisma.$transaction(async (tx) => {
    const location_id = officeForNew(user, MODULE, body.location_id);
    const office = await tx.location.findUnique({ where: { id: location_id }, select: { currency_code: true } });
    const b = { ...body, location_id, currency_code: body.currency_code ?? office.currency_code };
    await assertCurrency(tx, b.currency_code);
    if (b.party_id && !(await tx.party.findUnique({ where: { id: b.party_id } }))) throw badRequest('BAD_REFERENCE', 'Supplier/customer not found.');
    if (b.agent_id && !(await tx.agent.findUnique({ where: { id: b.agent_id } }))) throw badRequest('BAD_REFERENCE', 'Agent not found.');
    const proposed = JSON.parse(JSON.stringify(b));
    const request = await requestApproval(tx, user, { module: MODULE, tableName: TABLE, action: 'create', proposedChanges: proposed, locationId: location_id, area: AREAS.MONEY });
    if (request) return { pending: true, approval_request: { id: request.id, status: request.status } };
    const row = await insertOpening(tx, user.id, proposed);
    return { pending: false, entry: row };
  });
}

registerApprovalHandler(TABLE, {
  approve: async (tx, request) => {
    // The only ledger rows that wait for approval are opening balances.
    if (request.action === 'create') await insertOpening(tx, request.requested_by, request.proposed_changes, request.id);
  },
  // Taking a decision back: a rejection changed nothing; an approved opening balance is removed again (until it is approved again).
  canReopen: async (db, request) => request.status === 'rejected' || (request.action === 'create' && Boolean(await openingOf(db, request.id))),
  reopen: async () => {},
  reopenApproved: async (tx, request, actor) => {
    const row = await openingOf(tx, request.id);
    if (!row) return;
    await tx.bullion_party_ledger.delete({ where: { id: row.id } });
    await writeAudit(tx, { userId: actor.id, action: 'delete', tableName: TABLE, recordId: row.id, changes: { source_type: 'opening', reason: 'approval taken back' } });
  },
});

/** Only Finance or Admin removes an opening balance (it is money already counted). */
async function deleteOpening(user, rowId) {
  if (!isAdmin(user) && !rolesIn(user, MODULE).includes(ROLES.FINANCE_MANAGER)) throw forbidden('Only Finance can remove an opening balance.');
  await prisma.$transaction(async (tx) => {
    const row = await tx.bullion_party_ledger.findUnique({ where: { id: rowId } });
    if (!row || row.source_type !== 'opening') throw notFound('Opening balance not found.');
    await tx.bullion_party_ledger.delete({ where: { id: rowId } });
    await writeAudit(tx, { userId: user.id, action: 'delete', tableName: TABLE, recordId: rowId, changes: { source_type: 'opening' } });
  });
}

// ---------------------------------------------------------------------------------------------
// Reading

const signed = (debit, credit) => D(debit ?? 0).minus(credit ?? 0);

/** Statement with running balances per currency and per metal (positive: they owe us). */
async function statement({ party_id, agent_id, currency_code, metal, from, to }) {
  const who = party_id ? { party_id } : { agent_id };
  // A currency filter keeps metal-only rows, and a metal filter keeps money rows.
  const keep = (r) => (!currency_code || r.currency_code === currency_code || !r.currency_code) && (!metal || r.metal === metal || !r.metal);
  const all = await prisma.bullion_party_ledger.findMany({
    where: { ...who, ...(to && { entry_date: { lte: to } }) },
    orderBy: [{ entry_date: 'asc' }, { id: 'asc' }],
    select: {
      id: true, entry_date: true, source_type: true, source_id: true, currency_code: true, money_debit: true, money_credit: true,
      metal: true, metal_debit_g: true, metal_credit_g: true, remarks: true, location: { select: { code: true } },
    },
  });
  const money = new Map();
  const grams = new Map();
  const add = (r) => {
    if (r.currency_code && (r.money_debit || r.money_credit)) money.set(r.currency_code, (money.get(r.currency_code) ?? D(0)).plus(signed(r.money_debit, r.money_credit)));
    if (r.metal && (r.metal_debit_g || r.metal_credit_g)) grams.set(r.metal, (grams.get(r.metal) ?? D(0)).plus(signed(r.metal_debit_g, r.metal_credit_g)));
  };
  const snapshot = () => ({ money: Object.fromEntries([...money].map(([k, v]) => [k, s(v)])), metal: Object.fromEntries([...grams].map(([k, v]) => [k, s(v)])) });
  const rows = [];
  let opening = null;
  for (const r of all.filter(keep)) {
    if (from && r.entry_date < from) {
      add(r);
      continue;
    }
    opening ??= snapshot();
    add(r);
    rows.push({ ...r, balance: snapshot() });
  }
  return { opening: opening ?? snapshot(), rows: await withDocuments(rows), closing: snapshot() };
}

/** Each row's document number and where it opens: invoice, payment, fixing, or a swap's invoice. */
async function withDocuments(rows) {
  const idsOf = (type) => [...new Set(rows.filter((r) => r.source_type === type).map((r) => r.source_id))];
  const [invoices, payments, fixings, swaps] = await Promise.all([
    prisma.bullion_invoice.findMany({ where: { id: { in: idsOf('invoice') } }, select: { id: true, invoice_no: true } }),
    prisma.bullion_payment.findMany({ where: { id: { in: idsOf('payment') } }, select: { id: true, payment_no: true } }),
    prisma.bullion_fixing.findMany({ where: { id: { in: idsOf('fixing') } }, select: { id: true, fixing_no: true } }),
    prisma.bullion_swap_charge.findMany({ where: { id: { in: idsOf('swap') } }, select: { id: true, bullion_invoice: { select: { id: true, invoice_no: true } } } }),
  ]);
  const doc = {
    invoice: new Map(invoices.map((x) => [x.id, { number: x.invoice_no, link: { type: 'invoice', id: x.id } }])),
    payment: new Map(payments.map((x) => [x.id, { number: x.payment_no, link: { type: 'payment', id: x.id } }])),
    fixing: new Map(fixings.map((x) => [x.id, { number: x.fixing_no, link: { type: 'fixing', id: x.id } }])),
    swap: new Map(swaps.map((x) => [x.id, x.bullion_invoice ? { number: x.bullion_invoice.invoice_no, link: { type: 'invoice', id: x.bullion_invoice.id } } : { number: null, link: null }])),
  };
  return rows.map((r) => ({ ...r, number: null, link: null, ...doc[r.source_type]?.get(r.source_id) }));
}

/** Balances per supplier/customer (or agent): money per currency, metal per metal. */
async function balances({ kind, search, ids, page, page_size }) {
  const key = kind === 'party' ? 'party_id' : 'agent_id';
  const grouped = await prisma.bullion_party_ledger.groupBy({
    by: [key, 'currency_code', 'metal'],
    where: { [key]: ids ? { in: ids } : { not: null } },
    _sum: { money_debit: true, money_credit: true, metal_debit_g: true, metal_credit_g: true },
  });
  const by = new Map();
  for (const g of grouped) {
    const e = by.get(g[key]) ?? { money: {}, metal: {} };
    const m = signed(g._sum.money_debit, g._sum.money_credit);
    if (g.currency_code && !m.eq(0)) e.money[g.currency_code] = s(D(e.money[g.currency_code] ?? 0).plus(m));
    const w = signed(g._sum.metal_debit_g, g._sum.metal_credit_g);
    if (g.metal && !w.eq(0)) e.metal[g.metal] = s(D(e.metal[g.metal] ?? 0).plus(w));
    by.set(g[key], e);
  }
  const model = kind === 'party' ? prisma.party : prisma.agent;
  const where = { id: { in: [...by.keys()] }, ...(search && { name: { contains: search, mode: 'insensitive' } }) };
  const [total, rows] = await prisma.$transaction([
    model.count({ where }),
    model.findMany({ where, select: { id: true, name: true, ...(kind === 'party' ? { party_code: true } : { agent_code: true }) }, orderBy: { name: 'asc' }, skip: (page - 1) * page_size, take: page_size }),
  ]);
  return { total, page, page_size, data: rows.map((r) => ({ ...r, ...by.get(r.id) })) };
}

// ---------------------------------------------------------------------------------------------
// Routes

const router = Router();
router.use(signedIn);
const view = requirePermission(PERMISSIONS.BULLION_LEDGER_VIEW, MODULE);
const manage = requirePermission(PERMISSIONS.BULLION_LEDGER_MANAGE, MODULE);

router.get('/statement', view, validate({ query: statementQuery }), async (req, res) => res.json({ data: await statement(req.valid.query) }));
router.get('/balances', view, validate({ query: balancesQuery }), async (req, res) => res.json(await balances(req.valid.query)));
// 202 when the opening balance waits for Finance approval.
router.post('/openings', manage, validate({ body: openingBody }), async (req, res) => {
  const out = await createOpening(req.user, req.valid.body);
  res.status(out.pending ? 202 : 201).json({ data: out });
});
router.delete('/openings/:id', manage, validate({ params: idParams }), async (req, res) => {
  await deleteOpening(req.user, req.valid.params.id);
  res.status(204).end();
});

export default router;
