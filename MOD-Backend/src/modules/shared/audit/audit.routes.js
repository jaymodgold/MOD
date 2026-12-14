import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../../config/prisma.js';
import { signedIn } from '../../../middlewares/auth.js';
import { requirePermission } from '../../../middlewares/permission.js';
import { validate } from '../../../middlewares/validate.js';
import { PERMISSIONS } from '../../../permissions/permissions.js';

// Small enough to keep routes, controller and service together.
const listQuery = z.object({
  table_name: z.string().trim().max(60).optional(),
  record_id: z.coerce.number().int().positive().optional(),
  user_id: z.coerce.number().int().positive().optional(),
  action: z.string().trim().max(40).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  page: z.coerce.number().int().min(1).default(1),
  page_size: z.coerce.number().int().min(1).max(200).default(50),
});

async function list(req, res) {
  const { table_name, record_id, user_id, action, from, to, page, page_size } = req.valid.query;
  const where = {
    ...(table_name && { table_name }),
    ...(record_id && { record_id }),
    ...(user_id && { user_id }),
    ...(action && { action }),
    ...((from || to) && { created_at: { ...(from && { gte: from }), ...(to && { lte: to }) } }),
  };
  const [total, rows] = await prisma.$transaction([
    prisma.audit_log.count({ where }),
    prisma.audit_log.findMany({
      where,
      orderBy: { created_at: 'desc' },
      skip: (page - 1) * page_size,
      take: page_size,
      include: { user: { select: { id: true, username: true, first_name: true, last_name: true } } },
    }),
  ]);
  // audit_log.id is a bigint; JSON has no bigint, so send it as text.
  res.json({ total, page, page_size, data: rows.map((r) => ({ ...r, id: r.id.toString() })) });
}

const router = Router();
router.get('/', signedIn, requirePermission(PERMISSIONS.AUDIT_VIEW), validate({ query: listQuery }), list);

export default router;
