import { scopeFor, SCOPE } from './permissions.js';
import { badRequest, notFound } from '../utils/errors.js';

/** Prisma filter limiting records to the offices this user may see in a module. */
export function officeWhere(user, module, field = 'location_id') {
  const scope = scopeFor(user, module);
  if (scope.type === SCOPE.ALL) return {};
  if (!scope.locationId) return { [field]: -1 }; // no office: sees nothing
  return { [field]: scope.locationId };
}

/** Throws 404 when the record's office is outside the user's scope (do not reveal it exists). */
export function assertOfficeAccess(user, module, locationId, what = 'Record') {
  const where = officeWhere(user, module);
  if ('location_id' in where && where.location_id !== locationId) throw notFound(`${what} not found.`);
}

/**
 * The office a new document belongs to: users limited to their office always use it;
 * all-office users (Admin, Accounts, Finance) must say which office.
 */
export function officeForNew(user, module, requested) {
  const scope = scopeFor(user, module);
  if (scope.type === SCOPE.ALL) {
    if (!requested) throw badRequest('OFFICE_REQUIRED', 'Choose the office.');
    return requested;
  }
  if (!scope.locationId) throw badRequest('NO_OFFICE', 'Your user has no office. Ask Admin to set one.');
  if (requested && requested !== scope.locationId) {
    throw badRequest('OTHER_OFFICE', 'You can only work in your own office.');
  }
  return scope.locationId;
}
