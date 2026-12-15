// Dashboard API (A14.1): today's figures, one call. Each module the user works in, limited to the
// offices they see, per office and currency:
// - bullion: purchases and sales (count, amount, fine g; cancelled left out), money in and out
//   (approved), metal in and out (approved, fine g);
// - jewellery: sales (final invoices: count, amount, net g), money in and out (approved), metal in
//   and out (fine g), old gold taken (approved / completed: count, value), returns (approved /
//   completed: count, refund).
// The day is the business day (APP_TIMEZONE) of `date` (default: today).
//
// GET /dashboard/overview?module=&location_id= (B1.4): the blocks the Stitch dashboards show for
// one module, each only when the user's role may see it (null otherwise): today's rates, unfixed
// position (bullion), payments due, cash & bank balance, approvals waiting (count + first 5),
// stock by office, orders and repairs due (jewellery), and today's figures.
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../../config/prisma.js';
import { signedIn } from '../../../middlewares/auth.js';
import { requirePermission } from '../../../middlewares/permission.js';
import { validate } from '../../../middlewares/validate.js';
import { PERMISSIONS, permissionsFor, rolesIn } from '../../../permissions/permissions.js';
import { list as approvalList } from '../approvals/approvals.service.js';
import { current as bullionRates } from '../../bullion/rates/rates.service.js';
import { current as jewelleryRates } from '../../jewellery/rates/rates.js';
import { stock as bullionStock, unfixed as bullionUnfixed } from '../../bullion/reports/reports.js';
import { receivables as jewelleryReceivables, stock as jewelleryStock } from '../../jewellery/reports/reports.js';
import { balances as bullionBalances } from '../../bullion/accounts/accounts.js';
import { balances as jewelleryBalances } from '../../jewellery/accounts/accounts.js';
import { assertOfficeAccess, officeWhere } from '../../../permissions/scope.js';
import { dayRange, localDate } from '../../../utils/time.js';
import { D } from '../../../utils/weights.js';
import { forbidden } from '../../../utils/errors.js';

const s = (v) => D(v ?? 0).toString();

/** Rows of { location_id, currency_code, ...figures } → offices[{ location, currencies: { CCY: figures } }]. */
function byOffice(offices, groups) {
  const out = new Map();
  for (const [name, rows] of Object.entries(groups)) {
    for (const r of rows) {
      const o = out.get(r.location_id) ?? { location: offices.get(r.location_id), currencies: {} };
      const c = (o.currencies[r.currency_code ?? '-'] ??= {});
      c[name] = r.figures;
      out.set(r.location_id, o);
    }
  }
  return [...out.values()].sort((a, b) => (a.location?.code ?? '').localeCompare(b.location?.code ?? ''));
}

const fig = (g, fields) => ({ location_id: g.location_id, currency_code: g.currency_code, figures: { count: g._count._all, ...Object.fromEntries(fields.map(([k, f]) => [k, s(g._sum[f])])) } });

async function bullion(scope, range) {
  const invoices = await prisma.bullion_invoice.groupBy({
    by: ['location_id', 'currency_code', 'invoice_type'],
    where: { ...scope, status: { not: 'cancelled' }, invoice_date: range },
    _count: { _all: true },
    _sum: { total_amount: true, total_fine_weight_g: true },
  });
  const payments = await prisma.bullion_payment.groupBy({
    by: ['location_id', 'currency_code', 'direction', 'method'],
    where: { ...scope, status: 'approved', paid_at: range },
    _count: { _all: true },
    _sum: { amount: true, metal_fine_weight_g: true },
  });
  const inv = [['amount', 'total_amount'], ['fine_g', 'total_fine_weight_g']];
  return {
    purchases: invoices.filter((g) => g.invoice_type === 'purchase').map((g) => fig(g, inv)),
    sales: invoices.filter((g) => g.invoice_type === 'sale').map((g) => fig(g, inv)),
    ...payGroups(payments),
  };
}

function payGroups(payments) {
  // One row per office / currency / direction: money and metal kept apart.
  const pick = (dir, metal) => {
    const m = new Map();
    for (const g of payments.filter((x) => x.direction === dir && (x.method === 'metal') === metal)) {
      const k = `${g.location_id}|${g.currency_code}`;
      const e = m.get(k) ?? { location_id: g.location_id, currency_code: g.currency_code, figures: { count: 0, [metal ? 'fine_g' : 'amount']: D(0) } };
      e.figures.count += g._count._all;
      const f = metal ? 'fine_g' : 'amount';
      e.figures[f] = e.figures[f].plus(metal ? (g._sum.metal_fine_weight_g ?? 0) : (g._sum.amount ?? 0));
      m.set(k, e);
    }
    return [...m.values()].map((e) => ({ ...e, figures: Object.fromEntries(Object.entries(e.figures).map(([k, v]) => [k, typeof v === 'number' ? v : s(v)])) }));
  };
  return { money_in: pick('in', false), money_out: pick('out', false), metal_in: pick('in', true), metal_out: pick('out', true) };
}

async function jewellery(scope, range) {
  const [sales, payments, oldGold, returns] = await Promise.all([
    prisma.jewellery_invoice.groupBy({ by: ['location_id', 'currency_code'], where: { ...scope, status: 'final', invoice_date: range }, _count: { _all: true }, _sum: { total_amount: true, total_net_weight_g: true } }),
    prisma.jewellery_payment.groupBy({ by: ['location_id', 'currency_code', 'direction', 'method'], where: { ...scope, status: 'approved', paid_at: range }, _count: { _all: true }, _sum: { amount: true, metal_fine_weight_g: true } }),
    prisma.jewellery_old_gold.groupBy({ by: ['location_id', 'currency_code'], where: { ...scope, status: { in: ['approved', 'completed'] }, received_at: range }, _count: { _all: true }, _sum: { total_value: true } }),
    prisma.jewellery_sale_return.groupBy({ by: ['location_id', 'currency_code'], where: { ...scope, status: { in: ['approved', 'completed'] }, return_date: range }, _count: { _all: true }, _sum: { refund_amount: true } }),
  ]);
  return {
    sales: sales.map((g) => fig(g, [['amount', 'total_amount'], ['net_g', 'total_net_weight_g']])),
    ...payGroups(payments),
    old_gold: oldGold.map((g) => fig(g, [['value', 'total_value']])),
    returns: returns.map((g) => fig(g, [['refund', 'refund_amount']])),
  };
}

export async function dashboard(user, { date, location_id }) {
  const at = date ? new Date(`${date}T12:00:00Z`) : new Date();
  const { start, end } = dayRange(at);
  const range = { gte: start, lt: end };
  const offices = new Map((await prisma.location.findMany({ select: { id: true, code: true, name: true } })).map((o) => [o.id, o]));
  const out = { date: localDate(at), modules: {} };
  for (const [module, read] of [['bullion', bullion], ['jewellery', jewellery]]) {
    if (!rolesIn(user, module).length) continue;
    if (location_id) assertOfficeAccess(user, module, location_id, 'Office');
    const scope = { ...officeWhere(user, module), ...(location_id && { location_id }) };
    out.modules[module] = { offices: byOffice(offices, await read(scope, range)) };
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Overview (B1.4)

/** Adds amount into list[{ currency, amount }] (one entry per currency). */
function addMoney(map, currency, field, value) {
  const e = map.get(currency) ?? { currency };
  e[field] = D(e[field] ?? 0).plus(value ?? 0);
  map.set(currency, e);
}
const moneyList = (map) =>
  [...map.values()]
    .map((e) => Object.fromEntries(Object.entries(e).map(([k, v]) => [k, k === 'currency' ? v : s(v)])))
    .sort((a, b) => a.currency.localeCompare(b.currency));

/** Missing setup (no base currency, no office) must not break the whole dashboard. */
async function safe(fn) {
  try {
    return await fn();
  } catch (e) {
    if (e.status && e.status < 500) return null;
    throw e;
  }
}

async function cashBalances(module, scope) {
  const model = module === 'bullion' ? prisma.bullion_account : prisma.jewellery_account;
  const accounts = await model.findMany({ where: { ...scope, is_active: true }, select: { id: true, currency_code: true, opening_balance: true } });
  const moves = await (module === 'bullion' ? bullionBalances : jewelleryBalances)(prisma, accounts.map((a) => a.id));
  const by = new Map();
  for (const a of accounts) addMoney(by, a.currency_code, 'amount', D(a.opening_balance ?? 0).plus(moves.get(a.id)));
  return moneyList(by);
}

/**
 * The office whose rates the dashboard shows when none is chosen and the user has none (e.g. Admin
 * on All offices): an active office in the currency of the latest rate entered, so company rates
 * entered in FCFA show even when the base currency is another.
 */
async function ratesOffice(model, at) {
  const last = await prisma[model].findFirst({ where: { effective_at: { lte: at } }, orderBy: { effective_at: 'desc' }, select: { location_id: true, currency_code: true } });
  if (!last) return undefined;
  if (last.location_id) return last.location_id;
  return (await prisma.location.findFirst({ where: { currency_code: last.currency_code, is_active: true }, orderBy: { id: 'asc' }, select: { id: true } }))?.id;
}

async function approvalsBlock(user, module) {
  const { total, data } = await approvalList(user, { view: 'inbox', in_module: module, page: 1, page_size: 5 });
  return {
    total,
    rows: data.map((r) => ({
      id: r.id, module: r.module, table_name: r.table_name, record_id: r.record_id, action: r.action, requested_at: r.requested_at,
      office: r.location?.name ?? null,
      requested_by: r.requested_by ? `${r.requested_by.first_name} ${r.requested_by.last_name}` : null,
      summary: r.proposed_changes?.summary ?? null,
      subject: r.subject,
    })),
  };
}

async function bullionOverview(user, perms, scope, location_id, at) {
  const has = (p) => perms.includes(p);
  const out = {};
  out.rates = has(PERMISSIONS.BULLION_RATES_VIEW) ? ((await safe(async () => bullionRates({ location_id: location_id ?? user.location_id ?? (await ratesOffice('bullion_metal_rate', at)) }, at))) ?? {}) : null;
  out.unfixed = has(PERMISSIONS.BULLION_INVOICE_VIEW) ? (await bullionUnfixed(user, { location_id })).totals : null;
  if (has(PERMISSIONS.BULLION_PAYMENT_VIEW)) {
    const open = await prisma.bullion_invoice.findMany({
      where: { ...scope, status: { not: 'cancelled' }, payment_status: { in: ['unpaid', 'partly_paid'] } },
      select: { invoice_type: true, currency_code: true, total_amount: true, paid_amount: true },
    });
    const by = new Map();
    for (const r of open) addMoney(by, r.currency_code, r.invoice_type === 'sale' ? 'to_receive' : 'to_pay', D(r.total_amount ?? 0).minus(r.paid_amount ?? 0));
    out.payments_due = moneyList(by);
  } else out.payments_due = null;
  out.cash = has(PERMISSIONS.BULLION_ACCOUNTS_VIEW) ? await cashBalances('bullion', scope) : null;
  if (has(PERMISSIONS.BULLION_STOCK_VIEW)) {
    const { rows } = await bullionStock(user, { location_id, held: 'company' });
    const by = new Map();
    for (const r of rows) {
      const e = by.get(r.office) ?? { office: r.office, gold_g: D(0), silver_g: D(0) };
      e[`${r.metal}_g`] = (e[`${r.metal}_g`] ?? D(0)).plus(r.fine_g);
      by.set(r.office, e);
    }
    out.stock = [...by.values()].map((e) => ({ office: e.office, gold_g: s(e.gold_g), silver_g: s(e.silver_g) }));
  } else out.stock = null;
  return out;
}

async function jewelleryOverview(user, perms, scope, location_id, at) {
  const has = (p) => perms.includes(p);
  const out = {};
  out.rates = has(PERMISSIONS.JEWELLERY_RATES_VIEW) ? ((await safe(async () => jewelleryRates({ location_id: location_id ?? user.location_id ?? (await ratesOffice('jewellery_metal_rate', at)), at }))) ?? { data: [] }) : null;
  if (has(PERMISSIONS.JEWELLERY_PAYMENT_VIEW)) {
    const { totals } = await jewelleryReceivables(user, { location_id, as_of: at });
    out.payments_due = Object.entries(totals).map(([currency, t]) => ({ currency, to_receive: t.total ?? '0', overdue_installments: t.overdue_installments ?? '0' }));
  } else out.payments_due = null;
  out.cash = has(PERMISSIONS.JEWELLERY_ACCOUNTS_VIEW) ? await cashBalances('jewellery', scope) : null;
  if (has(PERMISSIONS.JEWELLERY_STOCK_VIEW)) {
    const { rows } = await jewelleryStock(user, { location_id });
    const by = new Map();
    const old = (await prisma.jewellery_category.findFirst({ where: { code: 'OLDGOLD' }, select: { name: true } }))?.name;
    for (const r of rows.filter((x) => x.category !== old && x.status !== 'in_transit')) {
      const e = by.get(r.office) ?? { office: r.office, pieces: 0, net_g: D(0) };
      e.pieces += r.pieces;
      e.net_g = e.net_g.plus(r.net_g);
      by.set(r.office, e);
    }
    // tagged pieces per office (Stitch: Tagged pieces and Weight g)
    const tagged = await prisma.jewellery_stock.groupBy({ by: ['location_id'], where: { ...scope, ...(location_id && { location_id }), status: { in: ['in_stock', 'reserved'] }, tag_no: { not: null } }, _count: { _all: true } });
    const codes = new Map((await prisma.location.findMany({ where: { id: { in: tagged.map((g) => g.location_id) } }, select: { id: true, code: true } })).map((l) => [l.id, l.code]));
    const taggedBy = new Map(tagged.map((g) => [codes.get(g.location_id), g._count._all]));
    out.stock = [...by.values()].map((e) => ({ ...e, tagged: taggedBy.get(e.office) ?? 0, net_g: s(e.net_g) }));
  } else out.stock = null;
  // Orders and repairs due by tomorrow (or late), still open.
  const soon = new Date(dayRange(at).end.getTime() + 86400000);
  const party = { select: { name: true } };
  const [orders, repairs] = await Promise.all([
    has(PERMISSIONS.JEWELLERY_ORDER_VIEW)
      ? prisma.jewellery_order.findMany({ where: { ...scope, status: { notIn: ['delivered', 'cancelled'] }, expected_delivery_date: { lt: soon } }, select: { id: true, order_no: true, status: true, expected_delivery_date: true, party_jewellery_order_party_idToparty: party }, orderBy: { expected_delivery_date: 'asc' }, take: 10 })
      : null,
    has(PERMISSIONS.JEWELLERY_SALE_VIEW)
      ? prisma.jewellery_repair.findMany({ where: { ...scope, status: { notIn: ['delivered', 'cancelled'] }, due_date: { lt: soon } }, select: { id: true, repair_no: true, status: true, due_date: true, walk_in_name: true, item_description: true, party_jewellery_repair_party_idToparty: party }, orderBy: { due_date: 'asc' }, take: 10 })
      : null,
  ]);
  out.due =
    orders || repairs
      ? [
          ...(orders ?? []).map((o) => ({ kind: 'order', id: o.id, number: o.order_no, customer: o.party_jewellery_order_party_idToparty?.name ?? null, status: o.status, due: o.expected_delivery_date })),
          ...(repairs ?? []).map((r) => ({ kind: 'repair', id: r.id, number: r.repair_no, customer: r.party_jewellery_repair_party_idToparty?.name ?? r.walk_in_name, description: r.item_description, status: r.status, due: r.due_date })),
        ].sort((a, b) => new Date(a.due) - new Date(b.due))
      : null;
  return out;
}

export async function overview(user, { module, location_id, date }) {
  if (!rolesIn(user, module).length) throw forbidden('You do not work in this module.');
  if (location_id) assertOfficeAccess(user, module, location_id, 'Office');
  const at = date ? new Date(`${date}T12:00:00Z`) : new Date();
  const scope = { ...officeWhere(user, module), ...(location_id && { location_id }) };
  const perms = permissionsFor(user, module);
  const blocks = await (module === 'bullion' ? bullionOverview : jewelleryOverview)(user, perms, scope, location_id, at);
  const offices = new Map((await prisma.location.findMany({ select: { id: true, code: true, name: true } })).map((o) => [o.id, o]));
  const range = dayRange(at);
  const today = byOffice(offices, await (module === 'bullion' ? bullion : jewellery)(scope, { gte: range.start, lt: range.end }));
  return {
    date: localDate(at),
    module,
    ...blocks,
    approvals: perms.includes(PERMISSIONS.APPROVALS_VIEW) ? await approvalsBlock(user, module) : null,
    today,
  };
}

const overviewQuery = z.object({
  module: z.enum(['bullion', 'jewellery']),
  location_id: z.coerce.number().int().positive().optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD').optional(),
});

const query = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD').optional(),
  location_id: z.coerce.number().int().positive().optional(),
});

const router = Router();
router.use(signedIn);
router.get('/overview', requirePermission(PERMISSIONS.DASHBOARD_VIEW), validate({ query: overviewQuery }), async (req, res) => res.json({ data: await overview(req.user, req.valid.query) }));
router.get('/', requirePermission(PERMISSIONS.DASHBOARD_VIEW), validate({ query }), async (req, res) => res.json({ data: await dashboard(req.user, req.valid.query) }));

export default router;
