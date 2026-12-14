// Jewellery categories (A10.1): tracked by tag (one record per piece) or by weight (one running
// balance per office, category and karat). Default making charge per gram or per piece, with a
// minimum (billing below it needs the Sales Manager, from A11). Set up by the Inventory Manager
// and Admin, no approval. The tracking type cannot change once the category has stock.
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../../config/prisma.js';
import { signedIn } from '../../../middlewares/auth.js';
import { requirePermission } from '../../../middlewares/permission.js';
import { validate } from '../../../middlewares/validate.js';
import { PERMISSIONS } from '../../../permissions/permissions.js';
import { diff, writeAudit } from '../../../utils/audit.js';
import { badRequest, conflict, notFound } from '../../../utils/errors.js';
import { currencyCode, decimal, idParams, paging, statusFilter } from '../../../utils/validation.js';
import { D } from '../../../utils/weights.js';
import { assertCurrency } from '../../shared/currencies/currencies.service.js';

const MODULE = 'jewellery';
const TABLE = 'jewellery_category';

// ---------------------------------------------------------------------------------------------
// Validation

const charge = decimal({ places: 4 }).nullish();
const fields = {
  code: z.string().trim().toUpperCase().min(1).max(20).regex(/^[A-Z0-9_-]+$/, 'Letters, numbers, - and _ only.'),
  name: z.string().trim().min(1).max(200),
  tracking_type: z.enum(['tagged', 'weight']),
  making_charge_type: z.enum(['per_gram', 'per_piece']).nullish(),
  making_charge_value: charge,
  min_making_charge_value: charge,
  currency_code: currencyCode.nullish(),
};
const createBody = z.object(fields);
const updateBody = z.object({ ...fields, is_active: z.boolean() }).partial();
const listQuery = z.object({
  search: z.string().trim().max(100).optional(),
  tracking_type: z.enum(['tagged', 'weight']).optional(),
  status: statusFilter,
  ...paging,
});

// ---------------------------------------------------------------------------------------------
// Service

/** A making charge needs its type and currency; the minimum is not above the default. */
async function checkCharge(tx, c) {
  const hasValue = c.making_charge_value != null || c.min_making_charge_value != null;
  if (hasValue && !c.making_charge_type) throw badRequest('CHARGE_TYPE', 'Choose per gram or per piece for the making charge.');
  if (hasValue && !c.currency_code) throw badRequest('CHARGE_CURRENCY', 'Choose the currency of the making charge.');
  if (c.currency_code) await assertCurrency(tx, c.currency_code);
  if (c.making_charge_value != null && c.min_making_charge_value != null && D(c.min_making_charge_value).gt(c.making_charge_value)) {
    throw badRequest('MIN_ABOVE_DEFAULT', 'The minimum making charge cannot be more than the default.');
  }
}

async function codeFree(tx, code, exceptId) {
  const other = await tx.jewellery_category.findFirst({ where: { code, ...(exceptId && { id: { not: exceptId } }) }, select: { id: true } });
  if (other) throw conflict('CODE_EXISTS', `Category code ${code} is already used.`);
}

export async function create(user, body) {
  return prisma.$transaction(async (tx) => {
    await checkCharge(tx, body);
    await codeFree(tx, body.code);
    const row = await tx.jewellery_category.create({ data: { ...body, created_by: user.id, updated_by: user.id } });
    await writeAudit(tx, { userId: user.id, action: 'create', tableName: TABLE, recordId: row.id, changes: body });
    return row;
  });
}

export async function update(user, id, body) {
  return prisma.$transaction(async (tx) => {
    const before = await tx.jewellery_category.findUnique({ where: { id } });
    if (!before) throw notFound('Category not found.');
    const next = { ...before, ...body };
    await checkCharge(tx, next);
    if (body.code && body.code !== before.code) await codeFree(tx, body.code, id);
    if (body.tracking_type && body.tracking_type !== before.tracking_type && (await tx.jewellery_stock.count({ where: { category_id: id } }))) {
      throw badRequest('TRACKING_FIXED', 'This category has stock; its tracking type cannot change.');
    }
    const row = await tx.jewellery_category.update({ where: { id }, data: { ...body, updated_at: new Date(), updated_by: user.id } });
    await writeAudit(tx, { userId: user.id, action: 'update', tableName: TABLE, recordId: id, changes: diff(before, row) });
    return row;
  });
}

export async function list({ search, tracking_type, status, page, page_size }) {
  const where = {
    ...(tracking_type && { tracking_type }),
    ...(status !== 'all' && { is_active: status === 'active' }),
    ...(search && { OR: [{ code: { contains: search, mode: 'insensitive' } }, { name: { contains: search, mode: 'insensitive' } }] }),
  };
  const [total, data] = await prisma.$transaction([
    prisma.jewellery_category.count({ where }),
    prisma.jewellery_category.findMany({ where, orderBy: { code: 'asc' }, skip: (page - 1) * page_size, take: page_size }),
  ]);
  return { total, page, page_size, data };
}

export async function get(id) {
  const row = await prisma.jewellery_category.findUnique({ where: { id } });
  if (!row) throw notFound('Category not found.');
  return row;
}

// ---------------------------------------------------------------------------------------------
// Routes

const router = Router();
router.use(signedIn);
const view = requirePermission(PERMISSIONS.JEWELLERY_CATEGORY_VIEW, MODULE);
const manage = requirePermission(PERMISSIONS.JEWELLERY_CATEGORY_MANAGE, MODULE);

router.get('/', view, validate({ query: listQuery }), async (req, res) => res.json(await list(req.valid.query)));
router.get('/:id', view, validate({ params: idParams }), async (req, res) => res.json({ data: await get(req.valid.params.id) }));
router.post('/', manage, validate({ body: createBody }), async (req, res) => res.status(201).json({ data: await create(req.user, req.valid.body) }));
router.patch('/:id', manage, validate({ params: idParams, body: updateBody }), async (req, res) => res.json({ data: await update(req.user, req.valid.params.id, req.valid.body) }));

export default router;
