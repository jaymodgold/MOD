import { prisma } from '../../../config/prisma.js';
import { AREAS, seesSuppliers } from '../../../permissions/permissions.js';
import { diff, writeAudit } from '../../../utils/audit.js';
import { nextCode } from '../../../utils/codes.js';
import { badRequest, forbidden, notFound } from '../../../utils/errors.js';
import { registerApprovalHandler, requestApproval } from '../approvals/approvals.service.js';

const TABLE = 'party';
const CUSTOMER_TYPES = ['customer', 'both'];

// ---- approval handlers: what a decision on a new supplier/customer does ---------------------
async function setApproval(tx, request, actor, approval_status) {
  await tx.party.update({
    where: { id: request.record_id },
    data: {
      approval_status,
      ...(approval_status === 'rejected' && { is_active: false }),
      updated_at: new Date(),
      updated_by: actor.id,
    },
  });
}
registerApprovalHandler(TABLE, {
  approve: (tx, req, actor) => setApproval(tx, req, actor, 'approved'),
  reject: (tx, req, actor) => setApproval(tx, req, actor, 'rejected'),
  cancel: (tx, req, actor) => setApproval(tx, req, actor, 'rejected'),
  // taking a decision back: an approved party waits again; a rejected one waits again and is active again (a rejection switched it off)
  canReopen: async (db, req) => {
    const p = await db.party.findUnique({ where: { id: req.record_id }, select: { approval_status: true } });
    return p?.approval_status === (req.status === 'approved' ? 'approved' : 'rejected');
  },
  reopenApproved: (tx, req, actor) => tx.party.updateMany({ where: { id: req.record_id, approval_status: 'approved' }, data: { approval_status: 'pending', updated_at: new Date(), updated_by: actor.id } }),
  reopen: (tx, req, actor) => tx.party.updateMany({ where: { id: req.record_id, approval_status: 'rejected' }, data: { approval_status: 'pending', is_active: true, updated_at: new Date(), updated_by: actor.id } }),
  // return: stays pending; the creator edits the record and resubmits.
});

// ---- reading -----------------------------------------------------------------------------
const select = {
  id: true,
  party_code: true,
  party_type: true,
  entity_type: true,
  name: true,
  contact_person: true,
  phone: true,
  email: true,
  address: true,
  city: true,
  country: true,
  agent_id: true,
  approval_status: true,
  is_active: true,
  created_at: true,
  updated_at: true,
  agent: { select: { id: true, agent_code: true, name: true } },
};

/** Sales roles see only customers. */
const visibleTypes = (user) => (seesSuppliers(user) ? {} : { party_type: { in: CUSTOMER_TYPES } });

export async function list(user, { search, party_type, entity_type, approval_status, agent_id, status, page, page_size }) {
  const where = {
    AND: [
      visibleTypes(user),
      // "Suppliers" and "Customers" include parties that are both.
      party_type ? { party_type: party_type === 'both' ? 'both' : { in: [party_type, 'both'] } } : {},
      entity_type ? { entity_type } : {},
      approval_status ? { approval_status } : {},
      agent_id ? { agent_id } : {},
      status === 'active' ? { is_active: true } : status === 'inactive' ? { is_active: false } : {},
      search
        ? {
            OR: ['party_code', 'name', 'contact_person', 'phone', 'email', 'city'].map((f) => ({
              [f]: { contains: search, mode: 'insensitive' },
            })),
          }
        : {},
    ],
  };
  const [total, rows] = await prisma.$transaction([
    prisma.party.count({ where }),
    prisma.party.findMany({ where, select, orderBy: { name: 'asc' }, skip: (page - 1) * page_size, take: page_size }),
  ]);
  return { total, page, page_size, data: rows };
}

async function openApproval(db, partyId) {
  return db.approval_request.findFirst({
    where: { table_name: TABLE, record_id: partyId, status: { in: ['pending', 'returned'] } },
    select: { id: true, status: true },
  });
}

export async function get(user, id) {
  const row = await prisma.party.findFirst({ where: { AND: [{ id }, visibleTypes(user)] }, select });
  if (!row) throw notFound('Supplier/customer not found.');
  return { ...row, approval_request: await openApproval(prisma, id) };
}

/** Records with the same name (any case) or the same phone: shown as a warning, never blocking. */
export async function duplicates(user, { name, phone, exclude_id }, db = prisma) {
  const or = [];
  if (name) or.push({ name: { equals: name.trim(), mode: 'insensitive' } });
  if (phone) or.push({ phone: phone.trim() });
  if (!or.length) return [];
  return db.party.findMany({
    where: { AND: [{ OR: or }, exclude_id ? { id: { not: exclude_id } } : {}, visibleTypes(user)] },
    select: { id: true, party_code: true, name: true, phone: true, party_type: true, is_active: true, approval_status: true },
    take: 10,
  });
}

// ---- writing -----------------------------------------------------------------------------
function checkTypeAllowed(user, partyType) {
  if (!seesSuppliers(user) && !CUSTOMER_TYPES.includes(partyType)) {
    throw forbidden('Sales can add and edit customers only.', 'CUSTOMERS_ONLY');
  }
}

async function checkAgent(db, agentId) {
  if (!agentId) return;
  const agent = await db.agent.findUnique({ where: { id: agentId }, select: { is_active: true } });
  if (!agent) throw badRequest('BAD_REFERENCE', 'Agent not found.');
  if (!agent.is_active) throw badRequest('AGENT_INACTIVE', 'This agent is not active.');
}

export async function create(user, data) {
  checkTypeAllowed(user, data.party_type);
  const result = await prisma.$transaction(async (tx) => {
    await checkAgent(tx, data.agent_id);
    const possible_duplicates = await duplicates(user, { name: data.name, phone: data.phone }, tx);
    const party_code = await nextCode(tx, 'party');
    const party = await tx.party.create({
      data: { ...data, party_code, approval_status: 'approved', created_by: user.id, updated_by: user.id },
    });
    await writeAudit(tx, { userId: user.id, action: 'create', tableName: TABLE, recordId: party.id, changes: { party_code, ...data } });

    const request = await requestApproval(tx, user, {
      module: 'shared',
      tableName: TABLE,
      recordId: party.id,
      action: 'create',
      proposedChanges: { party_code, name: data.name, party_type: data.party_type },
      area: AREAS.MASTER,
    });
    if (request) await tx.party.update({ where: { id: party.id }, data: { approval_status: 'pending' } });
    return { id: party.id, possible_duplicates };
  });
  return { ...(await get(user, result.id)), possible_duplicates: result.possible_duplicates };
}

export async function update(user, id, data) {
  await prisma.$transaction(async (tx) => {
    const before = await tx.party.findFirst({ where: { AND: [{ id }, visibleTypes(user)] } });
    if (!before) throw notFound('Supplier/customer not found.');
    if (data.party_type) checkTypeAllowed(user, data.party_type);
    if (data.agent_id !== undefined && data.agent_id !== before.agent_id) await checkAgent(tx, data.agent_id);
    if (before.approval_status === 'rejected' && data.is_active === true) {
      throw badRequest('PARTY_REJECTED', 'A rejected supplier/customer cannot be made active. Add it again.');
    }
    const changes = diff(before, data);
    if (!Object.keys(changes).length) return;
    await tx.party.update({ where: { id }, data: { ...data, updated_at: new Date(), updated_by: user.id } });
    await writeAudit(tx, { userId: user.id, action: 'update', tableName: TABLE, recordId: id, changes });
  });
  return get(user, id);
}
