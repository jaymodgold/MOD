import { prisma } from '../../../config/prisma.js';
import { diff, writeAudit } from '../../../utils/audit.js';
import { notFound } from '../../../utils/errors.js';
import { assertCurrency } from '../currencies/currencies.service.js';

const select = {
  id: true,
  code: true,
  name: true,
  address: true,
  city: true,
  country: true,
  phone: true,
  email: true,
  manager_id: true,
  currency_code: true,
  bullion_inventory_only: true,
  is_active: true,
  created_at: true,
  updated_at: true,
  user_location_manager_idTouser: { select: { id: true, first_name: true, last_name: true } },
  _count: { select: { department: true, user_user_location_idTolocation: true } },
};

function present(row) {
  const { user_location_manager_idTouser: manager, _count, ...rest } = row;
  return { ...rest, manager, department_count: _count.department, user_count: _count.user_user_location_idTolocation };
}

export async function list({ status, search }) {
  const rows = await prisma.location.findMany({
    where: {
      ...(status === 'active' && { is_active: true }),
      ...(status === 'inactive' && { is_active: false }),
      ...(search && {
        OR: ['code', 'name', 'city'].map((f) => ({ [f]: { contains: search, mode: 'insensitive' } })),
      }),
    },
    select,
    orderBy: { code: 'asc' },
  });
  return rows.map(present);
}

export async function get(id) {
  const row = await prisma.location.findUnique({ where: { id }, select });
  if (!row) throw notFound('Office not found.');
  return present(row);
}

export async function create(actor, data) {
  const id = await prisma.$transaction(async (tx) => {
    await assertCurrency(tx, data.currency_code);
    const row = await tx.location.create({ data: { ...data, created_by: actor.id, updated_by: actor.id } });
    await writeAudit(tx, { userId: actor.id, action: 'create', tableName: 'location', recordId: row.id, changes: data });
    return row.id;
  });
  return get(id);
}

export async function update(actor, id, data) {
  await prisma.$transaction(async (tx) => {
    const before = await tx.location.findUnique({ where: { id } });
    if (!before) throw notFound('Office not found.');
    if (data.currency_code && data.currency_code !== before.currency_code) await assertCurrency(tx, data.currency_code);
    const changes = diff(before, data);
    if (!Object.keys(changes).length) return;
    await tx.location.update({ where: { id }, data: { ...data, updated_at: new Date(), updated_by: actor.id } });
    await writeAudit(tx, { userId: actor.id, action: 'update', tableName: 'location', recordId: id, changes });
  });
  return get(id);
}
