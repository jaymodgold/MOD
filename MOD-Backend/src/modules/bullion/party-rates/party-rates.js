// Exchange rates assigned to a bullion supplier/customer (B23, 2026-12-17). A party can have its own
// rate for a currency (1 unit = X of the base currency) from a date; the newest rate on or before the
// document's time stays in force until a newer one is added. A party with no rate for that currency
// uses the company rate (exchange_rate: the newest rate entered the same business day). Bullion only.
// Kept by Accounts, Finance Manager and Admin, no approval. Saved payment allocations keep the rate
// they were worked out with, so editing or deleting a party rate never changes a past payment.
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../../config/prisma.js';
import { signedIn } from '../../../middlewares/auth.js';
import { requirePermission } from '../../../middlewares/permission.js';
import { validate } from '../../../middlewares/validate.js';
import { PERMISSIONS } from '../../../permissions/permissions.js';
import { diff, writeAudit } from '../../../utils/audit.js';
import { badRequest, conflict, notFound } from '../../../utils/errors.js';
import { currencyCode, decimal, idParams, paging } from '../../../utils/validation.js';
import { assertCurrency, baseCurrency, lookupRate } from '../../shared/currencies/currencies.service.js';

const MODULE = 'bullion';
const TABLE = 'bullion_party_exchange_rate';
const s = (v) => (v == null ? null : String(v));
const id = z.coerce.number().int().positive();

const fields = {
  party_id: id,
  currency_code: currencyCode,
  rate_to_base: decimal({ places: 8 }).refine((v) => Number(v) > 0, 'Must be more than 0.'),
  effective_at: z.coerce.date(),
};
export const createBody = z.object(fields);
export const updateBody = z.object(fields).omit({ party_id: true, currency_code: true }).partial();
const listQuery = z.object({ party_id: id, currency_code: currencyCode.optional(), ...paging });
const lookupQuery = z.object({ party_id: id.optional(), currency_code: currencyCode, at: z.coerce.date().optional() });

const select = {
  id: true,
  party_id: true,
  currency_code: true,
  rate_to_base: true,
  effective_at: true,
  created_at: true,
};
const present = (r) => ({ ...r, rate_to_base: s(r.rate_to_base) });

/**
 * The rate to use for a party: base currency 1; else the party's newest rate on or before `at`;
 * else the company rate of that business day. `source` says which one answered (null = no rate).
 */
export async function lookupPartyRate({ party_id, currency_code, at = new Date() }, db = prisma) {
  const base = await baseCurrency(db);
  if (!base) throw badRequest('NO_BASE_CURRENCY', 'Add the base currency first.');
  if (base.code === currency_code) return { currency_code, base_currency: base.code, rate_to_base: '1', source: 'base', party_rate_id: null, effective_at: null };
  if (party_id) {
    const row = await db.bullion_party_exchange_rate.findFirst({
      where: { party_id, currency_code, effective_at: { lte: at } },
      orderBy: [{ effective_at: 'desc' }, { id: 'desc' }],
      select: { id: true, rate_to_base: true, effective_at: true },
    });
    if (row) return { currency_code, base_currency: base.code, rate_to_base: s(row.rate_to_base), source: 'party', party_rate_id: row.id, effective_at: row.effective_at };
  }
  const company = await lookupRate({ currency_code, at }, db);
  return { currency_code, base_currency: base.code, rate_to_base: company.rate_to_base, source: company.rate_to_base == null ? null : 'company', party_rate_id: null, effective_at: company.effective_at ?? null };
}

async function checkParty(tx, partyId) {
  const p = await tx.party.findUnique({ where: { id: partyId }, select: { name: true, is_active: true, approval_status: true } });
  if (!p) throw badRequest('BAD_REFERENCE', 'Supplier/customer not found.');
  if (!p.is_active || p.approval_status === 'rejected') throw badRequest('PARTY_INACTIVE', `${p.name} is not active.`);
}

async function checkCurrency(tx, code) {
  await assertCurrency(tx, code);
  const base = await baseCurrency(tx);
  if (!base) throw badRequest('NO_BASE_CURRENCY', 'Add the base currency first.');
  if (base.code === code) throw badRequest('BASE_RATE', 'The base currency always has rate 1; no rate is needed.');
}

export async function list({ party_id, currency_code, page, page_size }) {
  const where = { party_id, ...(currency_code && { currency_code }) };
  const [total, rows] = await prisma.$transaction([
    prisma.bullion_party_exchange_rate.count({ where }),
    prisma.bullion_party_exchange_rate.findMany({ where, select, orderBy: [{ currency_code: 'asc' }, { effective_at: 'desc' }, { id: 'desc' }], skip: (page - 1) * page_size, take: page_size }),
  ]);
  return { total, page, page_size, data: rows.map(present) };
}

export async function get(rowId) {
  const row = await prisma.bullion_party_exchange_rate.findUnique({ where: { id: rowId }, select });
  if (!row) throw notFound('Party exchange rate not found.');
  return present(row);
}

export async function create(user, body) {
  const rowId = await prisma.$transaction(async (tx) => {
    await checkParty(tx, body.party_id);
    await checkCurrency(tx, body.currency_code);
    let row;
    try {
      row = await tx.bullion_party_exchange_rate.create({ data: { ...body, created_by: user.id, updated_by: user.id } });
    } catch (err) {
      if (err.code === 'P2002') throw conflict('RATE_EXISTS', 'This party already has a rate for this currency at this exact time.');
      throw err;
    }
    await writeAudit(tx, { userId: user.id, action: 'create', tableName: TABLE, recordId: row.id, changes: body });
    return row.id;
  });
  return get(rowId);
}

export async function update(user, rowId, body) {
  await prisma.$transaction(async (tx) => {
    const before = await tx.bullion_party_exchange_rate.findUnique({ where: { id: rowId } });
    if (!before) throw notFound('Party exchange rate not found.');
    const changes = diff({ ...before, rate_to_base: s(before.rate_to_base) }, body);
    if (!Object.keys(changes).length) return;
    try {
      await tx.bullion_party_exchange_rate.update({ where: { id: rowId }, data: { ...body, updated_at: new Date(), updated_by: user.id } });
    } catch (err) {
      if (err.code === 'P2002') throw conflict('RATE_EXISTS', 'This party already has a rate for this currency at this exact time.');
      throw err;
    }
    await writeAudit(tx, { userId: user.id, action: 'update', tableName: TABLE, recordId: rowId, changes });
  });
  return get(rowId);
}

export async function remove(user, rowId) {
  await prisma.$transaction(async (tx) => {
    const before = await tx.bullion_party_exchange_rate.findUnique({ where: { id: rowId } });
    if (!before) throw notFound('Party exchange rate not found.');
    await tx.bullion_party_exchange_rate.delete({ where: { id: rowId } });
    await writeAudit(tx, { userId: user.id, action: 'delete', tableName: TABLE, recordId: rowId, changes: { party_id: before.party_id, currency_code: before.currency_code, rate_to_base: s(before.rate_to_base), effective_at: before.effective_at } });
  });
}

const router = Router();
router.use(signedIn);
const view = requirePermission(PERMISSIONS.BULLION_PARTY_RATE_VIEW, MODULE);
const manage = requirePermission(PERMISSIONS.BULLION_PARTY_RATE_MANAGE, MODULE);

router.get('/', view, validate({ query: listQuery }), async (req, res) => res.json(await list(req.valid.query)));
router.get('/lookup', view, validate({ query: lookupQuery }), async (req, res) => res.json({ data: await lookupPartyRate(req.valid.query) }));
router.get('/:id', view, validate({ params: idParams }), async (req, res) => res.json({ data: await get(req.valid.params.id) }));
router.post('/', manage, validate({ body: createBody }), async (req, res) => res.status(201).json({ data: await create(req.user, req.valid.body) }));
router.patch('/:id', manage, validate({ params: idParams, body: updateBody }), async (req, res) => res.json({ data: await update(req.user, req.valid.params.id, req.valid.body) }));
router.delete('/:id', manage, validate({ params: idParams }), async (req, res) => (await remove(req.user, req.valid.params.id), res.status(204).end()));

export default router;
