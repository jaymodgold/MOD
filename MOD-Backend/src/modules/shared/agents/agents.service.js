import { prisma } from '../../../config/prisma.js';
import { diff, writeAudit } from '../../../utils/audit.js';
import { nextCode } from '../../../utils/codes.js';
import { badRequest, notFound } from '../../../utils/errors.js';
import { assertCurrency } from '../currencies/currencies.service.js';

const select = {
  id: true,
  agent_code: true,
  name: true,
  phone: true,
  email: true,
  address: true,
  commission_per_gram: true,
  commission_per_invoice: true,
  commission_currency: true,
  is_active: true,
  created_at: true,
  updated_at: true,
  _count: { select: { party: true } },
};

const present = ({ _count, ...rest }) => ({ ...rest, party_count: _count.party });

export async function list({ search, status, page, page_size }) {
  const where = {
    ...(status === 'active' && { is_active: true }),
    ...(status === 'inactive' && { is_active: false }),
    ...(search && {
      OR: ['agent_code', 'name', 'phone', 'email'].map((f) => ({ [f]: { contains: search, mode: 'insensitive' } })),
    }),
  };
  const [total, rows] = await prisma.$transaction([
    prisma.agent.count({ where }),
    prisma.agent.findMany({ where, select, orderBy: { name: 'asc' }, skip: (page - 1) * page_size, take: page_size }),
  ]);
  return { total, page, page_size, data: rows.map(present) };
}

export async function get(id) {
  const row = await prisma.agent.findUnique({ where: { id }, select });
  if (!row) throw notFound('Agent not found.');
  return present(row);
}

export async function create(actor, data) {
  const id = await prisma.$transaction(async (tx) => {
    await assertCurrency(tx, data.commission_currency);
    const agent_code = await nextCode(tx, 'agent');
    const row = await tx.agent.create({ data: { ...data, agent_code, created_by: actor.id, updated_by: actor.id } });
    await writeAudit(tx, { userId: actor.id, action: 'create', tableName: 'agent', recordId: row.id, changes: { agent_code, ...data } });
    return row.id;
  });
  return get(id);
}

export async function update(actor, id, data) {
  await prisma.$transaction(async (tx) => {
    const before = await tx.agent.findUnique({ where: { id } });
    if (!before) throw notFound('Agent not found.');
    const merged = { ...before, ...data };
    if ((merged.commission_per_gram != null || merged.commission_per_invoice != null) && !merged.commission_currency) {
      throw badRequest('COMMISSION_CURRENCY', 'Choose the commission currency.');
    }
    if (data.commission_currency && data.commission_currency !== before.commission_currency) {
      await assertCurrency(tx, data.commission_currency);
    }
    const changes = diff(before, data);
    if (!Object.keys(changes).length) return;
    await tx.agent.update({ where: { id }, data: { ...data, updated_at: new Date(), updated_by: actor.id } });
    await writeAudit(tx, { userId: actor.id, action: 'update', tableName: 'agent', recordId: id, changes });
  });
  return get(id);
}
