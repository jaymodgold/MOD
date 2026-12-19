// Bullion profit and losses, daily closing and audit log (B13). Limited to the offices the user
// sees. Money stays in its own currency: nothing is converted.
//
// Profit and losses, per currency, for a period:
// - trading: final sale invoices dated in the period — metal value (sub-total − fee lines) minus
//   the cost of the stock pieces sold. A sale with a piece of unknown cost (or in another
//   currency), or still provisional, is "not yet valued" and only counted in `unvalued`.
// - fees: fee lines of non-cancelled invoices with metal (income; refinery fee invoices are not).
// - swap: approved swap charges by swap date (positive = the party owes us). Net-position charges
//   have no invoice and so no office: they count only for users of all offices, with no office
//   filter.
// - commission: agent commission of final invoices (expense, in the invoice's currency).
// - refining fees: fee invoices linked to refining jobs completed in the period (expense).
// - weight loss: loss fine g of jobs completed in the period × their inputs' cost per fine g.
import { prisma } from '../../../config/prisma.js';
import { assertOfficeAccess, officeForNew, officeWhere } from '../../../permissions/scope.js';
import { D } from '../../../utils/weights.js';
import { placesOf } from '../../../utils/places.js';

const MODULE = 'bullion';
const s = (v) => (v == null ? null : D(v).toString());
const between = (from, to) => (from || to ? { ...(from && { gte: from }), ...(to && { lte: to }) } : undefined);
export const PL_LINES = ['trading', 'fees', 'swap', 'commission', 'refining_fees', 'weight_loss'];

function scope(user, location_id) {
  if (location_id) assertOfficeAccess(user, MODULE, location_id, 'Office');
  return { ...officeWhere(user, MODULE), ...(location_id && { location_id }) };
}
const allOffices = (user, location_id) => !location_id && !('location_id' in officeWhere(user, MODULE));
const month = (d) => d.toISOString().slice(0, 7);

// ---------------------------------------------------------------------------------------------
// Profit and losses

export async function profitLoss(user, { from, to, location_id }) {
  const where = scope(user, location_id);
  const byCur = new Map(); // currency -> { lines, months: Map(month -> lines) }
  const blank = () => Object.fromEntries([...PL_LINES, 'net'].map((k) => [k, D(0)]));
  const add = (cur, at, line, amount) => {
    if (!cur || amount == null) return;
    const e = byCur.get(cur) ?? { lines: blank(), months: new Map(), unvalued: { invoices: 0, fine_g: D(0) } };
    const m = e.months.get(month(at)) ?? blank();
    for (const x of [e.lines, m]) {
      x[line] = x[line].plus(amount);
      x.net = x.net.plus(amount);
    }
    e.months.set(month(at), m);
    byCur.set(cur, e);
  };
  const unvalued = (cur, fine) => {
    const e = byCur.get(cur) ?? { lines: blank(), months: new Map(), unvalued: { invoices: 0, fine_g: D(0) } };
    e.unvalued.invoices += 1;
    e.unvalued.fine_g = e.unvalued.fine_g.plus(fine ?? 0);
    byCur.set(cur, e);
  };

  // Trading and fees.
  const invoices = await prisma.bullion_invoice.findMany({
    where: { ...where, invoice_date: between(from, to), status: { not: 'cancelled' }, metal: { not: null } },
    select: {
      invoice_type: true, invoice_date: true, currency_code: true, status: true, sub_total: true, total_amount: true, total_fine_weight_g: true, commission_amount: true,
      bullion_invoice_item: { select: { line_type: true, amount: true, inventory_id: true, bullion_inventory: { select: { cost_amount: true, cost_currency_code: true } } } },
    },
  });
  for (const inv of invoices) {
    const fees = inv.bullion_invoice_item.filter((l) => l.line_type === 'service').reduce((t, l) => t.plus(l.amount ?? 0), D(0));
    if (!fees.isZero()) add(inv.currency_code, inv.invoice_date, 'fees', fees);
    // The commission amount is in the invoice's currency (the ledger posts it there too), whatever currency the agent's own rate is in.
    if (inv.status === 'final' && inv.commission_amount != null) add(inv.currency_code, inv.invoice_date, 'commission', D(inv.commission_amount).neg());
    if (inv.invoice_type !== 'sale') continue;
    const metalLines = inv.bullion_invoice_item.filter((l) => l.line_type !== 'service');
    const costKnown = metalLines.length > 0 && metalLines.every((l) => l.bullion_inventory?.cost_amount != null && l.bullion_inventory.cost_currency_code === inv.currency_code);
    if (inv.status !== 'final' || inv.sub_total == null || !costKnown) {
      unvalued(inv.currency_code, inv.total_fine_weight_g);
      continue;
    }
    const cost = metalLines.reduce((t, l) => t.plus(l.bullion_inventory.cost_amount), D(0));
    // The sale's money for the metal after the header's discount and other charges (total less the fees added to it).
    add(inv.currency_code, inv.invoice_date, 'trading', D(inv.total_amount).minus(fees).minus(cost));
  }

  // Swap charges.
  const all = allOffices(user, location_id);
  const charges = await prisma.bullion_swap_charge.findMany({
    where: { status: 'approved', swap_date: between(from, to), OR: [{ bullion_invoice: { is: where } }, ...(all ? [{ invoice_id: null }] : [])] },
    select: { swap_date: true, amount: true, currency_code: true },
  });
  for (const c of charges) add(c.currency_code, c.swap_date, 'swap', c.amount);

  // Refining: fees and weight loss of jobs completed in the period.
  const jobs = await prisma.bullion_process.findMany({
    where: { ...where, status: 'completed', completed_at: between(from, to) },
    select: {
      completed_at: true, loss_fine_weight_g: true, input_fine_weight_g: true,
      bullion_invoice: { select: { total_amount: true, currency_code: true, status: true } },
      bullion_process_input: { select: { bullion_inventory: { select: { cost_amount: true, cost_currency_code: true } } } },
    },
  });
  for (const j of jobs) {
    const fee = j.bullion_invoice;
    if (fee && fee.status !== 'cancelled' && fee.total_amount != null) add(fee.currency_code, j.completed_at, 'refining_fees', D(fee.total_amount).abs().neg());
    const ins = j.bullion_process_input.map((i) => i.bullion_inventory);
    const curs = new Set(ins.map((i) => i.cost_currency_code));
    if (j.loss_fine_weight_g == null || !ins.length || curs.size !== 1 || ins.some((i) => i.cost_amount == null) || !D(j.input_fine_weight_g ?? 0).gt(0)) continue;
    const perG = ins.reduce((t, i) => t.plus(i.cost_amount), D(0)).div(j.input_fine_weight_g);
    add([...curs][0], j.completed_at, 'weight_loss', D(j.loss_fine_weight_g).mul(perG).toDecimalPlaces(await placesOf(prisma, [...curs][0])).neg());
  }

  const out = (x) => Object.fromEntries(Object.entries(x).map(([k, v]) => [k, s(v.toDecimalPlaces(2))]));
  const currencies = [...byCur.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, e]) => ({
      currency,
      lines: out(e.lines),
      months: [...e.months.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([m, x]) => ({ month: m, ...out(x) })),
      unvalued: { invoices: e.unvalued.invoices, fine_g: s(e.unvalued.fine_g) },
    }));
  // Flat rows (CSV): one per currency and month.
  const rows = currencies.flatMap((c) => c.months.map((m) => ({ currency: c.currency, ...m })));
  return { currencies, rows };
}
export const plColumns = [['currency', 'Currency'], ['month', 'Month'], ...PL_LINES.map((k) => [k, k.replace('_', ' ')]), ['net', 'Net result']];

// ---------------------------------------------------------------------------------------------
// Daily closing: one office, one day

const IN = ['opening', 'in', 'process_in', 'sale_return', 'payment_in', 'delivery_return'];
const OUT = ['process_out', 'sale_out', 'payment_out', 'return_out'];

export async function dailyClosing(user, { location_id, date }) {
  // Default: the user's own office (all-office users with no office must choose one).
  const office = officeForNew(user, MODULE, location_id ?? user.location_id ?? undefined);
  const start = new Date(date);
  const end = new Date(start.getTime() + 24 * 3600 * 1000 - 1);
  const loc = await prisma.location.findUnique({ where: { id: office }, select: { id: true, code: true, name: true } });

  // Cash and bank.
  const accounts = await prisma.bullion_account.findMany({ where: { location_id: office, is_active: true }, orderBy: { id: 'asc' } });
  const pays = await prisma.bullion_payment.findMany({ where: { account_id: { in: accounts.map((a) => a.id) }, status: 'approved', paid_at: { lte: end } }, select: { account_id: true, direction: true, amount: true, paid_at: true } });
  const cash = accounts.map((a) => {
    let opening = D(a.opening_balance ?? 0);
    let moneyIn = D(0);
    let moneyOut = D(0);
    for (const p of pays.filter((x) => x.account_id === a.id)) {
      const amt = D(p.amount ?? 0);
      if (p.paid_at < start) opening = p.direction === 'in' ? opening.plus(amt) : opening.minus(amt);
      else if (p.direction === 'in') moneyIn = moneyIn.plus(amt);
      else moneyOut = moneyOut.plus(amt);
    }
    return { account_id: a.id, account: a.name, account_type: a.account_type, currency: a.currency_code, opening: s(opening), money_in: s(moneyIn), money_out: s(moneyOut), closing: s(opening.plus(moneyIn).minus(moneyOut)) };
  });

  // Invoices of the day.
  const inv = await prisma.bullion_invoice.findMany({ where: { location_id: office, invoice_date: { gte: start, lte: end }, status: { not: 'cancelled' } }, select: { invoice_type: true, currency_code: true, total_fine_weight_g: true, total_amount: true, paid_amount: true, status: true } });
  const invMap = new Map();
  for (const i of inv) {
    const k = `${i.invoice_type}|${i.currency_code}`;
    const e = invMap.get(k) ?? { invoice_type: i.invoice_type, currency: i.currency_code, invoices: 0, provisional: 0, fine_g: D(0), amount: D(0), paid: D(0) };
    e.invoices += 1;
    if (i.status === 'provisional') e.provisional += 1;
    e.fine_g = e.fine_g.plus(i.total_fine_weight_g ?? 0);
    e.amount = e.amount.plus(i.total_amount ?? 0);
    e.paid = e.paid.plus(i.paid_amount ?? 0);
    invMap.set(k, e);
  }
  const invoices = [...invMap.values()].map((e) => ({ ...e, fine_g: s(e.fine_g), amount: s(e.amount), paid: s(e.paid) }));

  // Metal moved that day (net g) and stock now.
  const moves = await prisma.bullion_inventory_movement.findMany({
    where: {
      status: 'completed',
      OR: [
        { moved_at: { gte: start, lte: end }, movement_type: { in: [...IN, ...OUT, 'adjust'] }, OR: [{ from_location_id: office }, { to_location_id: office }] },
        { movement_type: 'transfer', from_location_id: office, moved_at: { gte: start, lte: end } },
        { movement_type: 'transfer', to_location_id: office, received_at: { gte: start, lte: end } },
      ],
    },
    select: { movement_type: true, weight_g: true, received_weight_g: true, from_location_id: true, to_location_id: true, bullion_inventory: { select: { metal: true } } },
  });
  const metal = {};
  const bump = (m, k, v) => {
    metal[m] ??= { in_g: D(0), out_g: D(0), adjust_g: D(0) };
    metal[m][k] = metal[m][k].plus(v ?? 0);
  };
  for (const m of moves) {
    const x = m.bullion_inventory.metal;
    if (m.movement_type === 'adjust') bump(x, 'adjust_g', m.weight_g);
    else if (m.movement_type === 'transfer') bump(x, m.to_location_id === office ? 'in_g' : 'out_g', m.to_location_id === office ? (m.received_weight_g ?? m.weight_g) : m.weight_g);
    else if (IN.includes(m.movement_type)) bump(x, 'in_g', m.weight_g);
    else bump(x, 'out_g', D(m.weight_g ?? 0).abs());
  }
  const stockNow = await prisma.bullion_inventory.groupBy({ by: ['metal'], where: { location_id: office, status: { in: ['in_stock', 'in_transit', 'in_process'] } }, _sum: { fine_weight_g: true }, _count: { _all: true } });
  const metals = [...new Set([...Object.keys(metal), ...stockNow.map((r) => r.metal)])].sort().map((m) => {
    const now = stockNow.find((r) => r.metal === m);
    return { metal: m, in_g: s(metal[m]?.in_g ?? 0), out_g: s(metal[m]?.out_g ?? 0), adjust_g: s(metal[m]?.adjust_g ?? 0), pieces_now: now?._count._all ?? 0, fine_now_g: s(now?._sum.fine_weight_g ?? 0) };
  });

  const waiting = await prisma.approval_request.count({ where: { module: MODULE, location_id: office, status: 'pending' } });
  return { office: loc, date: start, cash, invoices, metals, waiting_approvals: waiting, rows: cash };
}
export const closingColumns = [['account', 'Account'], ['currency', 'Currency'], ['opening', 'Opening'], ['money_in', 'In'], ['money_out', 'Out'], ['closing', 'Closing']];

// ---------------------------------------------------------------------------------------------
// Audit log

const NUMBER_KEYS = ['invoice_no', 'payment_no', 'fixing_no', 'reception_no', 'process_no', 'stock_code', 'party_code', 'agent_code', 'lot_no', 'username'];

export async function auditLog(user, { from, to, user_id, table_name, action, page, page_size }) {
  const scopeW = officeWhere(user, MODULE);
  const where = {
    created_at: between(from, to),
    ...(table_name && { table_name }),
    ...(action && { action }),
    ...(user_id && { user_id }),
    ...('location_id' in scopeW && { user: { location_id: scopeW.location_id } }),
  };
  const [total, rows] = await prisma.$transaction([
    prisma.audit_log.count({ where }),
    prisma.audit_log.findMany({
      where,
      orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * page_size,
      take: page_size,
      select: { id: true, action: true, table_name: true, record_id: true, changes: true, created_at: true, user: { select: { id: true, username: true, first_name: true, last_name: true, location_user_location_idTolocation: { select: { code: true } } } } },
    }),
  ]);
  const data = rows.map(({ id, user: u, changes, ...r }) => {
    const number = changes && typeof changes === 'object' ? NUMBER_KEYS.map((k) => changes[k]).find((v) => typeof v === 'string') ?? null : null;
    return { id: id.toString(), ...r, number, changes, user: u ? { id: u.id, name: [u.first_name, u.last_name].filter(Boolean).join(' ') || u.username, office: u.location_user_location_idTolocation?.code ?? null } : null };
  });
  return { total, page, page_size, data };
}

/** Distinct table names, actions and users (of the user's offices), for the filters. */
export async function auditFacets(user) {
  const scopeW = officeWhere(user, MODULE);
  const [tables, actions, users] = await Promise.all([
    prisma.audit_log.findMany({ distinct: ['table_name'], select: { table_name: true }, orderBy: { table_name: 'asc' } }),
    prisma.audit_log.findMany({ distinct: ['action'], select: { action: true }, orderBy: { action: 'asc' } }),
    prisma.user.findMany({ where: { audit_log: { some: {} }, ...('location_id' in scopeW && { location_id: scopeW.location_id }) }, select: { id: true, username: true, first_name: true, last_name: true }, orderBy: { first_name: 'asc' } }),
  ]);
  return {
    tables: tables.map((t) => t.table_name),
    actions: actions.map((x) => x.action),
    users: users.map((u) => ({ id: u.id, name: [u.first_name, u.last_name].filter(Boolean).join(' ') || u.username })),
  };
}
