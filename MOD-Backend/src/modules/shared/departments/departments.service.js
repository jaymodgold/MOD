import { prisma } from '../../../config/prisma.js';
import { diff, writeAudit } from '../../../utils/audit.js';
import { badRequest, notFound } from '../../../utils/errors.js';

const select = {
  id: true,
  location_id: true,
  code: true,
  name: true,
  is_active: true,
  created_at: true,
  updated_at: true,
  location: { select: { id: true, code: true, name: true } },
  _count: { select: { user_user_department_idTodepartment: true } },
};

const present = ({ _count, ...rest }) => ({ ...rest, user_count: _count.user_user_department_idTodepartment });

export async function list({ location_id, status }) {
  const rows = await prisma.department.findMany({
    where: {
      ...(location_id && { location_id }),
      ...(status === 'active' && { is_active: true }),
      ...(status === 'inactive' && { is_active: false }),
    },
    select,
    orderBy: [{ location_id: 'asc' }, { code: 'asc' }],
  });
  return rows.map(present);
}

export async function get(id) {
  const row = await prisma.department.findUnique({ where: { id }, select });
  if (!row) throw notFound('Department not found.');
  return present(row);
}

export async function create(actor, data) {
  const id = await prisma.$transaction(async (tx) => {
    const office = await tx.location.findUnique({ where: { id: data.location_id }, select: { id: true } });
    if (!office) throw badRequest('BAD_REFERENCE', 'Office not found.');
    const row = await tx.department.create({ data: { ...data, created_by: actor.id, updated_by: actor.id } });
    await writeAudit(tx, { userId: actor.id, action: 'create', tableName: 'department', recordId: row.id, changes: data });
    return row.id;
  });
  return get(id);
}

export async function update(actor, id, data) {
  await prisma.$transaction(async (tx) => {
    const before = await tx.department.findUnique({ where: { id } });
    if (!before) throw notFound('Department not found.');
    const changes = diff(before, data);
    if (!Object.keys(changes).length) return;
    await tx.department.update({ where: { id }, data: { ...data, updated_at: new Date(), updated_by: actor.id } });
    await writeAudit(tx, { userId: actor.id, action: 'update', tableName: 'department', recordId: id, changes });
  });
  return get(id);
}
