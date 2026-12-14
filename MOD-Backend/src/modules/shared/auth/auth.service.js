import { prisma } from '../../../config/prisma.js';
import { loadSessionUser } from '../../../middlewares/auth.js';
import { MODULES, permissionsFor, rolesIn, scopeFor } from '../../../permissions/permissions.js';
import { writeAudit } from '../../../utils/audit.js';
import { badRequest, unauthorized } from '../../../utils/errors.js';
import { fakeVerify, hashPassword, verifyPassword } from '../../../utils/password.js';

const WRONG = 'Wrong username or password.';

export async function login({ username, password }) {
  const row = await prisma.user.findUnique({
    where: { username },
    select: { id: true, password_hash: true, is_active: true },
  });
  if (!row) {
    await fakeVerify(password);
    throw unauthorized(WRONG);
  }
  const ok = await verifyPassword(password, row.password_hash);
  if (!ok || !row.is_active) throw unauthorized(WRONG);

  await prisma.$transaction([
    prisma.user.update({ where: { id: row.id }, data: { last_login_at: new Date() } }),
    writeAudit(prisma, { userId: row.id, action: 'login', tableName: 'user', recordId: row.id }),
  ]);
  return loadSessionUser(row.id);
}

export async function changePassword(user, { currentPassword, newPassword }) {
  const row = await prisma.user.findUnique({ where: { id: user.id }, select: { password_hash: true } });
  if (!(await verifyPassword(currentPassword, row.password_hash))) {
    throw badRequest('WRONG_PASSWORD', 'The current password is wrong.');
  }
  const password_hash = await hashPassword(newPassword);
  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: user.id },
      data: {
        password_hash,
        must_change_password: false,
        token_version: { increment: 1 }, // signs out other sessions
        updated_at: new Date(),
        updated_by: user.id,
      },
    });
    await writeAudit(tx, { userId: user.id, action: 'change_password', tableName: 'user', recordId: user.id });
  });
  return loadSessionUser(user.id);
}

// What the frontend needs to draw the app: who, which modules, and permissions per module.
export async function describe(user) {
  const [location, department] = await Promise.all([
    user.location_id
      ? prisma.location.findUnique({ where: { id: user.location_id }, select: { id: true, code: true, name: true, currency_code: true, bullion_inventory_only: true } })
      : null,
    user.department_id
      ? prisma.department.findUnique({ where: { id: user.department_id }, select: { id: true, code: true, name: true } })
      : null,
  ]);
  const modules = MODULES.filter((m) => rolesIn(user, m).length > 0);
  return {
    id: user.id,
    username: user.username,
    firstName: user.first_name,
    lastName: user.last_name,
    mustChangePassword: user.must_change_password,
    location,
    department,
    roles: user.roles,
    modules,
    access: Object.fromEntries(
      modules.map((m) => [m, { roles: rolesIn(user, m), permissions: permissionsFor(user, m), scope: scopeFor(user, m) }]),
    ),
  };
}
