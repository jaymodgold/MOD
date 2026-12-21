// Jewellery reports (A14.3). Each is JSON, or CSV with ?format=csv; limited to the offices the
// user sees (Sales: their own sales). Access follows the area: sales register (sale view), stock
// valuation (stock view), receivables (payment view), cash book (accounts view).
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../../config/prisma.js';
import { returnedOnMany } from '../payments/paid.js';
import { signedIn } from '../../../middlewares/auth.js';
import { requirePermission } from '../../../middlewares/permission.js';
import { validate } from '../../../middlewares/validate.js';
import { PERMISSIONS, ROLES, rolesIn } from '../../../permissions/permissions.js';
import { assertOfficeAccess, officeWhere } from '../../../permissions/scope.js';
import { sendReport } from '../../../utils/csv.js';
import { notFound } from '../../../utils/errors.js';
import { D } from '../../../utils/weights.js';

const MODULE = 'jewellery';
const s = (v) => (v == null ? null : D(v).toString());
const id = z.coerce.number().int().positive();
const period = { from: z.coerce.date().optional(), to: z.coerce.date().optional() };
const format = { format: z.enum(['json', 'csv']).optional() };
const between = (from, to) => (from || to ? { ...(from && { gte: from }), ...(to && { lte: to }) } : undefined);

function scope(user, location_id) {
  if (location_id) assertOfficeAccess(user, MODULE, location_id, 'Office');
  return { ...officeWhere(user, MODULE), ...(location_id && { location_id }) };
}
const onlySales = (user) => {
  const codes = rolesIn(user, MODULE);
  return codes.includes(ROLES.SALES) && !codes.some((c) => c !== ROLES.SALES);
};

async function names(model, ids) {
  const rows = await prisma[model].findMany({ where: { id: { in: [...new Set(ids.filter(Boolean))] } }, select: model === 'user' ? { id: true, first_name: true, last_name: true } : { id: true, name: true, ...(model === 'location' && { code: true }) } });
  return new Map(rows.map((r) => [r.id, model === 'user' ? { name: `${r.first_name} ${r.last_name}` } : r]));
}
function tally(totals, key, field, value) {
  const t = (totals[key] ??= {});
  t[field] = s(D(t[field] ?? 0).plus(value ?? 0));
}

// ---------------------------------------------------------------------------------------------
// Sales register

async function sales(user, { from, to, location_id, salesperson_id, party_id, sale_type, delivery_status }) {
  const rows = await prisma.jewellery_invoice.findMany({
    where: {
      ...scope(user, location_id), status: 'final', invoice_date: between(from, to),
      ...(onlySales(user) ? { salesperson_id: user.id } : salesperson_id && { salesperson_id }),
      ...(party_id && { party_id }), ...(sale_type && { sale_type }), ...(delivery_status && { delivery_status }),
    },
    orderBy: [{ invoice_date: 'asc' }, { id: 'asc' }],
  });
  const [parties, offices, people] = await Promise.all([names('party', rows.map((r) => r.party_id)), names('location', rows.map((r) => r.location_id)), names('user', rows.map((r) => r.salesperson_id))]);
  const totals = {};
  const returned = await returnedOnMany(prisma, rows.map((r) => r.id));
  const out = rows.map((r) => {
    const open = D(r.total_amount ?? 0).minus(r.old_gold_amount ?? 0).minus(returned.get(r.id) ?? 0).minus(r.paid_amount ?? 0);
    for (const [f, v] of [['net_g', r.total_net_weight_g], ['making', r.making_amount], ['discount', r.discount_amount], ['amount', r.total_amount], ['old_gold', r.old_gold_amount], ['paid', r.paid_amount], ['open', open]]) tally(totals, r.currency_code, f, v);
    return {
      invoice_no: r.invoice_no, invoice_date: r.invoice_date, office: offices.get(r.location_id)?.code, salesperson: people.get(r.salesperson_id)?.name,
      customer: r.party_id ? parties.get(r.party_id)?.name : r.walk_in_name, sale_type: r.sale_type, settlement_type: r.settlement_type, net_g: s(r.total_net_weight_g),
      currency: r.currency_code, making: s(r.making_amount), discount: s(r.discount_amount), amount: s(r.total_amount), old_gold: s(r.old_gold_amount ?? 0), paid: s(r.paid_amount),
      open: s(open), payment_status: r.payment_status, delivery_status: r.delivery_status,
    };
  });
  return { rows: out, totals };
}
const salesColumns = [
  ['invoice_no', 'Invoice'], ['invoice_date', 'Date'], ['office', 'Office'], ['salesperson', 'Salesperson'], ['customer', 'Customer'], ['sale_type', 'Sale'], ['settlement_type', 'Settlement'],
  ['net_g', 'Net g'], ['currency', 'Currency'], ['making', 'Making'], ['discount', 'Discount'], ['amount', 'Amount'], ['old_gold', 'Old gold'], ['paid', 'Paid'], ['open', 'Open'],
  ['payment_status', 'Payment'], ['delivery_status', 'Delivery'],
];

// ---------------------------------------------------------------------------------------------
// Stock valuation: per office, category, metal and karat (old gold shown as its own category)

export async function stock(user, { location_id, metal, category_id }) {
  const groups = await prisma.jewellery_stock.groupBy({
    by: ['location_id', 'category_id', 'metal', 'purity_name', 'purity_pct', 'status', 'cost_currency_code'],
    where: { ...scope(user, location_id), status: { in: ['in_stock', 'reserved', 'in_transit'] }, ...(metal && { metal }), ...(category_id && { category_id }) },
    _sum: { quantity: true, net_weight_g: true, cost_amount: true },
    _count: { _all: true },
  });
  const [offices, cats] = await Promise.all([
    names('location', groups.map((g) => g.location_id)),
    prisma.jewellery_category.findMany({ where: { id: { in: groups.map((g) => g.category_id).filter(Boolean) } }, select: { id: true, code: true, name: true } }).then((r) => new Map(r.map((c) => [c.id, c]))),
  ]);
  const totals = {};
  const out = groups
    .filter((g) => D(g._sum.net_weight_g ?? 0).gt(0))
    .map((g) => {
      const net = D(g._sum.net_weight_g ?? 0);
      const fine = g.purity_pct == null ? null : net.mul(g.purity_pct).div(100).toDecimalPlaces(3);
      const cat = cats.get(g.category_id);
      tally(totals, `${g.metal}${cat?.code === 'OLDGOLD' ? ' old gold' : ''}`, 'net_g', net);
      tally(totals, `${g.metal}${cat?.code === 'OLDGOLD' ? ' old gold' : ''}`, 'fine_g', fine);
      if (g.cost_currency_code) tally(totals, `cost ${g.cost_currency_code}`, 'cost', g._sum.cost_amount);
      return {
        office: offices.get(g.location_id)?.code, category: cat?.name ?? '-', metal: g.metal, karat: g.purity_name, status: g.status, records: g._count._all,
        pieces: g._sum.quantity ?? 0, net_g: s(net), fine_g: s(fine), cost: s(g._sum.cost_amount), cost_currency: g.cost_currency_code,
      };
    })
    .sort((a, b) => a.office.localeCompare(b.office) || a.category.localeCompare(b.category) || a.metal.localeCompare(b.metal) || (a.karat ?? '').localeCompare(b.karat ?? '') || a.status.localeCompare(b.status));
  return { rows: out, totals };
}
const stockColumns = [['office', 'Office'], ['category', 'Category'], ['metal', 'Metal'], ['karat', 'Karat'], ['status', 'Status'], ['records', 'Records'], ['pieces', 'Pieces'], ['net_g', 'Net g'], ['fine_g', 'Fine g'], ['cost', 'Cost'], ['cost_currency', 'Currency']];

// ---------------------------------------------------------------------------------------------
// Receivables: what customers still owe on invoices and repairs, aged; overdue instalments

const BUCKETS = [['d0_30', 30], ['d31_60', 60], ['d61_90', 90], ['d90_plus', Infinity]];
const bucketOf = (days) => BUCKETS.find(([, max]) => days <= max)[0];

export async function receivables(user, { location_id, party_id, as_of }) {
  const now = as_of ?? new Date();
  const where = { ...scope(user, location_id), ...(party_id && { party_id }), ...(onlySales(user) && { salesperson_id: user.id }) };
  const [invoices, repairs, overdue] = await Promise.all([
    prisma.jewellery_invoice.findMany({ where: { ...where, status: 'final', payment_status: { in: ['unpaid', 'partly_paid'] }, invoice_date: { lte: now } } }),
    prisma.jewellery_repair.findMany({ where: { ...where, status: { in: ['ready', 'delivered'] }, payment_status: { in: ['unpaid', 'partly_paid'] } }, include: { location: { select: { currency_code: true } } } }),
    prisma.jewellery_installment.findMany({ where: { status: { not: 'paid' }, due_date: { lt: now }, jewellery_invoice: { ...where, status: 'final' } }, include: { jewellery_invoice: { select: { party_id: true, walk_in_name: true, currency_code: true } } } }),
  ]);
  const returned = await returnedOnMany(prisma, invoices.map((r) => r.id));
  const docs = [
    ...invoices.map((r) => ({ party_id: r.party_id, walk_in: r.walk_in_name, currency: r.currency_code, date: r.invoice_date, open: D(r.total_amount ?? 0).minus(r.old_gold_amount ?? 0).minus(returned.get(r.id) ?? 0).minus(r.paid_amount ?? 0) })),
    ...repairs.map((r) => ({ party_id: r.party_id, walk_in: r.walk_in_name, currency: r.location.currency_code, date: r.updated_at, open: D(r.total_amount ?? 0).minus(r.paid_amount ?? 0) })),
  ].filter((d) => d.open.gt(0));
  const by = new Map();
  const keyOf = (party, walkIn, ccy) => `${party ?? `walk-in:${walkIn}`}|${ccy}`;
  const entry = (party, walkIn, ccy) => {
    const k = keyOf(party, walkIn, ccy);
    const e = by.get(k) ?? { party_id: party, walk_in: walkIn, currency: ccy, documents: 0, d0_30: D(0), d31_60: D(0), d61_90: D(0), d90_plus: D(0), total: D(0), overdue_installments: D(0) };
    by.set(k, e);
    return e;
  };
  for (const d of docs) {
    const e = entry(d.party_id, d.walk_in, d.currency);
    const b = bucketOf(Math.floor((now - d.date) / 86400000));
    e[b] = e[b].plus(d.open);
    e.total = e.total.plus(d.open);
    e.documents += 1;
  }
  for (const i of overdue) {
    const e = entry(i.jewellery_invoice.party_id, i.jewellery_invoice.walk_in_name, i.jewellery_invoice.currency_code);
    e.overdue_installments = e.overdue_installments.plus(D(i.amount).minus(i.paid_amount));
  }
  const parties = await names('party', [...by.values()].map((e) => e.party_id));
  const totals = {};
  const out = [...by.values()]
    .map((e) => {
      for (const f of ['d0_30', 'd31_60', 'd61_90', 'd90_plus', 'total', 'overdue_installments']) tally(totals, e.currency, f, e[f]);
      return {
        customer: e.party_id ? parties.get(e.party_id)?.name : `${e.walk_in} (walk-in)`, party_id: e.party_id, currency: e.currency, documents: e.documents,
        d0_30: s(e.d0_30), d31_60: s(e.d31_60), d61_90: s(e.d61_90), d90_plus: s(e.d90_plus), total: s(e.total), overdue_installments: s(e.overdue_installments),
      };
    })
    .sort((a, b) => D(b.total).cmp(a.total));
  return { as_of: now, rows: out, totals };
}
const receivableColumns = [['customer', 'Customer'], ['currency', 'Currency'], ['documents', 'Documents'], ['d0_30', '0-30 days'], ['d31_60', '31-60 days'], ['d61_90', '61-90 days'], ['d90_plus', 'Over 90 days'], ['total', 'Total'], ['overdue_installments', 'Overdue instalments']];

// ---------------------------------------------------------------------------------------------
// Cash book: one account's approved money payments with a running balance

async function cashBook(user, { account_id, from, to }) {
  const account = await prisma.jewellery_account.findUnique({ where: { id: account_id } });
  if (!account) throw notFound('Account not found.');
  assertOfficeAccess(user, MODULE, account.location_id, 'Account');
  const pays = await prisma.jewellery_payment.findMany({ where: { account_id, status: 'approved', ...(to && { paid_at: { lte: to } }) }, orderBy: [{ paid_at: 'asc' }, { id: 'asc' }] });
  const [parties, agents] = await Promise.all([names('party', pays.map((p) => p.party_id)), names('agent', pays.map((p) => p.agent_id))]);
  let balance = D(account.opening_balance ?? 0);
  let opening = null;
  let moneyIn = D(0);
  let moneyOut = D(0);
  const rows = [];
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
      paid_at: p.paid_at, payment_no: p.payment_no, method: p.method, payee: parties.get(p.party_id)?.name ?? agents.get(p.agent_id)?.name ?? p.walk_in_name, reference_no: p.reference_no,
      money_in: p.direction === 'in' ? s(p.amount) : null, money_out: p.direction === 'out' ? s(p.amount) : null, balance: s(balance),
    });
  }
  return {
    account: { id: account.id, account_code: account.account_code, name: account.name, currency_code: account.currency_code },
    opening: opening ?? s(balance), rows, totals: { money_in: s(moneyIn), money_out: s(moneyOut) }, closing: s(balance),
  };
}
const cashColumns = [['paid_at', 'Date'], ['payment_no', 'Payment'], ['method', 'Method'], ['payee', 'Customer / payee'], ['reference_no', 'Reference'], ['money_in', 'In'], ['money_out', 'Out'], ['balance', 'Balance']];

// ---------------------------------------------------------------------------------------------
// Routes

const router = Router();
router.use(signedIn);
const can = (p) => requirePermission(p, MODULE);

router.get(
  '/sales',
  can(PERMISSIONS.JEWELLERY_SALE_VIEW),
  validate({ query: z.object({ ...period, ...format, location_id: id.optional(), salesperson_id: id.optional(), party_id: id.optional(), sale_type: z.enum(['retail', 'wholesale']).optional(), delivery_status: z.enum(['pending', 'delivered']).optional() }) }),
  async (req, res) => sendReport(req, res, await sales(req.user, req.valid.query), salesColumns, 'jewellery-sales'),
);
router.get(
  '/stock',
  can(PERMISSIONS.JEWELLERY_STOCK_VIEW),
  validate({ query: z.object({ ...format, location_id: id.optional(), metal: z.enum(['gold', 'silver']).optional(), category_id: id.optional() }) }),
  async (req, res) => sendReport(req, res, await stock(req.user, req.valid.query), stockColumns, 'jewellery-stock'),
);
router.get(
  '/receivables',
  can(PERMISSIONS.JEWELLERY_PAYMENT_VIEW),
  validate({ query: z.object({ ...format, location_id: id.optional(), party_id: id.optional(), as_of: z.coerce.date().optional() }) }),
  async (req, res) => sendReport(req, res, await receivables(req.user, req.valid.query), receivableColumns, 'jewellery-receivables'),
);
router.get(
  '/cash-book',
  can(PERMISSIONS.JEWELLERY_ACCOUNTS_VIEW),
  validate({ query: z.object({ ...period, ...format, account_id: id }) }),
  async (req, res) => sendReport(req, res, await cashBook(req.user, req.valid.query), cashColumns, 'jewellery-cash-book'),
);

export default router;
