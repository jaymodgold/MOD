import { can } from '../permissions/permissions.js';
import { forbidden } from '../utils/errors.js';

/**
 * Requires a permission.
 * - fixedModule: for bullion or jewellery routes; only roles in that module (or 'all') count.
 * - otherwise the module comes from the `X-Module` header (the switcher); without the header
 *   any module counts (shared screens such as offices and suppliers/customers).
 */
export const requirePermission = (permission, fixedModule) => (req, _res, next) => {
  const module = fixedModule || req.get('x-module') || undefined;
  if (!can(req.user, permission, module)) throw forbidden();
  next();
};
