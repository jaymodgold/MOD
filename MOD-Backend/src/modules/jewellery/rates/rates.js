// Jewellery rates per karat (A10.1): validation, service and routes in one small module.
// A rate row names its karat (purity name + %), e.g. 18K / 75. Rows are never changed: a newer row
// replaces an older one. The active sheet of an office = for each metal and karat, the newest
// office row, else the newest company row in the office's currency.
// Admin enters company and office rates; the Sales Manager enters its own office's. No approval.
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../../config/prisma.js';
import { signedIn } from '../../../middlewares/auth.js';
import { requirePermission } from '../../../middlewares/permission.js';
import { validate } from '../../../middlewares/validate.js';
import { isAdmin, PERMISSIONS } from '../../../permissions/permissions.js';
import { assertOfficeAccess, officeWhere } from '../../../permissions/scope.js';
import { writeAudit } from '../../../utils/audit.js';
import { badRequest, forbidden } from '../../../utils/errors.js';
import { currencyCode, decimal, paging } from '../../../utils/validation.js';
import { assertCurrency } from '../../shared/currencies/currencies.service.js';

const MODULE = 'jewellery';
const TABLE = 'jewellery_metal_rate';

// ---------------------------------------------------------------------------------------------
// Validation

const id = z.coerce.number().int().positive();
const perGram = decimal({ places: 4 }).refine((v) => Number(v) > 0, 'More than 0.').nullish();
const rate = z
  .object({
    metal: z.enum(['gold', 'silver']),
    purity_name: z.string().trim().toUpperCase().min(1).max(20), // e.g. 18K, 22K, 925
    purity_pct: decimal({ places: 3 }).refine((v) => Number(v) > 0 && Number(v) <= 100, 'Between 0 and 100.'),
    location_id: id.nullish(), // empty: company rate (Admin only)
    currency_code: currencyCode.optional(), // default: the office's currency (company: base)
    sell_rate_per_g: perGram, // retail
    wholesale_rate_per_g: perGram,
    old_gold_buy_rate_per_g: perGram,
    exchange_value_per_g: perGram, // old gold taken in exchange
    effective_at: z.coerce.date().optional(),
  })
  .refine((r) => r.sell_rate_per_g || r.wholesale_rate_per_g || r.old_gold_buy_rate_per_g || r.exchange_value_per_g, {
    message: 'Enter at least one rate.',
    path: ['sell_rate_per_g'],
  });
const sheetBody = z.object({ rates: z.array(rate).min(1).max(100) });
const listQuery = z.object({
  metal: z.enum(['gold', 'silver']).optional(),
  purity_name: z.string().trim().toUpperCase().optional(),
  location_id: z.union([z.literal('company'), id]).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  ...paging,
});
// at: the sheet in force then (tag price date); currency_code: a company sheet in another currency than the base
const currentQuery = z.object({ location_id: id.optional(), metal: z.enum(['gold', 'silver']).optional(), at: z.coerce.date().optional(), currency_code: currencyCode.optional() });

// ---------------------------------------------------------------------------------------------
// Service

const select = {
  id: true,
  metal: true,
  purity_name: true,
  purity_pct: true,
  location_id: true,
  currency_code: true,
  sell_rate_per_g: true,
  wholesale_rate_per_g: true,
  old_gold_buy_rate_per_g: true,
  exchange_value_per_g: true,
  effective_at: true,
  created_at: true,
  location: { select: { id: true, code: true, name: true } },
  user_jewellery_metal_rate_created_byTouser: { select: { id: true, first_name: true, last_name: true } },
};
const present = (r) => {
  if (!r) return r;
  const { user_jewellery_metal_rate_created_byTouser: created_by, ...rest } = r;
  return { ...rest, created_by, scope: r.location_id ? 'office' : 'company' };
};

async function baseCurrency(db) {
  return (await db.currency.findFirst({ where: { is_base: true }, select: { code: true } }))?.code;
}

export async function createSheet(user, rates) {
  const now = new Date();
  const ids = await prisma.$transaction(async (tx) => {
    const out = [];
    for (const r of rates) {
      let currency = r.currency_code;
      if (r.location_id) {
        assertOfficeAccess(user, MODULE, r.location_id, 'Office');
        const office = await tx.location.findUnique({ where: { id: r.location_id }, select: { is_active: true, currency_code: true, code: true } });
        if (!office) throw badRequest('BAD_REFERENCE', 'Office not found.');
        if (!office.is_active) throw badRequest('OFFICE_INACTIVE', `Office ${office.code} is not active.`);
        currency ??= office.currency_code;
        if (currency !== office.currency_code) throw badRequest('RATE_CURRENCY', `Office ${office.code} uses ${office.currency_code}; its rate must be in ${office.currency_code}.`);
      } else {
        if (!isAdmin(user)) throw forbidden('Only Admin enters company rates; choose your office.');
        currency ??= await baseCurrency(tx);
      }
      await assertCurrency(tx, currency);
      const data = { ...r, location_id: r.location_id ?? null, currency_code: currency, effective_at: r.effective_at ?? now };
      const row = await tx.jewellery_metal_rate.create({ data: { ...data, created_by: user.id, updated_by: user.id } });
      await writeAudit(tx, { userId: user.id, action: 'create', tableName: TABLE, recordId: row.id, changes: data });
      out.push(row.id);
    }
    return out;
  });
  const rows = await prisma.jewellery_metal_rate.findMany({ where: { id: { in: ids } }, select, orderBy: { id: 'asc' } });
  return rows.map(present);
}

export async function list(user, { metal, purity_name, location_id, from, to, page, page_size }) {
  const where = {
    ...(metal && { metal }),
    ...(purity_name && { purity_name }),
    ...(location_id === 'company' ? { location_id: null } : location_id ? { location_id } : {}),
    ...((from || to) && { effective_at: { ...(from && { gte: from }), ...(to && { lte: to }) } }),
  };
  const scope = officeWhere(user, MODULE);
  if ('location_id' in scope) where.OR = [{ location_id: null }, scope];
  const [total, rows] = await prisma.$transaction([
    prisma.jewellery_metal_rate.count({ where }),
    prisma.jewellery_metal_rate.findMany({ where, select, orderBy: [{ effective_at: 'desc' }, { id: 'desc' }], skip: (page - 1) * page_size, take: page_size }),
  ]);
  return { total, page, page_size, data: rows.map(present) };
}

/**
 * The active rate sheet at `at`: one row per metal and karat (office row first, then the company
 * row in the office's currency). No office: the company sheet in the base currency.
 */
export async function current({ location_id, metal, at = new Date(), currency_code }, db = prisma) {
  let currency;
  if (location_id) {
    const office = await db.location.findUnique({ where: { id: location_id }, select: { currency_code: true } });
    if (!office) throw badRequest('BAD_REFERENCE', 'Office not found.');
    currency = office.currency_code;
  } else {
    currency = currency_code ?? (await baseCurrency(db));
  }
  const rows = await db.jewellery_metal_rate.findMany({
    where: {
      ...(metal && { metal }),
      currency_code: currency,
      effective_at: { lte: at },
      OR: [{ location_id: null }, ...(location_id ? [{ location_id }] : [])],
    },
    select,
    orderBy: [{ effective_at: 'desc' }, { id: 'desc' }],
  });
  const sheet = new Map();
  for (const r of rows) {
    const key = `${r.metal}|${r.purity_name}`;
    const have = sheet.get(key);
    if (!have || (have.location_id === null && r.location_id !== null)) sheet.set(key, r);
  }
  const data = [...sheet.values()].map(present).sort((a, b) => a.metal.localeCompare(b.metal) || Number(b.purity_pct) - Number(a.purity_pct));
  return { location_id: location_id ?? null, currency_code: currency, data };
}

/** The active rate of one karat (used by stock, sales and old gold), or null. */
export async function rateFor({ location_id, metal, purity_name, at }, db = prisma) {
  const { data } = await current({ location_id, metal, at }, db);
  return data.find((r) => r.purity_name === purity_name) ?? null;
}

// ---------------------------------------------------------------------------------------------
// Routes

const router = Router();
router.use(signedIn);
const view = requirePermission(PERMISSIONS.JEWELLERY_RATES_VIEW, MODULE);
const manage = requirePermission(PERMISSIONS.JEWELLERY_RATES_MANAGE, MODULE);

router.get('/', view, validate({ query: listQuery }), async (req, res) => res.json(await list(req.user, req.valid.query)));
router.get('/current', view, validate({ query: currentQuery }), async (req, res) => {
  const { location_id } = req.valid.query;
  if (location_id) assertOfficeAccess(req.user, MODULE, location_id, 'Office');
  res.json({ data: await current(req.valid.query) });
});
router.post('/', manage, validate({ body: sheetBody }), async (req, res) => res.status(201).json({ data: await createSheet(req.user, req.valid.body.rates) }));

export default router;
