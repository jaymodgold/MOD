import { prisma } from '../../../config/prisma.js';
import { writeAudit } from '../../../utils/audit.js';
import { badRequest, conflict } from '../../../utils/errors.js';
import { dayRange, localDate } from '../../../utils/time.js';
import { ratePerGram, ratePerGramOfWeight } from '../../../utils/weights.js';
import { assertCurrency } from '../../shared/currencies/currencies.service.js';

/*
 * Bullion metal rates. Rows are never changed or deleted: a wrong rate is fixed by adding a
 * newer one. An office rate overrides the company rate (location_id empty); a company rate
 * applies only to offices that use the same currency.
 */

const select = {
  id: true,
  metal: true,
  location_id: true,
  currency_code: true,
  rate_unit: true,
  weight_type_id: true,
  rate_weight_g: true,
  weight_type: { select: { id: true, name: true } },
  rate_session: true,
  buy_rate: true,
  sell_rate: true,
  effective_at: true,
  created_at: true,
  location: { select: { id: true, code: true, name: true } },
  user_bullion_metal_rate_created_byTouser: { select: { id: true, first_name: true, last_name: true } },
};

// A rate quoted for a weight type is divided by that weight's grams (copied onto the rate); an older
// rate uses its unit.
const perGram = (rate, row) => (row.rate_weight_g != null ? ratePerGramOfWeight(rate, row.rate_weight_g) : ratePerGram(rate, row.rate_unit));

function present(row) {
  if (!row) return null;
  const { user_bullion_metal_rate_created_byTouser: created_by, ...rest } = row;
  return {
    ...rest,
    created_by,
    scope: row.location_id ? 'office' : 'company',
    rate_weight_g: row.rate_weight_g == null ? null : String(row.rate_weight_g),
    buy_per_gram: perGram(row.buy_rate, row).toString(),
    sell_per_gram: perGram(row.sell_rate, row).toString(),
  };
}

async function checkRate(tx, r) {
  await assertCurrency(tx, r.currency_code);
  if (r.weight_type_id) {
    const w = await tx.weight_type.findUnique({ where: { id: r.weight_type_id } });
    if (!w) throw badRequest('BAD_REFERENCE', 'Weight type not found.');
    if (!w.is_active) throw badRequest('WEIGHT_TYPE_INACTIVE', `Weight type ${w.name} is not active.`);
    r.rate_weight_g = w.weight_g;
    r.rate_unit = 'gram'; // the weight type replaces the unit
  } else if (r.rate_unit === 'ounce') {
    // An ounce rate takes the grams of the weight type marked as the ounce and keeps them on the rate.
    const oz = await tx.weight_type.findFirst({ where: { is_ounce: true, is_active: true } });
    if (oz) {
      r.weight_type_id = oz.id;
      r.rate_weight_g = oz.weight_g;
      r.rate_unit = 'gram';
    } else r.weight_type_id = null;
  } else {
    r.weight_type_id = null;
  }
  if (r.location_id) {
    const office = await tx.location.findUnique({ where: { id: r.location_id }, select: { is_active: true, currency_code: true, code: true } });
    if (!office) throw badRequest('BAD_REFERENCE', 'Office not found.');
    if (!office.is_active) throw badRequest('OFFICE_INACTIVE', `Office ${office.code} is not active.`);
    if (office.currency_code !== r.currency_code) {
      throw badRequest('RATE_CURRENCY', `Office ${office.code} uses ${office.currency_code}; its rate must be in ${office.currency_code}.`);
    }
  }
}

export async function createMany(actor, rates) {
  const now = new Date();
  const ids = await prisma.$transaction(async (tx) => {
    const out = [];
    for (const r of rates) {
      const data = { ...r, location_id: r.location_id ?? null, effective_at: r.effective_at ?? now };
      await checkRate(tx, data);
      let row;
      try {
        row = await tx.bullion_metal_rate.create({ data: { ...data, created_by: actor.id, updated_by: actor.id } });
      } catch (err) {
        if (err.code === 'P2002' || /uq_bullion_metal_rate_slot/.test(err.message)) {
          throw conflict('RATE_EXISTS', 'A rate for this metal, place, currency, session and time already exists.');
        }
        throw err;
      }
      await writeAudit(tx, { userId: actor.id, action: 'create', tableName: 'bullion_metal_rate', recordId: row.id, changes: data });
      out.push(row.id);
    }
    return out;
  });
  const rows = await prisma.bullion_metal_rate.findMany({ where: { id: { in: ids } }, select, orderBy: { id: 'asc' } });
  return rows.map(present);
}

export async function list({ metal, location_id, currency_code, rate_session, from, to, page, page_size }) {
  const where = {
    ...(metal && { metal }),
    ...(location_id === 'company' ? { location_id: null } : location_id ? { location_id } : {}),
    ...(currency_code && { currency_code }),
    ...(rate_session && { rate_session }),
    ...((from || to) && { effective_at: { ...(from && { gte: from }), ...(to && { lte: to }) } }),
  };
  const [total, rows] = await prisma.$transaction([
    prisma.bullion_metal_rate.count({ where }),
    prisma.bullion_metal_rate.findMany({
      where,
      select,
      orderBy: [{ effective_at: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * page_size,
      take: page_size,
    }),
  ]);
  return { total, page, page_size, data: rows.map(present) };
}

async function newest(db, where) {
  return db.bullion_metal_rate.findFirst({ where, select, orderBy: [{ effective_at: 'desc' }, { id: 'desc' }] });
}

/**
 * The rate a document gets by default: the newest rate entered on the same business day up to
 * `at`, the office's own rate first, then the company rate in the office's currency.
 * Nothing that day → rate null (the user types one), unless fallbackToLatest (used by swap:
 * "if a day has no rate, use the latest rate of the same session").
 */
export async function lookup({ metal, location_id, currency_code, at = new Date(), rate_session, fallbackToLatest = false }, db = prisma) {
  let currency = currency_code;
  if (location_id) {
    const office = await db.location.findUnique({ where: { id: location_id }, select: { currency_code: true } });
    if (!office) throw badRequest('BAD_REFERENCE', 'Office not found.');
    currency = office.currency_code;
  }
  const { start } = dayRange(at);
  const places = location_id ? [{ location_id }, { location_id: null }] : [{ location_id: null }];

  // Per session: the office's own rate, else the company rate of that session.
  const forSession = async (session, effective_at) => {
    for (const place of places) {
      const row = await newest(db, { metal, currency_code: currency, rate_session: session, ...place, effective_at });
      if (row) return row;
    }
    return null;
  };
  // No session asked: take the newer of the AM and PM results.
  const pick = async (effective_at) => {
    const rows = await Promise.all((rate_session ? [rate_session] : ['am', 'pm']).map((s) => forSession(s, effective_at)));
    return rows.filter(Boolean).sort((a, b) => b.effective_at - a.effective_at || b.id - a.id)[0] ?? null;
  };

  let row = await pick({ gte: start, lte: at });
  let fallback = false;
  if (!row && fallbackToLatest) {
    row = await pick({ lte: at });
    fallback = Boolean(row);
  }
  return { metal, currency_code: currency, day: localDate(at), rate: present(row), from_earlier_day: fallback };
}

/**
 * Today's rates for one office (or the company, in the base currency), for the rate sheet and
 * the dashboard. AM and PM are both required every day: `missing` lists each metal and session
 * with no rate yet today (office or company), so the dashboard can warn.
 */
export async function current({ location_id }, now = new Date()) {
  let where = { location_id };
  if (!location_id) {
    const base = await prisma.currency.findFirst({ where: { is_base: true }, select: { code: true } });
    if (!base) throw badRequest('NO_BASE_CURRENCY', 'Add the base currency first.');
    where = { currency_code: base.code };
  }
  const out = { day: localDate(now), location_id: location_id ?? null, missing: [] };
  for (const metal of ['gold', 'silver']) {
    const sessions = {};
    for (const rate_session of ['am', 'pm']) {
      sessions[rate_session] = (await lookup({ metal, ...where, at: now, rate_session })).rate;
      if (!sessions[rate_session]) out.missing.push({ metal, rate_session });
    }
    out[metal] = { latest: (await lookup({ metal, ...where, at: now })).rate, ...sessions };
  }
  return out;
}
