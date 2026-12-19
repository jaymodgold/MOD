// Weight types (B21, 2026-12-17): a Setup list for the bullion module. Each type is a name and its
// weight in grams ("1 oz" = 31.1035 g). Kept by the Inventory Manager and Admin, no approval.
// One active type can be marked as the ounce: metal rates in ounces and purity report ounces use its grams.
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../../config/prisma.js';
import { signedIn } from '../../../middlewares/auth.js';
import { requirePermission } from '../../../middlewares/permission.js';
import { validate } from '../../../middlewares/validate.js';
import { PERMISSIONS } from '../../../permissions/permissions.js';
import { diff, writeAudit } from '../../../utils/audit.js';
import { badRequest, conflict, notFound } from '../../../utils/errors.js';
import { decimal, paging, statusFilter, idParams } from '../../../utils/validation.js';

const TABLE = 'weight_type';
const s = (v) => (v == null ? null : String(v));

const fields = {
  name: z.string().trim().min(1, 'Give a name.').max(100),
  weight_g: decimal({ places: 4, min: 0.0001 }),
  is_ounce: z.boolean(),
};
export const createBody = z.object({ ...fields, is_ounce: fields.is_ounce.optional() });
const updateBody = z.object({ ...fields, is_active: z.boolean() }).partial();
const listQuery = z.object({ search: z.string().trim().max(100).optional(), status: statusFilter, ...paging });

const present = (r) => ({ ...r, weight_g: s(r.weight_g) });

async function nameFree(tx, name, exceptId) {
  const other = await tx.weight_type.findFirst({ where: { name: { equals: name, mode: 'insensitive' }, ...(exceptId && { id: { not: exceptId } }) }, select: { id: true } });
  if (other) throw conflict('NAME_EXISTS', `A weight type called ${name} already exists.`);
}

export async function list({ search, status, page, page_size }) {
  const where = {
    ...(status === 'active' && { is_active: true }),
    ...(status === 'inactive' && { is_active: false }),
    ...(search && { name: { contains: search, mode: 'insensitive' } }),
  };
  const [total, rows] = await prisma.$transaction([
    prisma.weight_type.count({ where }),
    prisma.weight_type.findMany({ where, orderBy: [{ weight_g: 'asc' }, { name: 'asc' }], skip: (page - 1) * page_size, take: page_size }),
  ]);
  return { total, page, page_size, data: rows.map(present) };
}

export async function get(id) {
  const row = await prisma.weight_type.findUnique({ where: { id } });
  if (!row) throw notFound('Weight type not found.');
  return present(row);
}

export async function create(user, body) {
  return prisma.$transaction(async (tx) => {
    await nameFree(tx, body.name);
    if (body.is_ounce) await tx.weight_type.updateMany({ where: { is_ounce: true }, data: { is_ounce: false, updated_at: new Date(), updated_by: user.id } });
    const row = await tx.weight_type.create({ data: { ...body, created_by: user.id, updated_by: user.id } });
    await writeAudit(tx, { userId: user.id, action: 'create', tableName: TABLE, recordId: row.id, changes: body });
    return present(row);
  });
}

export async function update(user, id, input) {
  let body = input;
  return prisma.$transaction(async (tx) => {
    const before = await tx.weight_type.findUnique({ where: { id } });
    if (!before) throw notFound('Weight type not found.');
    if (body.name && body.name.toLowerCase() !== before.name.toLowerCase()) await nameFree(tx, body.name, id);
    // Only one type is the ounce: marking this one unmarks the others; an inactive type is not the ounce.
    if (body.is_active === false) body = { ...body, is_ounce: false };
    if (body.is_ounce && (body.is_active ?? before.is_active)) await tx.weight_type.updateMany({ where: { is_ounce: true, id: { not: id } }, data: { is_ounce: false, updated_at: new Date(), updated_by: user.id } });
    else if (body.is_ounce) throw badRequest('OUNCE_INACTIVE', 'An inactive weight type cannot be the ounce.');
    const changes = diff(present(before), body);
    if (!Object.keys(changes).length) return present(before);
    const row = await tx.weight_type.update({ where: { id }, data: { ...body, updated_at: new Date(), updated_by: user.id } });
    await writeAudit(tx, { userId: user.id, action: 'update', tableName: TABLE, recordId: id, changes });
    return present(row);
  });
}

const router = Router();
router.use(signedIn);
const view = requirePermission(PERMISSIONS.WEIGHT_TYPES_VIEW);
const manage = requirePermission(PERMISSIONS.WEIGHT_TYPES_MANAGE);

router.get('/', view, validate({ query: listQuery }), async (req, res) => res.json(await list(req.valid.query)));
router.get('/:id', view, validate({ params: idParams }), async (req, res) => res.json({ data: await get(req.valid.params.id) }));
router.post('/', manage, validate({ body: createBody }), async (req, res) => res.status(201).json({ data: await create(req.user, req.valid.body) }));
router.patch('/:id', manage, validate({ params: idParams, body: updateBody }), async (req, res) => res.json({ data: await update(req.user, req.valid.params.id, req.valid.body) }));

export default router;
