// Bullion reports (A14.2). Each is JSON, or CSV with ?format=csv; limited to the offices the user
// sees. Access follows the area: invoices and unfixed positions (invoice view), stock (stock
// view: Inventory too), cash book (accounts view).
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../../config/prisma.js';
import { signedIn } from '../../../middlewares/auth.js';
import { requirePermission } from '../../../middlewares/permission.js';
import { validate } from '../../../middlewares/validate.js';
import { PERMISSIONS, ROLES, rolesIn } from '../../../permissions/permissions.js';
import { assertOfficeAccess, officeWhere } from '../../../permissions/scope.js';
import { sendReport } from '../../../utils/csv.js';
import { forbidden, notFound } from '../../../utils/errors.js';
import { paging } from '../../../utils/validation.js';
import { D } from '../../../utils/weights.js';
import { auditFacets, auditLog, closingColumns, dailyClosing, plColumns, profitLoss } from './finance.js';

const MODULE = 'bullion';
const s = (v) => (v == null ? null : D(v).toString());
const id = z.coerce.number().int().positive();
const period = { from: z.coerce.date().optional(), to: z.coerce.date().optional() };
const format = { format: z.enum(['json', 'csv']).optional() };
const between = (from, to) => (from || to ? { ...(from && { gte: from }), ...(to && { lte: to }) } : undefined);

function scope(user, location_id) {
  if (location_id) assertOfficeAccess(user, MODULE, location_id, 'Office');
  return { ...officeWhere(user, MODULE), ...(location_id && { location_id }) };
}

async function names(model, ids) {
  const rows = await prisma[model].findMany({ where: { id: { in: [...new Set(ids.filter(Boolean))] } }, select: { id: true, name: true, ...(model === 'location' && { code: true }) } });
  return new Map(rows.map((r) => [r.id, r]));
}

/** Adds `value` into totals[key][field]. */
function tally(totals, key, field, value) {
  const t = (totals[key] ??= {});
  t[field] = s(D(t[field] ?? 0).plus(value ?? 0));
}

// ---------------------------------------------------------------------------------------------
// Invoices register

async function invoices(user, { from, to, invoice_type, party_id, location_id, status }) {
  const rows = await prisma.bullion_invoice.findMany({
    where: { ...scope(user, location_id), invoice_date: between(from, to), ...(invoice_type && { invoice_type }), ...(party_id && { party_id }), ...(status ? { status } : { status: { not: 'cancelled' } }) },
    orderBy: [{ invoice_date: 'asc' }, { id: 'asc' }],
  });
  const [parties, offices] = await Promise.all([names('party', rows.map((r) => r.party_id)), names('location', rows.map((r) => r.location_id))]);
  const totals = {};
  const out = rows.map((r) => {
    const open = D(r.total_amount ?? 0).minus(r.paid_amount ?? 0);
    const key = `${r.invoice_type} ${r.currency_code}`;
    tally(totals, key, 'fine_g', r.total_fine_weight_g);
    tally(totals, key, 'amount', r.total_amount);
    tally(totals, key, 'paid', r.paid_amount);
    tally(totals, key, 'open', open);
    return {
      invoice_no: r.invoice_no, invoice_date: r.invoice_date, invoice_type: r.invoice_type, party: parties.get(r.party_id)?.name, office: offices.get(r.location_id)?.code,
      metal: r.metal, pricing_type: r.pricing_type, fine_g: s(r.total_fine_weight_g), currency: r.currency_code, amount: s(r.total_amount), paid: s(r.paid_amount), open: s(open),
      fixing_status: r.fixing_status, payment_status: r.payment_status, status: r.status,
    };
  });
  return { rows: out, totals };
}
const invoiceColumns = [
  ['invoice_no', 'Invoice'], ['invoice_date', 'Date'], ['invoice_type', 'Type'], ['party', 'Party'], ['office', 'Office'], ['metal', 'Metal'], ['pricing_type', 'Pricing'],
  ['fine_g', 'Fine g'], ['currency', 'Currency'], ['amount', 'Amount'], ['paid', 'Paid'], ['open', 'Open'], ['fixing_status', 'Fixing'], ['payment_status', 'Payment'], ['status', 'Status'],
];

// ---------------------------------------------------------------------------------------------
// Unfixed positions: open grams per party and metal (bought - sold)

export async function unfixed(user, { party_id, metal, location_id }) {
  const rows = await prisma.bullion_invoice.findMany({
    where: { ...scope(user, location_id), status: { not: 'cancelled' }, fixing_status: { in: ['unfixed', 'partly_fixed'] }, ...(party_id && { party_id }), ...(metal && { metal }) },
    select: { party_id: true, metal: true, invoice_type: true, total_fine_weight_g: true, fixed_weight_g: true, metal_settled_weight_g: true },
  });
  const by = new Map();
  for (const r of rows) {
    const open = D(r.total_fine_weight_g ?? 0).minus(r.fixed_weight_g ?? 0).minus(r.metal_settled_weight_g ?? 0);
    if (open.lte(0)) continue;
    const k = `${r.party_id}|${r.metal}`;
    const e = by.get(k) ?? { party_id: r.party_id, metal: r.metal, bought: D(0), sold: D(0), invoices: 0 };
    e[r.invoice_type === 'purchase' ? 'bought' : 'sold'] = e[r.invoice_type === 'purchase' ? 'bought' : 'sold'].plus(open);
    e.invoices += 1;
    by.set(k, e);
  }
  const parties = await names('party', [...by.values()].map((e) => e.party_id));
  const totals = {};
  const out = [...by.values()]
    .map((e) => {
      tally(totals, e.metal, 'bought_g', e.bought);
      tally(totals, e.metal, 'sold_g', e.sold);
      tally(totals, e.metal, 'net_g', e.bought.minus(e.sold));
      return { party: parties.get(e.party_id)?.name, party_id: e.party_id, metal: e.metal, invoices: e.invoices, bought_g: s(e.bought), sold_g: s(e.sold), net_g: s(e.bought.minus(e.sold)) };
    })
    .sort((a, b) => (a.party ?? '').localeCompare(b.party ?? '') || a.metal.localeCompare(b.metal));
  return { rows: out, totals };
}
const unfixedColumns = [['party', 'Party'], ['metal', 'Metal'], ['invoices', 'Invoices'], ['bought_g', 'Bought open g'], ['sold_g', 'Sold open g'], ['net_g', 'Net g (bought - sold)']];

// ---------------------------------------------------------------------------------------------
// Stock: company stock and stock held for others, per office, metal and status

const LIVE_STOCK = ['in_stock', 'in_transit', 'in_process', 'delivered'];

export async function stock(user, { location_id, metal, held }) {
  const groups = await prisma.bullion_inventory.groupBy({
    by: ['location_id', 'metal', 'status', 'owner_party_id', 'cost_currency_code'],
    where: { ...scope(user, location_id), status: { in: LIVE_STOCK }, ...(metal && { metal }), ...(held === 'company' && { owner_party_id: null }), ...(held === 'others' && { owner_party_id: { not: null } }) },
    _count: { _all: true },
    _sum: { gross_weight_g: true, fine_weight_g: true, cost_amount: true },
  });
  const [offices, owners] = await Promise.all([names('location', groups.map((g) => g.location_id)), names('party', groups.map((g) => g.owner_party_id))]);
  const totals = {};
  const out = groups
    .map((g) => {
      const owner = g.owner_party_id ? owners.get(g.owner_party_id)?.name : 'Company';
      tally(totals, `${g.metal} ${g.owner_party_id ? 'held for others' : 'company'}`, 'fine_g', g._sum.fine_weight_g);
      return {
        office: offices.get(g.location_id)?.code, metal: g.metal, status: g.status, owner, items: g._count._all,
        gross_g: s(g._sum.gross_weight_g ?? 0), fine_g: s(g._sum.fine_weight_g ?? 0), cost: g.owner_party_id ? null : s(g._sum.cost_amount ?? 0), cost_currency: g.cost_currency_code,
      };
    })
    .sort((a, b) => (a.office ?? '').localeCompare(b.office ?? '') || a.metal.localeCompare(b.metal) || a.owner.localeCompare(b.owner) || a.status.localeCompare(b.status));
  return { rows: out, totals };
}
const stockColumns = [['office', 'Office'], ['metal', 'Metal'], ['owner', 'Owner'], ['status', 'Status'], ['items', 'Items'], ['gross_g', 'Gross g'], ['fine_g', 'Fine g'], ['cost', 'Cost'], ['cost_currency', 'Currency']];

// ---------------------------------------------------------------------------------------------
// Cash book: one account's approved payments with a running balance

async function cashBook(user, { account_id, from, to }) {
  const account = await prisma.bullion_account.findUnique({ where: { id: account_id } });
  if (!account) throw notFound('Account not found.');
  assertOfficeAccess(user, MODULE, account.location_id, 'Account');
  const pays = await prisma.bullion_payment.findMany({
    where: { account_id, status: 'approved', ...(to && { paid_at: { lte: to } }) },
    orderBy: [{ paid_at: 'asc' }, { id: 'asc' }],
  });
  const parties = await names('party', pays.map((p) => p.party_id));
  let balance = D(account.opening_balance ?? 0);
  let opening = null;
  const rows = [];
  let moneyIn = D(0);
  let moneyOut = D(0);
  for (const p of pays) {
    const signed = p.direction === 'in' ? D(p.amount ?? 0) : D(p.amount ?? 0).neg();
    if (from && p.paid_at < from) {
      balance = balance.plus(signed);
      continue;
    }
    opening ??= s(balance);
    balance = balance.plus(signed);
    if (p.direction === 'in') moneyIn = moneyIn.plus(p.amount ?? 0);
    else moneyOut = moneyOut.plus(p.amount ?? 0);
    rows.push({
      payment_id: p.id, paid_at: p.paid_at, payment_no: p.payment_no, method: p.method, party: parties.get(p.party_id)?.name ?? null, reference_no: p.reference_no,
      money_in: p.direction === 'in' ? s(p.amount) : null, money_out: p.direction === 'out' ? s(p.amount) : null, balance: s(balance),
    });
  }
  return {
    account: { id: account.id, account_code: account.account_code, name: account.name, currency_code: account.currency_code },
    opening: opening ?? s(balance), rows, totals: { money_in: s(moneyIn), money_out: s(moneyOut) }, closing: s(balance),
  };
}
const cashColumns = [['paid_at', 'Date'], ['payment_no', 'Payment'], ['method', 'Method'], ['party', 'Party'], ['reference_no', 'Reference'], ['money_in', 'In'], ['money_out', 'Out'], ['balance', 'Balance']];

// ---------------------------------------------------------------------------------------------
// Routes

const router = Router();
router.use(signedIn);
const can = (p) => requirePermission(p, MODULE);

router.get(
  '/invoices',
  can(PERMISSIONS.BULLION_INVOICE_VIEW),
  validate({ query: z.object({ ...period, ...format, invoice_type: z.enum(['purchase', 'sale']).optional(), party_id: id.optional(), location_id: id.optional(), status: z.enum(['provisional', 'final', 'cancelled']).optional() }) }),
  async (req, res) => sendReport(req, res, await invoices(req.user, req.valid.query), invoiceColumns, 'bullion-invoices'),
);
router.get(
  '/unfixed',
  can(PERMISSIONS.BULLION_INVOICE_VIEW),
  validate({ query: z.object({ ...format, party_id: id.optional(), metal: z.enum(['gold', 'silver']).optional(), location_id: id.optional() }) }),
  async (req, res) => sendReport(req, res, await unfixed(req.user, req.valid.query), unfixedColumns, 'bullion-unfixed'),
);
router.get(
  '/stock',
  can(PERMISSIONS.BULLION_STOCK_VIEW),
  validate({ query: z.object({ ...format, location_id: id.optional(), metal: z.enum(['gold', 'silver']).optional(), held: z.enum(['all', 'company', 'others']).optional() }) }),
  async (req, res) => sendReport(req, res, await stock(req.user, req.valid.query), stockColumns, 'bullion-stock'),
);
router.get(
  '/cash-book',
  can(PERMISSIONS.BULLION_ACCOUNTS_VIEW),
  validate({ query: z.object({ ...period, ...format, account_id: id }) }),
  async (req, res) => sendReport(req, res, await cashBook(req.user, req.valid.query), cashColumns, 'bullion-cash-book'),
);

// Profit and losses and the audit log: Finance Manager and Admin only.
const financeOnly = (req, _res, next) => next(rolesIn(req.user, MODULE).some((r) => r === ROLES.ADMIN || r === ROLES.FINANCE_MANAGER) ? undefined : forbidden());

router.get(
  '/profit-loss',
  financeOnly,
  validate({ query: z.object({ ...period, ...format, location_id: id.optional() }) }),
  async (req, res) => sendReport(req, res, await profitLoss(req.user, req.valid.query), plColumns, 'bullion-profit-loss'),
);
router.get(
  '/daily-closing',
  can(PERMISSIONS.BULLION_ACCOUNTS_VIEW),
  validate({ query: z.object({ ...format, location_id: id.optional(), date: z.coerce.date() }) }),
  async (req, res) => sendReport(req, res, await dailyClosing(req.user, req.valid.query), closingColumns, 'bullion-daily-closing'),
);
router.get('/audit-log/facets', financeOnly, async (req, res) => res.json({ data: await auditFacets(req.user) }));
router.get(
  '/audit-log',
  financeOnly,
  validate({ query: z.object({ ...period, user_id: id.optional(), table_name: z.string().trim().max(100).optional(), action: z.string().trim().max(50).optional(), ...paging }) }),
  async (req, res) => res.json(await auditLog(req.user, req.valid.query)),
);

export default router;
