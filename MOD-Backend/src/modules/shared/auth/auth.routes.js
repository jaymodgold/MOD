import { Router } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { env } from '../../../config/env.js';
import { requireAuth } from '../../../middlewares/auth.js';
import { validate } from '../../../middlewares/validate.js';
import * as controller from './auth.controller.js';
import { changePasswordBody, loginBody } from './auth.validation.js';

// Limits failed sign-ins per address and username (successful ones are not counted).
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: env.LOGIN_RATE_LIMIT,
  skipSuccessfulRequests: true,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: (req) => `${ipKeyGenerator(req.ip)}|${String(req.body?.username ?? '').toLowerCase()}`,
  handler: (_req, res) =>
    res.status(429).json({ error: { code: 'TOO_MANY_ATTEMPTS', message: 'Too many attempts. Try again in 15 minutes.' } }),
});

const router = Router();
router.post('/login', loginLimiter, validate({ body: loginBody }), controller.login);
router.post('/logout', controller.logout);
// These work while a password change is still required.
router.get('/me', requireAuth, controller.me);
router.post('/change-password', requireAuth, validate({ body: changePasswordBody }), controller.changePassword);

export default router;
