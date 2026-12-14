import { prisma } from '../../../config/prisma.js';
import { ROLE_MODULES, ROLES } from '../../../permissions/permissions.js';
import { diff, writeAudit } from '../../../utils/audit.js';
import { badRequest, notFound } from '../../../utils/errors.js';
import { hashPassword } from '../../../utils/password.js';

const select = {
  id: true,
  first_name: true,
  last_name: true,
  username: true,
  phone: true,
  email: true,
  location_id: true,
  department_id: true,
  is_active: true,
  must_change_password: true,
  last_login_at: true,
  created_at: true,
  updated_at: true,
  location_user_location_idTolocation: { select: { id: true, code: true, name: true } },
  department_user_department_idTodepartment: { select: { id: true, code: true, name: true } },
  user_role_user_role_user_idTouser: {
    where: { is_active: true },
    orderBy: { id: 'asc' },
    select: { id: true, module: true, role: { select: { code: true, name: true } } },
  },
};

function present(u) {
  const {
    location_user_location_idTolocation: location,
    department_user_department_idTodepartment: department,
    user_role_user_role_user_idTouser: roles,
    ...rest
  } = u;
  return {
    ...rest,
    location,
    department,
    roles: roles.map((r) => ({ id: r.id, role_code: r.role.code, role_name: r.role.name, module: r.module })),
  };
}

export async function list({ search, status, location_id }) {
  const where = {
    ...(status === 'active' && { is_active: true }),
    ...(status === 'inactive' && { is_active: false }),
    ...(location_id && { location_id }),
    ...(search && {
      OR: ['first_name', 'last_name', 'username', 'email', 'phone'].map((f) => ({
        [f]: { contains: search, mode: 'insensitive' },
      })),
    }),
  };
  const rows = await prisma.user.findMany({ where, select, orderBy: [{ first_name: 'asc' }, { last_name: 'asc' }] });
  return rows.map(present);
}

export async function get(id) {
  const row = await prisma.user.findUnique({ where: { id }, select });
  if (!row) throw notFound('User not found.');
  return present(row);
}

export async function listRoles() {
  const rows = await prisma.role.findMany({
    where: { is_active: true },
    orderBy: { id: 'asc' },
    select: { id: true, code: true, name: true, requires_location: true, requires_department: true },
  });
  return rows.map((r) => ({ ...r, modules: ROLE_MODULES[r.code] ?? ['bullion', 'jewellery', 'all'] }));
}

// Checks office/department and role rules. Returns the role rows to use.
async function checkAssignment(db, { location_id, department_id, roles }) {
  if (department_id) {
    if (!location_id) throw badRequest('DEPARTMENT_NEEDS_OFFICE', 'Choose an office before a department.');
    const dep = await db.department.findUnique({ where: { id: department_id }, select: { location_id: true } });
    if (!dep) throw badRequest('BAD_REFERENCE', 'Department not found.');
    if (dep.location_id !== location_id) {
      throw badRequest('DEPARTMENT_OFFICE_MISMATCH', 'The department must belong to the chosen office.');
    }
  }
  if (location_id && !(await db.location.findUnique({ where: { id: location_id }, select: { id: true } }))) {
    throw badRequest('BAD_REFERENCE', 'Office not found.');
  }
  if (!roles) return null;

  const unique = [...new Map(roles.map((r) => [`${r.role_code}|${r.module}`, r])).values()];
  const roleRows = await db.role.findMany({ where: { code: { in: unique.map((r) => r.role_code) }, is_active: true } });
  const byCode = new Map(roleRows.map((r) => [r.code, r]));
  for (const r of unique) {
    const role = byCode.get(r.role_code);
    if (!role) throw badRequest('UNKNOWN_ROLE', `Unknown role: ${r.role_code}`);
    const allowed = ROLE_MODULES[role.code];
    if (allowed && !allowed.includes(r.module)) {
      throw badRequest('ROLE_MODULE', `${role.name} is only for: ${allowed.join(', ')}.`);
    }
    if (role.requires_location && !location_id) {
      throw badRequest('ROLE_NEEDS_OFFICE', `${role.name} needs an office.`);
    }
    if (role.requires_department && !department_id) {
      throw badRequest('ROLE_NEEDS_DEPARTMENT', `${role.name} needs a department.`);
    }
  }
  return unique.map((r) => ({ role_id: byCode.get(r.role_code).id, module: r.module, role_code: r.role_code }));
}

async function currentAssignments(db, userId) {
  return db.user_role.findMany({
    where: { user_id: userId, is_active: true },
    select: { id: true, role_id: true, module: true, role: { select: { code: true } } },
  });
}

export async function create(actor, data) {
  const { roles, temporary_password, ...fields } = data;
  const password_hash = await hashPassword(temporary_password);
  const id = await prisma.$transaction(async (tx) => {
    const assignments = await checkAssignment(tx, { ...fields, roles });
    const user = await tx.user.create({
      data: { ...fields, password_hash, must_change_password: true, created_by: actor.id, updated_by: actor.id },
    });
    await tx.user_role.createMany({
      data: assignments.map((a) => ({
        user_id: user.id,
        role_id: a.role_id,
        module: a.module,
        created_by: actor.id,
        updated_by: actor.id,
      })),
    });
    await writeAudit(tx, {
      userId: actor.id,
      action: 'create',
      tableName: 'user',
      recordId: user.id,
      changes: { ...fields, roles: assignments.map(({ role_code, module }) => ({ role_code, module })) },
    });
    return user.id;
  });
  return get(id);
}

export async function update(actor, id, data) {
  await prisma.$transaction(async (tx) => {
    const before = await tx.user.findUnique({ where: { id } });
    if (!before) throw notFound('User not found.');
    if (id === actor.id && data.is_active === false) {
      throw badRequest('SELF_DEACTIVATE', 'You cannot deactivate your own account.');
    }
    const location_id = data.location_id !== undefined ? data.location_id : before.location_id;
    const department_id = data.department_id !== undefined ? data.department_id : before.department_id;
    await checkAssignment(tx, { location_id, department_id });

    // The user's current roles must still fit the new office and department.
    const current = await currentAssignments(tx, id);
    const roleRows = await tx.role.findMany({ where: { id: { in: current.map((c) => c.role_id) } } });
    for (const role of roleRows) {
      if (role.requires_location && !location_id) throw badRequest('ROLE_NEEDS_OFFICE', `${role.name} needs an office.`);
      if (role.requires_department && !department_id) {
        throw badRequest('ROLE_NEEDS_DEPARTMENT', `${role.name} needs a department.`);
      }
    }

    const changes = diff(before, data);
    if (Object.keys(changes).length === 0) return;
    await tx.user.update({
      where: { id },
      data: {
        ...data,
        // Deactivating, or moving office, ends the user's sessions.
        ...((data.is_active === false || changes.location_id || changes.department_id) && { token_version: { increment: 1 } }),
        updated_at: new Date(),
        updated_by: actor.id,
      },
    });
    await writeAudit(tx, { userId: actor.id, action: 'update', tableName: 'user', recordId: id, changes });
  });
  return get(id);
}

export async function setRoles(actor, id, roles) {
  await prisma.$transaction(async (tx) => {
    const user = await tx.user.findUnique({ where: { id }, select: { location_id: true, department_id: true } });
    if (!user) throw notFound('User not found.');
    const wanted = await checkAssignment(tx, { ...user, roles });
    if (id === actor.id && !wanted.some((w) => w.role_code === ROLES.ADMIN)) {
      throw badRequest('SELF_ADMIN', 'You cannot remove your own Admin role.');
    }
    const current = await currentAssignments(tx, id);
    const key = (r) => `${r.role_id}|${r.module}`;
    const wantedKeys = new Set(wanted.map(key));
    const currentKeys = new Set(current.map(key));
    const removed = current.filter((c) => !wantedKeys.has(key(c)));
    const added = wanted.filter((w) => !currentKeys.has(key(w)));
    if (!removed.length && !added.length) return;

    const now = new Date();
    if (removed.length) {
      // Removing a role keeps its history.
      await tx.user_role.updateMany({
        where: { id: { in: removed.map((r) => r.id) } },
        data: { is_active: false, revoked_at: now, revoked_by: actor.id, updated_at: now, updated_by: actor.id },
      });
    }
    if (added.length) {
      await tx.user_role.createMany({
        data: added.map((a) => ({ user_id: id, role_id: a.role_id, module: a.module, created_by: actor.id, updated_by: actor.id })),
      });
    }
    await tx.user.update({ where: { id }, data: { token_version: { increment: 1 } } });
    await writeAudit(tx, {
      userId: actor.id,
      action: 'set_roles',
      tableName: 'user',
      recordId: id,
      changes: {
        added: added.map(({ role_code, module }) => ({ role_code, module })),
        removed: removed.map((r) => ({ role_code: r.role.code, module: r.module })),
      },
    });
  });
  return get(id);
}

export async function resetPassword(actor, id, temporaryPassword) {
  const password_hash = await hashPassword(temporaryPassword);
  await prisma.$transaction(async (tx) => {
    const exists = await tx.user.findUnique({ where: { id }, select: { id: true } });
    if (!exists) throw notFound('User not found.');
    await tx.user.update({
      where: { id },
      data: {
        password_hash,
        must_change_password: true,
        token_version: { increment: 1 },
        updated_at: new Date(),
        updated_by: actor.id,
      },
    });
    await writeAudit(tx, { userId: actor.id, action: 'reset_password', tableName: 'user', recordId: id });
  });
}
