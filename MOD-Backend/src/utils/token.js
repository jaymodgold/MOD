import jwt from 'jsonwebtoken';
import { env, isProduction } from '../config/env.js';

export const COOKIE_NAME = 'mod_session';

export function signSession(user) {
  return jwt.sign({ sub: String(user.id), tv: user.token_version }, env.JWT_SECRET, {
    expiresIn: env.JWT_EXPIRES_IN,
  });
}

export function verifySession(token) {
  return jwt.verify(token, env.JWT_SECRET);
}

export const cookieOptions = () => ({
  httpOnly: true,
  sameSite: 'strict',
  secure: isProduction,
  path: '/',
});

export function setSessionCookie(res, user) {
  const token = signSession(user);
  const { exp } = jwt.decode(token);
  res.cookie(COOKIE_NAME, token, { ...cookieOptions(), expires: new Date(exp * 1000) });
}

export function clearSessionCookie(res) {
  res.clearCookie(COOKIE_NAME, cookieOptions());
}
