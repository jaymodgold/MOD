import { clearSessionCookie, setSessionCookie } from '../../../utils/token.js';
import * as service from './auth.service.js';

export async function login(req, res) {
  const user = await service.login(req.valid.body);
  setSessionCookie(res, user);
  res.json({ user: await service.describe(user) });
}

export function logout(_req, res) {
  clearSessionCookie(res);
  res.status(204).end();
}

export async function me(req, res) {
  res.json({ user: await service.describe(req.user) });
}

export async function changePassword(req, res) {
  const user = await service.changePassword(req.user, req.valid.body);
  setSessionCookie(res, user);
  res.json({ user: await service.describe(user) });
}
