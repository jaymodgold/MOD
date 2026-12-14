// Laboratories (B2.4, decided 2026-12-11): the labs pieces are sent to, managed in Setup by the
// Inventory Manager and Admin, no approval. A lab lot goes to one lab; a retest lot to another.
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../../config/prisma.js';
import { signedIn } from '../../../middlewares/auth.js';
import { requirePermission } from '../../../middlewares/permission.js';
import { validate } from '../../../middlewares/validate.js';
import { PERMISSIONS } from '../../../permissions/permissions.js';
import { diff, writeAudit } from '../../../utils/audit.js';
import { conflict, notFound } from '../../../utils/errors.js';
import { idParams, optionalEmail, optionalText, paging, statusFilter } from '../../../utils/validation.js';

const TABLE = 'lab';

const fields = {
  code: z.string().trim().toUpperCase().min(1).max(20).regex(/^[A-Z0-9_-]+$/, 'Letters, numbers, - and _ only.'),
  name: z.string().trim().min(1).max(200),
  contact_person: optionalText(200),
  phone: optionalText(50),
  email: optionalEmail,
  address: optionalText(),
};
export const createBody = z.object(fields);
const updateBody = z.object({ ...fields, is_active: z.boolean() }).partial();
const listQuery = z.object({ search: z.string().trim().max(100).optional(), status: statusFilter, ...paging });

async function codeFree(tx, code, exceptId) {
  const other = await tx.lab.findFirst({ where: { code, ...(exceptId && { id: { not: exceptId } }) }, select: { id: true } });
  if (other) throw conflict('CODE_EXISTS', `Lab code ${code} is already used.`);
}

export async function list({ search, status, page, page_size }) {
  const where = {
    ...(status === 'active' && { is_active: true }),
    ...(status === 'inactive' && { is_active: false }),
    ...(search && { OR: ['code', 'name', 'phone', 'email'].map((f) => ({ [f]: { contains: search, mode: 'insensitive' } })) }),
  };
  const [total, data] = await prisma.$transaction([
    prisma.lab.count({ where }),
    prisma.lab.findMany({ where, orderBy: { name: 'asc' }, skip: (page - 1) * page_size, take: page_size }),
  ]);
  return { total, page, page_size, data };
}

export async function get(id) {
  const row = await prisma.lab.findUnique({ where: { id } });
  if (!row) throw notFound('Lab not found.');
  return row;
}

export async function create(user, body) {
  return prisma.$transaction(async (tx) => {
    await codeFree(tx, body.code);
    const row = await tx.lab.create({ data: { ...body, created_by: user.id, updated_by: user.id } });
    await writeAudit(tx, { userId: user.id, action: 'create', tableName: TABLE, recordId: row.id, changes: body });
    return row;
  });
}

export async function update(user, id, body) {
  return prisma.$transaction(async (tx) => {
    const before = await tx.lab.findUnique({ where: { id } });
    if (!before) throw notFound('Lab not found.');
    if (body.code && body.code !== before.code) await codeFree(tx, body.code, id);
    const changes = diff(before, body);
    if (!Object.keys(changes).length) return before;
    const row = await tx.lab.update({ where: { id }, data: { ...body, updated_at: new Date(), updated_by: user.id } });
    await writeAudit(tx, { userId: user.id, action: 'update', tableName: TABLE, recordId: id, changes });
    return row;
  });
}

const router = Router();
router.use(signedIn);
const view = requirePermission(PERMISSIONS.LABS_VIEW);
const manage = requirePermission(PERMISSIONS.LABS_MANAGE);

router.get('/', view, validate({ query: listQuery }), async (req, res) => res.json(await list(req.valid.query)));
router.get('/:id', view, validate({ params: idParams }), async (req, res) => res.json({ data: await get(req.valid.params.id) }));
router.post('/', manage, validate({ body: createBody }), async (req, res) => res.status(201).json({ data: await create(req.user, req.valid.body) }));
router.patch('/:id', manage, validate({ params: idParams, body: updateBody }), async (req, res) => res.json({ data: await update(req.user, req.valid.params.id, req.valid.body) }));

export default router;
