// Delivery parties (B16, from the ledger): the people and companies chosen as "Delivered by"
// (carrier) and "Delivered to" (recipient) on a delivery. Managed in Setup by stock managers.
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../../config/prisma.js';
import { signedIn } from '../../../middlewares/auth.js';
import { requirePermission } from '../../../middlewares/permission.js';
import { validate } from '../../../middlewares/validate.js';
import { PERMISSIONS } from '../../../permissions/permissions.js';
import { diff, writeAudit } from '../../../utils/audit.js';
import { conflict, notFound } from '../../../utils/errors.js';
import { idParams, optionalText, paging, statusFilter } from '../../../utils/validation.js';

const TABLE = 'delivery_party';

const fields = {
  name: z.string().trim().min(1).max(200),
  kind: z.enum(['carrier', 'recipient', 'both']),
  phone: optionalText(50),
  remarks: optionalText(500),
};
const createBody = z.object(fields);
const updateBody = z.object({ ...fields, is_active: z.boolean() }).partial();
const listQuery = z.object({
  search: z.string().trim().max(100).optional(),
  status: statusFilter,
  kind: z.enum(['carrier', 'recipient']).optional(), // a carrier list includes "both"
  ...paging,
});

async function nameFree(tx, name, exceptId) {
  const other = await tx.delivery_party.findFirst({ where: { name: { equals: name, mode: 'insensitive' }, ...(exceptId && { id: { not: exceptId } }) }, select: { id: true } });
  if (other) throw conflict('NAME_EXISTS', `${name} is already in the list.`);
}

export async function list({ search, status, kind, page, page_size }) {
  const where = {
    ...(status === 'active' && { is_active: true }),
    ...(status === 'inactive' && { is_active: false }),
    ...(kind && { kind: { in: [kind, 'both'] } }),
    ...(search && { OR: ['name', 'phone'].map((f) => ({ [f]: { contains: search, mode: 'insensitive' } })) }),
  };
  const [total, data] = await prisma.$transaction([
    prisma.delivery_party.count({ where }),
    prisma.delivery_party.findMany({ where, orderBy: { name: 'asc' }, skip: (page - 1) * page_size, take: page_size }),
  ]);
  return { total, page, page_size, data };
}

export async function create(user, body) {
  return prisma.$transaction(async (tx) => {
    await nameFree(tx, body.name);
    const row = await tx.delivery_party.create({ data: { ...body, created_by: user.id, updated_by: user.id } });
    await writeAudit(tx, { userId: user.id, action: 'create', tableName: TABLE, recordId: row.id, changes: body });
    return row;
  });
}

export async function update(user, id, body) {
  return prisma.$transaction(async (tx) => {
    const before = await tx.delivery_party.findUnique({ where: { id } });
    if (!before) throw notFound('Delivery party not found.');
    if (body.name && body.name !== before.name) await nameFree(tx, body.name, id);
    const changes = diff(before, body);
    if (!Object.keys(changes).length) return before;
    const row = await tx.delivery_party.update({ where: { id }, data: { ...body, updated_at: new Date(), updated_by: user.id } });
    await writeAudit(tx, { userId: user.id, action: 'update', tableName: TABLE, recordId: id, changes });
    return row;
  });
}

const router = Router();
router.use(signedIn);
const view = requirePermission(PERMISSIONS.BULLION_STOCK_VIEW, 'bullion');
const manage = requirePermission(PERMISSIONS.BULLION_STOCK_MANAGE, 'bullion');

router.get('/', view, validate({ query: listQuery }), async (req, res) => res.json(await list(req.valid.query)));
router.post('/', manage, validate({ body: createBody }), async (req, res) => res.status(201).json({ data: await create(req.user, req.valid.body) }));
router.patch('/:id', manage, validate({ params: idParams, body: updateBody }), async (req, res) => res.json({ data: await update(req.user, req.valid.params.id, req.valid.body) }));

export default router;
