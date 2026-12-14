import { prisma } from '../config/prisma.js';
import { COOKIE_NAME, verifySession } from '../utils/token.js';
import { forbidden, unauthorized } from '../utils/errors.js';

// Loads the signed-in user with active roles: { id, ..., roles: [{ code, module }] }.
export async function loadSessionUser(id) {
  const user = await prisma.user.findUnique({
    where: { id },
    select: {
      id: true,
      username: true,
      first_name: true,
      last_name: true,
      location_id: true,
      department_id: true,
      is_active: true,
      must_change_password: true,
      token_version: true,
      user_role_user_role_user_idTouser: {
        where: { is_active: true, role: { is_active: true } },
        select: { module: true, role: { select: { code: true } } },
      },
    },
  });
  if (!user) return null;
  const { user_role_user_role_user_idTouser: rows, ...rest } = user;
  return { ...rest, roles: rows.map((r) => ({ code: r.role.code, module: r.module })) };
}

/** Requires a valid session cookie whose token version still matches the user. */
export async function requireAuth(req, _res, next) {
  const token = req.cookies?.[COOKIE_NAME];
  if (!token) throw unauthorized();
  let payload;
  try {
    payload = verifySession(token);
  } catch {
    throw unauthorized('Your session has ended. Please sign in again.');
  }
  const user = await loadSessionUser(Number(payload.sub));
  if (!user || !user.is_active || user.token_version !== payload.tv) {
    throw unauthorized('Your session has ended. Please sign in again.');
  }
  req.user = user;
  next();
}

/** Used on every route except sign-in, sign-out, me and change-password. */
export function requirePasswordChanged(req, _res, next) {
  if (req.user?.must_change_password) {
    throw forbidden('Please change your password first.', 'PASSWORD_CHANGE_REQUIRED');
  }
  next();
}

/** requireAuth followed by requirePasswordChanged: the normal guard for app routes. */
export const signedIn = [requireAuth, requirePasswordChanged];
