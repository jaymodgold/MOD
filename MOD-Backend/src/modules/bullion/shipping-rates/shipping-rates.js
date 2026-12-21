// Shipping charge per gram (B33, 2026-12-21). Each office has a default rate per gram (no party), and a bullion
// supplier/customer can have its own rate for an office, which wins. The rate is in the office's own currency
// (CFA for BKO): the currency is never typed. The invoice screen asks /suggest for the charge of an invoice
// (gross grams x rate, rounded to the currency's decimals) and shows it; nothing is added by itself.
// Kept by Accounts, Finance Manager and Admin, no approval; every change is in the audit log.
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../../config/prisma.js';
import { signedIn } from '../../../middlewares/auth.js';
import { requirePermission } from '../../../middlewares/permission.js';
import { validate } from '../../../middlewares/validate.js';
import { PERMISSIONS } from '../../../permissions/permissions.js';
import { assertOfficeAccess, officeWhere } from '../../../permissions/scope.js';
import { diff, writeAudit } from '../../../utils/audit.js';
import { badRequest, conflict, notFound } from '../../../utils/errors.js';
import { placesOf } from '../../../utils/places.js';
import { decimal, idParams, paging } from '../../../utils/validation.js';
import { D } from '../../../utils/weights.js';

const MODULE = 'bullion';
const TABLE = 'bullion_shipping_rate';
const s = (v) => (v == null ? null : String(v));
const id = z.coerce.number().int().positive();
const rate = decimal({ places: 8 }).refine((v) => Number(v) > 0, 'Must be more than 0.');

export const createBody = z.object({ location_id: id, party_id: id.nullish(), rate_per_g: rate });
export const updateBody = z.object({ rate_per_g: rate, is_active: z.boolean() }).partial();
const listQuery = z.object({ location_id: id.optional(), party_id: id.optional(), scope: z.enum(['default', 'party']).optional(), ...paging });
const suggestQuery = z.object({ location_id: id, party_id: id.optional(), gross_g: decimal({ places: 3 }).optional() });

// The table has no Prisma relations (plain ids), so the office and the supplier/customer are read here.
async function withNames(rows, db = prisma) {
  const offices = await db.location.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.location_id))] } }, select: { id: true, code: true, name: true, currency_code: true } });
  const parties = await db.party.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.party_id).filter(Boolean))] } }, select: { id: true, party_code: true, name: true } });
  return rows.map((r) => {
    const location = offices.find((o) => o.id === r.location_id);
    return { ...r, rate_per_g: s(r.rate_per_g), currency_code: location.currency_code, location, party: parties.find((p) => p.id === r.party_id) ?? null };
  });
}
const rowSelect = { id: true, location_id: true, party_id: true, rate_per_g: true, is_active: true, created_at: true, updated_at: true };

async function checkOffice(tx, user, locationId) {
  const office = await tx.location.findUnique({ where: { id: locationId }, select: { id: true, is_active: true, code: true, currency_code: true } });
  if (!office) throw badRequest('BAD_REFERENCE', 'Office not found.');
  if (!office.is_active) throw badRequest('OFFICE_INACTIVE', `Office ${office.code} is not active.`);
  assertOfficeAccess(user, MODULE, locationId, 'Shipping rate');
  return office;
}

async function checkParty(tx, partyId) {
  const p = await tx.party.findUnique({ where: { id: partyId }, select: { name: true, is_active: true, approval_status: true } });
  if (!p) throw badRequest('BAD_REFERENCE', 'Supplier/customer not found.');
  if (!p.is_active || p.approval_status === 'rejected') throw badRequest('PARTY_INACTIVE', `${p.name} is not active.`);
}

export async function list(user, { location_id, party_id, scope, page, page_size }) {
  const where = {
    ...(location_id && { location_id }),
    ...(party_id && { party_id }),
    ...(scope === 'default' && { party_id: null }),
    ...(scope === 'party' && { party_id: { not: null } }),
  };
  const offices = officeWhere(user, MODULE);
  if (offices.location_id) where.location_id = location_id && location_id !== offices.location_id ? -1 : offices.location_id;
  const [total, rows] = await prisma.$transaction([
    prisma.bullion_shipping_rate.count({ where }),
    prisma.bullion_shipping_rate.findMany({ where, select: rowSelect, orderBy: [{ location_id: 'asc' }, { party_id: { sort: 'asc', nulls: 'first' } }, { id: 'asc' }], skip: (page - 1) * page_size, take: page_size }),
  ]);
  return { total, page, page_size, data: await withNames(rows) };
}

export async function get(user, rowId) {
  const row = await prisma.bullion_shipping_rate.findUnique({ where: { id: rowId }, select: rowSelect });
  if (!row) throw notFound('Shipping rate not found.');
  assertOfficeAccess(user, MODULE, row.location_id, 'Shipping rate');
  return (await withNames([row]))[0];
}

export async function create(user, body) {
  const rowId = await prisma.$transaction(async (tx) => {
    await checkOffice(tx, user, body.location_id);
    const party_id = body.party_id ?? null;
    if (party_id) await checkParty(tx, party_id);
    // NULL party is "the office's default": the unique key does not see two NULLs as equal, so it is checked here.
    if (await tx.bullion_shipping_rate.findFirst({ where: { location_id: body.location_id, party_id }, select: { id: true } })) {
      throw conflict('RATE_EXISTS', party_id ? 'This supplier/customer already has a shipping rate for this office.' : 'This office already has a default shipping rate.');
    }
    const row = await tx.bullion_shipping_rate.create({ data: { location_id: body.location_id, party_id, rate_per_g: body.rate_per_g, created_by: user.id, updated_by: user.id } });
    await writeAudit(tx, { userId: user.id, action: 'create', tableName: TABLE, recordId: row.id, changes: { location_id: body.location_id, party_id, rate_per_g: body.rate_per_g } });
    return row.id;
  });
  return get(user, rowId);
}

export async function update(user, rowId, body) {
  await prisma.$transaction(async (tx) => {
    const before = await tx.bullion_shipping_rate.findUnique({ where: { id: rowId } });
    if (!before) throw notFound('Shipping rate not found.');
    assertOfficeAccess(user, MODULE, before.location_id, 'Shipping rate');
    const changes = diff({ ...before, rate_per_g: s(before.rate_per_g) }, body);
    if (!Object.keys(changes).length) return;
    await tx.bullion_shipping_rate.update({ where: { id: rowId }, data: { ...body, updated_at: new Date(), updated_by: user.id } });
    await writeAudit(tx, { userId: user.id, action: 'update', tableName: TABLE, recordId: rowId, changes });
  });
  return get(user, rowId);
}

export async function remove(user, rowId) {
  await prisma.$transaction(async (tx) => {
    const before = await tx.bullion_shipping_rate.findUnique({ where: { id: rowId } });
    if (!before) throw notFound('Shipping rate not found.');
    assertOfficeAccess(user, MODULE, before.location_id, 'Shipping rate');
    await tx.bullion_shipping_rate.delete({ where: { id: rowId } });
    await writeAudit(tx, { userId: user.id, action: 'delete', tableName: TABLE, recordId: rowId, changes: { location_id: before.location_id, party_id: before.party_id, rate_per_g: s(before.rate_per_g) } });
  });
}

/**
 * The charge for an invoice of this office and supplier/customer: the party's own active rate for the office,
 * else the office's active default; in the office's currency. With `gross_g` the amount (grams x rate) is rounded to
 * that currency's decimals. No rate → everything null (the screen shows nothing).
 */
export async function suggest(user, { location_id, party_id, gross_g }, db = prisma) {
  const office = await db.location.findUnique({ where: { id: location_id }, select: { id: true, currency_code: true } });
  if (!office) throw badRequest('BAD_REFERENCE', 'Office not found.');
  assertOfficeAccess(user, MODULE, location_id, 'Shipping rate');
  let row = party_id ? await db.bullion_shipping_rate.findFirst({ where: { location_id, party_id, is_active: true } }) : null;
  const source = row ? 'party' : null;
  if (!row) row = await db.bullion_shipping_rate.findFirst({ where: { location_id, party_id: null, is_active: true } });
  const base = { currency_code: office.currency_code, rate_per_g: null, source: null, rate_id: null, gross_g: gross_g ?? null, amount: null };
  if (!row) return base;
  const places = await placesOf(db, office.currency_code);
  return {
    ...base,
    rate_per_g: s(row.rate_per_g),
    source: source ?? 'office',
    rate_id: row.id,
    amount: gross_g == null ? null : s(D(gross_g).mul(row.rate_per_g).toDecimalPlaces(places)),
  };
}

const router = Router();
router.use(signedIn);
const view = requirePermission(PERMISSIONS.BULLION_PARTY_RATE_VIEW, MODULE);
const manage = requirePermission(PERMISSIONS.BULLION_PARTY_RATE_MANAGE, MODULE);
const invoicing = requirePermission(PERMISSIONS.BULLION_INVOICE_VIEW, MODULE);

router.get('/', view, validate({ query: listQuery }), async (req, res) => res.json(await list(req.user, req.valid.query)));
router.get('/suggest', invoicing, validate({ query: suggestQuery }), async (req, res) => res.json({ data: await suggest(req.user, req.valid.query) }));
router.get('/:id', view, validate({ params: idParams }), async (req, res) => res.json({ data: await get(req.user, req.valid.params.id) }));
router.post('/', manage, validate({ body: createBody }), async (req, res) => res.status(201).json({ data: await create(req.user, req.valid.body) }));
router.patch('/:id', manage, validate({ params: idParams, body: updateBody }), async (req, res) => res.json({ data: await update(req.user, req.valid.params.id, req.valid.body) }));
router.delete('/:id', manage, validate({ params: idParams }), async (req, res) => (await remove(req.user, req.valid.params.id), res.status(204).end()));

export default router;
