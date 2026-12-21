import { prisma } from '../../../config/prisma.js';
import {
  canDecide,
  isAdmin,
  resolveApprover,
  ROLES,
} from '../../../permissions/permissions.js';
import { writeAudit } from '../../../utils/audit.js';
import { badRequest, conflict, forbidden, notFound } from '../../../utils/errors.js';
import { describe } from './approvals.describe.js';

/*
 * How other modules use approvals
 * --------------------------------
 * 1. Register what happens on each decision for a table:
 *      registerApprovalHandler('bullion_payment', {
 *        approve: async (tx, request, actor) => { ...make the record count... },
 *        reject:  async (tx, request, actor) => { ...mark it rejected... },   // optional
 *        return:  async (tx, request, actor) => { ... },                      // optional
 *        cancel:  async (tx, request, actor) => { ... },                      // optional
 *      });
 * 2. Inside the service transaction that saves the waiting record, call
 *      const req = await requestApproval(tx, actor, { module, tableName, recordId, action, area, ... });
 *    It returns null when no approval is needed (the caller then applies the record at once).
 */

const handlers = new Map();

export function registerApprovalHandler(tableName, handler) {
  handlers.set(tableName, handler);
}

/** Clears handlers (tests only). */
export function clearApprovalHandlers() {
  handlers.clear();
}

async function roleId(db, code) {
  const role = await db.role.findUnique({ where: { code }, select: { id: true } });
  if (!role) throw new Error(`Role ${code} is missing from the database.`);
  return role.id;
}

/**
 * Creates a pending approval request when the actor needs one. Returns the request or null.
 * - area: money | stock | sales | master (see permissions.js), or
 * - always: a role code that must approve whoever the creator is.
 */
export async function requestApproval(
  tx,
  actor,
  { module, tableName, recordId = null, action = 'create', proposedChanges = null, locationId, departmentId, area, always },
) {
  const approverCode = resolveApprover(actor, module, { area, always });
  if (!approverCode) return null;

  if (recordId) {
    const open = await tx.approval_request.findFirst({
      where: { table_name: tableName, record_id: recordId, status: { in: ['pending', 'returned'] } },
      select: { id: true },
    });
    if (open) throw conflict('APPROVAL_OPEN', 'This record already has an open approval request.');
  }

  const request = await tx.approval_request.create({
    data: {
      module,
      table_name: tableName,
      record_id: recordId,
      action,
      proposed_changes: proposedChanges ?? undefined,
      location_id: locationId ?? actor.location_id ?? null,
      department_id: departmentId ?? actor.department_id ?? null,
      approver_role_id: await roleId(tx, approverCode),
      requested_by: actor.id,
    },
  });
  await writeAudit(tx, {
    userId: actor.id,
    action: 'request_approval',
    tableName: 'approval_request',
    recordId: request.id,
    changes: { table_name: tableName, record_id: recordId, action, approver: approverCode },
  });
  return request;
}

// ---------------------------------------------------------------------------------------------
// Reading

const MANAGER_CODES = [ROLES.FINANCE_MANAGER, ROLES.INVENTORY_MANAGER, ROLES.SALES_MANAGER];

/** Prisma filter for the requests a user may decide (pending or not). */
function decidableWhere(user) {
  if (isAdmin(user)) return { requested_by: { not: user.id } };
  const ors = [];
  for (const r of user.roles.filter((x) => MANAGER_CODES.includes(x.code))) {
    const moduleFilter = r.module === 'all' ? {} : { module: { in: [r.module, 'shared'] } };
    const scope =
      r.code === ROLES.INVENTORY_MANAGER
        ? { OR: [{ location_id: null }, { location_id: user.location_id ?? -1 }] }
        : r.code === ROLES.SALES_MANAGER
          ? { OR: [{ department_id: null }, { department_id: user.department_id ?? -1 }] }
          : {};
    ors.push({ AND: [{ role: { code: r.code } }, moduleFilter, scope] });
  }
  if (!ors.length) return { id: -1 }; // matches nothing
  return { AND: [{ requested_by: { not: user.id } }, { OR: ors }] };
}

const listSelect = {
  id: true,
  module: true,
  table_name: true,
  record_id: true,
  action: true,
  proposed_changes: true,
  status: true,
  requested_at: true,
  decided_at: true,
  decision_note: true,
  location: { select: { id: true, code: true, name: true } },
  department: { select: { id: true, code: true, name: true } },
  role: { select: { code: true, name: true } },
  user_approval_request_requested_byTouser: { select: { id: true, first_name: true, last_name: true } },
  user_approval_request_decided_byTouser: { select: { id: true, first_name: true, last_name: true } },
};

function present(row) {
  const {
    role,
    user_approval_request_requested_byTouser: requestedBy,
    user_approval_request_decided_byTouser: decidedBy,
    ...rest
  } = row;
  return { ...rest, approver_role: role, requested_by: requestedBy, decided_by: decidedBy };
}

export async function list(user, { view, module, in_module, table_name, location_id, requested_by, status, from, to, page, page_size }) {
  const base =
    view === 'mine'
      ? { requested_by: user.id }
      : view === 'inbox'
        ? { AND: [decidableWhere(user), { status: 'pending' }] }
        : {
            AND: [
              { status: { in: ['approved', 'rejected', 'returned', 'cancelled'] } },
              { OR: [decidableWhere(user), { requested_by: user.id }] },
            ],
          };
  // B1.5 filters. `in_module` = that module plus shared requests (users, parties, setup).
  const scoped = { AND: [base, module ? { module } : {}, in_module ? { module: { in: [in_module, 'shared'] } } : {}] };
  const dateField = view === 'history' ? 'decided_at' : 'requested_at';
  const where = {
    AND: [
      scoped,
      table_name ? { table_name } : {},
      location_id ? { location_id } : {},
      requested_by ? { requested_by } : {},
      status ? { status } : {},
      from || to ? { [dateField]: { ...(from && { gte: from }), ...(to && { lte: to }) } } : {},
    ],
  };
  const orderBy = view === 'history' ? { decided_at: 'desc' } : { requested_at: view === 'inbox' ? 'asc' : 'desc' };
  const [total, rows, types, people, offices] = await prisma.$transaction([
    prisma.approval_request.count({ where }),
    prisma.approval_request.findMany({ where, select: listSelect, orderBy, skip: (page - 1) * page_size, take: page_size }),
    // Choices for the filter lists: what exists in this view, before the other filters.
    prisma.approval_request.groupBy({ by: ['table_name'], where: scoped, orderBy: { table_name: 'asc' } }),
    prisma.approval_request.groupBy({ by: ['requested_by'], where: scoped, orderBy: { requested_by: 'asc' } }),
    prisma.approval_request.groupBy({ by: ['location_id'], where: scoped, orderBy: { location_id: 'asc' } }),
  ]);
  const [users, locations] = await Promise.all([
    prisma.user.findMany({ where: { id: { in: people.map((p) => p.requested_by) } }, select: { id: true, first_name: true, last_name: true } }),
    prisma.location.findMany({ where: { id: { in: offices.map((o) => o.location_id).filter(Boolean) } }, select: { id: true, code: true, name: true } }),
  ]);
  return {
    total,
    page,
    page_size,
    data: await describe(rows.map(present)),
    filters: { types: types.map((t) => t.table_name), requesters: users, offices: locations },
  };
}

export async function counts(user) {
  const inbox = await prisma.approval_request.count({ where: { AND: [decidableWhere(user), { status: 'pending' }] } });
  const returned = await prisma.approval_request.count({ where: { requested_by: user.id, status: 'returned' } });
  return { inbox, returned };
}

export async function get(user, id) {
  const raw = await prisma.approval_request.findUnique({ where: { id }, include: { role: { select: { code: true } } } });
  if (!raw) throw notFound('Approval request not found.');
  const decidable = canDecide(user, raw, raw.role.code);
  if (raw.requested_by !== user.id && !decidable) throw notFound('Approval request not found.');
  const row = await prisma.approval_request.findUnique({ where: { id }, select: listSelect });
  const history = await prisma.audit_log.findMany({
    where: { table_name: 'approval_request', record_id: id },
    orderBy: { created_at: 'asc' },
    select: { action: true, changes: true, created_at: true, user: { select: { id: true, first_name: true, last_name: true } } },
  });
  const [described] = await describe([present(row)]);
  const mine = row.user_approval_request_requested_byTouser?.id === user.id;
  return {
    ...described,
    can_decide: decidable && row.status === 'pending',
    can_reopen: decidable && (await reopenable(prisma, row)),
    can_cancel: mine && ['pending', 'returned'].includes(row.status),
    history,
  };
}

// ---------------------------------------------------------------------------------------------
// Deciding

const DECISION_STATUS = { approve: 'approved', return: 'returned', reject: 'rejected' };

async function decideInTx(tx, user, id, decision, note) {
  const request = await tx.approval_request.findUnique({
    where: { id },
    include: { role: { select: { code: true } } },
  });
  if (!request) throw notFound('Approval request not found.');
  if (!canDecide(user, request, request.role.code)) {
    throw forbidden(request.requested_by === user.id ? 'You cannot decide your own request.' : undefined);
  }
  const status = DECISION_STATUS[decision];
  // Only a pending request can be decided; the condition stops two people deciding at once.
  const { count } = await tx.approval_request.updateMany({
    where: { id, status: 'pending' },
    data: { status, decided_by: user.id, decided_at: new Date(), decision_note: note ?? null },
  });
  if (count === 0) throw conflict('ALREADY_DECIDED', 'This request was already decided.');

  const handler = handlers.get(request.table_name)?.[decision];
  if (handler) await handler(tx, { ...request, status, decision_note: note ?? null }, user);

  await writeAudit(tx, {
    userId: user.id,
    action: decision,
    tableName: 'approval_request',
    recordId: id,
    changes: { status: { from: 'pending', to: status }, ...(note && { note }) },
  });
}

export async function decide(user, id, { decision, note }) {
  await prisma.$transaction((tx) => decideInTx(tx, user, id, decision, note));
  return get(user, id);
}

/**
 * What `get` and `reopen` need to know: can this decision be taken back, for this kind of request? A kind says how in its
 * approval handler: `reopen` undoes a rejection (a send-back changes nothing unless the kind has a `return` handler),
 * `reopenApproved` undoes an approval (its effects), and `canReopen(db, request)` can refuse a particular record (for
 * example a payment that was cancelled since).
 */
async function reopenable(db, request) {
  const handler = handlers.get(request.table_name);
  let ok = false;
  if (request.status === 'returned') ok = !handler?.return || typeof handler.reopen === 'function'; // a send-back changes nothing unless its kind says so
  else if (request.status === 'rejected') ok = typeof handler?.reopen === 'function'; // a rejection often has effects: only kinds that know how to undo them
  else if (request.status === 'approved') ok = typeof handler?.reopenApproved === 'function'; // an approval has effects: only kinds that know how to undo them
  if (!ok) return false;
  if (request.status === 'returned') return true; // a send-back left the record as it was: nothing to check
  return handler?.canReopen ? Boolean(await handler.canReopen(db, request)) : true;
}

/**
 * Takes back a decision: the request waits again (pending) and can be decided anew. Whoever could decide it (or Admin) may do
 * it, with a reason. A rejection or send-back is undone for the kinds that know how; an approval is undone together with its
 * effects, for the kinds that know how (so far bullion money payments). The earlier decision (who, when, why) is kept in the
 * history.
 */
export async function reopen(user, id, { note }) {
  await prisma.$transaction(async (tx) => {
    const request = await tx.approval_request.findUnique({ where: { id }, include: { role: { select: { code: true } } } });
    if (!request) throw notFound('Approval request not found.');
    if (!canDecide(user, request, request.role.code)) throw forbidden('Only someone who can decide this request, or Admin, can re-open it.');
    if (!['rejected', 'returned', 'approved'].includes(request.status)) {
      throw badRequest('NOT_REOPENABLE', `Only a decided request can be re-opened; this one is ${request.status}.`);
    }
    if (!(await reopenable(tx, request))) throw badRequest('REOPEN_NOT_SUPPORTED', 'This decision cannot be re-opened (this kind of request, or this record as it is now): make a new request.');
    if (request.record_id) {
      const open = await tx.approval_request.findFirst({ where: { table_name: request.table_name, record_id: request.record_id, id: { not: id }, status: { in: ['pending', 'returned'] } }, select: { id: true } });
      if (open) throw conflict('APPROVAL_OPEN', 'This record already has another open approval request.');
    }
    const previous = { status: request.status, decided_by: request.decided_by, decided_at: request.decided_at, note: request.decision_note };
    const { count } = await tx.approval_request.updateMany({ where: { id, status: request.status }, data: { status: 'pending', decided_by: null, decided_at: null, decision_note: null } });
    if (count === 0) throw conflict('ALREADY_DECIDED', 'This request changed meanwhile.');
    const handlerOf = handlers.get(request.table_name);
    const undo = request.status === 'approved' ? handlerOf?.reopenApproved : handlerOf?.reopen;
    if (undo) await undo(tx, { ...request, status: 'pending', decision_note: null }, user);
    await writeAudit(tx, {
      userId: user.id,
      action: 'reopen',
      tableName: 'approval_request',
      recordId: id,
      changes: { status: { from: previous.status, to: 'pending' }, note, previous_decision: previous },
    });
  });
  return get(user, id);
}

/** Approves each request in its own transaction, so one failure does not stop the others. */
export async function bulkApprove(user, { ids, note }) {
  const results = [];
  for (const id of [...new Set(ids)]) {
    try {
      await prisma.$transaction((tx) => decideInTx(tx, user, id, 'approve', note));
      results.push({ id, ok: true });
    } catch (err) {
      results.push({ id, ok: false, code: err.code ?? 'SERVER_ERROR', message: err.message });
    }
  }
  return results;
}

// ---------------------------------------------------------------------------------------------
// The requester's own actions

async function ownOpenRequest(tx, user, id, allowed) {
  const request = await tx.approval_request.findUnique({ where: { id } });
  if (!request || request.requested_by !== user.id) throw notFound('Approval request not found.');
  if (!allowed.includes(request.status)) {
    throw badRequest('WRONG_STATUS', `This request is ${request.status}.`);
  }
  return request;
}

/** After a send-back, the requester edits and sends the request again. */
export async function resubmit(user, id, { proposed_changes, note }) {
  await prisma.$transaction(async (tx) => {
    await ownOpenRequest(tx, user, id, ['returned']);
    await tx.approval_request.update({
      where: { id },
      data: {
        status: 'pending',
        requested_at: new Date(),
        decided_by: null,
        decided_at: null,
        decision_note: null,
        ...(proposed_changes && { proposed_changes }),
      },
    });
    await writeAudit(tx, {
      userId: user.id,
      action: 'resubmit',
      tableName: 'approval_request',
      recordId: id,
      changes: { status: { from: 'returned', to: 'pending' }, ...(note && { note }) },
    });
  });
  return get(user, id);
}

export async function cancel(user, id, { note }) {
  await prisma.$transaction(async (tx) => {
    const request = await ownOpenRequest(tx, user, id, ['pending', 'returned']);
    await tx.approval_request.update({
      where: { id },
      data: { status: 'cancelled', decided_by: user.id, decided_at: new Date(), decision_note: note ?? null },
    });
    const handler = handlers.get(request.table_name)?.cancel;
    if (handler) await handler(tx, { ...request, status: 'cancelled', decision_note: note ?? null }, user);
    await writeAudit(tx, {
      userId: user.id,
      action: 'cancel',
      tableName: 'approval_request',
      recordId: id,
      changes: { status: { from: request.status, to: 'cancelled' }, ...(note && { note }) },
    });
  });
  return get(user, id);
}
