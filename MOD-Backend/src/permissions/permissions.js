// The one place that says what each role may do. The API checks these, and /api/auth/me sends
// the result to the frontend, which builds the menu from it. Keep business_rules.md section 5
// in step with this file.

export const ROLES = Object.freeze({
  ADMIN: 'ADMIN',
  ACCOUNTS: 'ACCOUNTS',
  FINANCE_MANAGER: 'FINANCE_MANAGER',
  INVENTORY_MANAGER: 'INVENTORY_MANAGER',
  INVENTORY_ASSISTANT: 'INVENTORY_ASSISTANT',
  SALES: 'SALES',
  SALES_MANAGER: 'SALES_MANAGER',
});

export const MODULES = Object.freeze(['bullion', 'jewellery']);

// Roles that exist only in one module.
export const ROLE_MODULES = Object.freeze({
  [ROLES.SALES]: ['jewellery'],
  [ROLES.SALES_MANAGER]: ['jewellery'],
});

export const PERMISSIONS = Object.freeze({
  DASHBOARD_VIEW: 'dashboard.view',
  USERS_MANAGE: 'users.manage',
  SETUP_VIEW: 'setup.view', // offices and departments, read only
  SETUP_MANAGE: 'setup.manage', // offices and departments, change
  APPROVALS_VIEW: 'approvals.view',
  AUDIT_VIEW: 'audit.view',
  PARTIES_VIEW: 'parties.view', // suppliers/customers
  PARTIES_MANAGE: 'parties.manage',
  AGENTS_VIEW: 'agents.view',
  AGENTS_MANAGE: 'agents.manage',
  LABS_VIEW: 'labs.view', // laboratories (Setup)
  LABS_MANAGE: 'labs.manage', // Inventory Manager and Admin
  WEIGHT_TYPES_VIEW: 'weight_types.view', // weight types (Setup, bullion)
  WEIGHT_TYPES_MANAGE: 'weight_types.manage', // Inventory Manager and Admin
  BULLION_RATES_VIEW: 'bullion.rates.view',
  BULLION_RATES_MANAGE: 'bullion.rates.manage', // Admin only
  BULLION_RECEPTION_VIEW: 'bullion.reception.view',
  BULLION_RECEPTION_MANAGE: 'bullion.reception.manage',
  BULLION_INVOICE_VIEW: 'bullion.invoice.view',
  BULLION_INVOICE_MANAGE: 'bullion.invoice.manage',
  BULLION_FIXING_VIEW: 'bullion.fixing.view',
  BULLION_FIXING_MANAGE: 'bullion.fixing.manage',
  BULLION_ACCOUNTS_VIEW: 'bullion.accounts.view', // cash/bank accounts
  BULLION_ACCOUNTS_MANAGE: 'bullion.accounts.manage',
  BULLION_PAYMENT_VIEW: 'bullion.payment.view',
  BULLION_PAYMENT_MANAGE: 'bullion.payment.manage',
  BULLION_LEDGER_VIEW: 'bullion.ledger.view',
  BULLION_LEDGER_MANAGE: 'bullion.ledger.manage', // opening balances
  BULLION_STOCK_VIEW: 'bullion.stock.view',
  BULLION_STOCK_MANAGE: 'bullion.stock.manage', // transfers and adjustments
  BULLION_PROCESS_VIEW: 'bullion.process.view', // melting, refining, silver separation
  BULLION_PROCESS_MANAGE: 'bullion.process.manage', // Inventory Manager (and Admin)
  BULLION_PARTY_RATE_VIEW: 'bullion.party_rate.view', // exchange rates assigned to a party
  BULLION_PARTY_RATE_MANAGE: 'bullion.party_rate.manage', // Accounts, Finance, Admin
  BULLION_SWAP_VIEW: 'bullion.swap.view',
  BULLION_SWAP_MANAGE: 'bullion.swap.manage', // party swap settings (default rates: Admin only)
  JEWELLERY_RATES_VIEW: 'jewellery.rates.view',
  JEWELLERY_RATES_MANAGE: 'jewellery.rates.manage', // Sales Manager (own office) and Admin
  JEWELLERY_CATEGORY_VIEW: 'jewellery.category.view',
  JEWELLERY_CATEGORY_MANAGE: 'jewellery.category.manage', // Inventory Manager and Admin
  JEWELLERY_STOCK_VIEW: 'jewellery.stock.view',
  JEWELLERY_STOCK_MANAGE: 'jewellery.stock.manage', // opening stock, transfers, adjustments
  JEWELLERY_PURCHASE_VIEW: 'jewellery.purchase.view',
  JEWELLERY_PURCHASE_MANAGE: 'jewellery.purchase.manage', // Accounts, Finance, Inventory Manager, Admin
  JEWELLERY_FIXING_VIEW: 'jewellery.fixing.view',
  JEWELLERY_FIXING_MANAGE: 'jewellery.fixing.manage', // Accounts, Finance, Admin
  JEWELLERY_SALE_VIEW: 'jewellery.sale.view',
  JEWELLERY_SALE_MANAGE: 'jewellery.sale.manage', // Sales, Sales Manager, Admin
  JEWELLERY_OLD_GOLD_VIEW: 'jewellery.old_gold.view',
  JEWELLERY_OLD_GOLD_MANAGE: 'jewellery.old_gold.manage', // Sales, Sales Manager, Admin
  JEWELLERY_ORDER_VIEW: 'jewellery.order.view',
  JEWELLERY_ORDER_MANAGE: 'jewellery.order.manage', // Sales, Sales Manager, Admin: take, edit, cancel, bill
  JEWELLERY_ORDER_SUPPLY: 'jewellery.order.supply', // Inventory Manager, Accounts, Finance, Admin: send, receive
  JEWELLERY_ACCOUNTS_VIEW: 'jewellery.accounts.view',
  JEWELLERY_ACCOUNTS_MANAGE: 'jewellery.accounts.manage', // Accounts, Finance, Admin
  JEWELLERY_PAYMENT_VIEW: 'jewellery.payment.view',
  JEWELLERY_PAYMENT_MANAGE: 'jewellery.payment.manage', // Sales and Sales Manager: receipts only
  JEWELLERY_INSTALLMENT_MANAGE: 'jewellery.installment.manage', // Sales Manager, Accounts, Finance, Admin
  JEWELLERY_LEDGER_VIEW: 'jewellery.ledger.view', // Sales and Sales Manager too (their offices)
  JEWELLERY_LEDGER_MANAGE: 'jewellery.ledger.manage', // Accounts, Finance, Admin: opening balances
});

const P = PERMISSIONS;
const EVERYONE = [
  P.DASHBOARD_VIEW,
  P.SETUP_VIEW,
  P.APPROVALS_VIEW,
  P.PARTIES_VIEW,
  P.PARTIES_MANAGE,
  P.AGENTS_VIEW,
  P.LABS_VIEW,
  P.WEIGHT_TYPES_VIEW,
  P.BULLION_RATES_VIEW,
  P.JEWELLERY_RATES_VIEW,
  P.JEWELLERY_CATEGORY_VIEW,
];

// Accounts and Finance Manager: invoices, fixing (and payments from A6.2).
const ACCOUNTING = [
  P.BULLION_RECEPTION_VIEW,
  P.BULLION_INVOICE_VIEW,
  P.BULLION_INVOICE_MANAGE,
  P.BULLION_FIXING_VIEW,
  P.BULLION_FIXING_MANAGE,
  P.BULLION_ACCOUNTS_VIEW,
  P.BULLION_ACCOUNTS_MANAGE,
  P.BULLION_PAYMENT_VIEW,
  P.BULLION_PAYMENT_MANAGE,
  P.BULLION_LEDGER_VIEW,
  P.BULLION_LEDGER_MANAGE,
  P.BULLION_STOCK_VIEW,
  P.BULLION_PROCESS_VIEW,
  P.BULLION_PARTY_RATE_VIEW,
  P.BULLION_PARTY_RATE_MANAGE,
  P.BULLION_SWAP_VIEW,
  P.BULLION_SWAP_MANAGE,
  P.JEWELLERY_STOCK_VIEW,
  P.JEWELLERY_PURCHASE_VIEW,
  P.JEWELLERY_PURCHASE_MANAGE,
  P.JEWELLERY_FIXING_VIEW,
  P.JEWELLERY_FIXING_MANAGE,
  P.JEWELLERY_SALE_VIEW,
  P.JEWELLERY_SALE_MANAGE, // wholesale only (checked in the service)
  P.JEWELLERY_OLD_GOLD_VIEW,
  P.JEWELLERY_ORDER_VIEW,
  P.JEWELLERY_ORDER_SUPPLY,
  P.JEWELLERY_ACCOUNTS_VIEW,
  P.JEWELLERY_ACCOUNTS_MANAGE,
  P.JEWELLERY_PAYMENT_VIEW,
  P.JEWELLERY_PAYMENT_MANAGE,
  P.JEWELLERY_INSTALLMENT_MANAGE,
  P.JEWELLERY_LEDGER_VIEW,
  P.JEWELLERY_LEDGER_MANAGE,
];
const INVENTORY = [
  P.BULLION_RECEPTION_VIEW,
  P.BULLION_RECEPTION_MANAGE,
  P.BULLION_STOCK_VIEW,
  P.BULLION_STOCK_MANAGE,
  P.BULLION_PROCESS_VIEW,
  P.JEWELLERY_STOCK_VIEW,
  P.JEWELLERY_STOCK_MANAGE,
  P.JEWELLERY_OLD_GOLD_VIEW,
];

const SELLING = [
  P.JEWELLERY_STOCK_VIEW,
  P.JEWELLERY_SALE_VIEW,
  P.JEWELLERY_SALE_MANAGE,
  P.JEWELLERY_OLD_GOLD_VIEW,
  P.JEWELLERY_OLD_GOLD_MANAGE,
  P.JEWELLERY_ORDER_VIEW,
  P.JEWELLERY_ORDER_MANAGE,
  P.JEWELLERY_ACCOUNTS_VIEW,
  P.JEWELLERY_PAYMENT_VIEW,
  P.JEWELLERY_PAYMENT_MANAGE,
  P.JEWELLERY_LEDGER_VIEW,
];

const ROLE_PERMISSIONS = {
  [ROLES.ADMIN]: Object.values(P),
  [ROLES.ACCOUNTS]: [...EVERYONE, P.AGENTS_MANAGE, ...ACCOUNTING],
  [ROLES.FINANCE_MANAGER]: [...EVERYONE, P.AGENTS_MANAGE, ...ACCOUNTING],
  [ROLES.INVENTORY_MANAGER]: [...EVERYONE, ...INVENTORY, P.LABS_MANAGE, P.WEIGHT_TYPES_MANAGE, P.BULLION_PROCESS_MANAGE, P.JEWELLERY_CATEGORY_MANAGE, P.JEWELLERY_PURCHASE_VIEW, P.JEWELLERY_PURCHASE_MANAGE, P.JEWELLERY_ORDER_VIEW, P.JEWELLERY_ORDER_SUPPLY],
  [ROLES.INVENTORY_ASSISTANT]: [...EVERYONE, ...INVENTORY],
  [ROLES.SALES]: [...EVERYONE, ...SELLING],
  [ROLES.SALES_MANAGER]: [...EVERYONE, P.JEWELLERY_RATES_MANAGE, ...SELLING, P.JEWELLERY_INSTALLMENT_MANAGE],
};

const SALES_ONLY = new Set([ROLES.SALES, ROLES.SALES_MANAGER]);

/** Sales and Sales Manager see only customers; any other role (in any module) sees suppliers too. */
export const seesSuppliers = (user) => user.roles.some((r) => !SALES_ONLY.has(r.code));

// Which offices a role sees: all, its own office, or its own department.
export const SCOPE = Object.freeze({ ALL: 'all', LOCATION: 'location', DEPARTMENT: 'department' });
const ROLE_SCOPE = {
  [ROLES.ADMIN]: SCOPE.ALL,
  [ROLES.ACCOUNTS]: SCOPE.ALL,
  [ROLES.FINANCE_MANAGER]: SCOPE.ALL,
  [ROLES.INVENTORY_MANAGER]: SCOPE.LOCATION,
  [ROLES.INVENTORY_ASSISTANT]: SCOPE.LOCATION,
  [ROLES.SALES]: SCOPE.LOCATION,
  [ROLES.SALES_MANAGER]: SCOPE.DEPARTMENT,
};

// Approval areas and their managers.
export const AREAS = Object.freeze({ MONEY: 'money', STOCK: 'stock', SALES: 'sales', MASTER: 'master' });
const AREA_APPROVER = {
  [AREAS.MONEY]: ROLES.FINANCE_MANAGER,
  [AREAS.STOCK]: ROLES.INVENTORY_MANAGER,
  [AREAS.SALES]: ROLES.SALES_MANAGER,
};
const LINE_MANAGER = {
  [ROLES.ACCOUNTS]: ROLES.FINANCE_MANAGER,
  [ROLES.INVENTORY_ASSISTANT]: ROLES.INVENTORY_MANAGER,
  [ROLES.SALES]: ROLES.SALES_MANAGER,
};
const MANAGER_ROLES = new Set([ROLES.FINANCE_MANAGER, ROLES.INVENTORY_MANAGER, ROLES.SALES_MANAGER]);

// user.roles is a list of { code, module } where module is bullion, jewellery or all.
export function rolesIn(user, module) {
  return user.roles
    .filter((r) => !module || module === 'shared' || r.module === 'all' || r.module === module)
    .map((r) => r.code);
}

export const isAdmin = (user) => user.roles.some((r) => r.code === ROLES.ADMIN);

export function permissionsFor(user, module) {
  const set = new Set();
  for (const code of rolesIn(user, module)) for (const p of ROLE_PERMISSIONS[code] ?? []) set.add(p);
  return [...set].sort();
}

export const can = (user, permission, module) =>
  isAdmin(user) || permissionsFor(user, module).includes(permission);

// The widest scope the user's roles give in a module.
export function scopeFor(user, module) {
  const scopes = rolesIn(user, module).map((c) => ROLE_SCOPE[c]);
  if (scopes.includes(SCOPE.ALL)) return { type: SCOPE.ALL };
  if (scopes.includes(SCOPE.LOCATION)) return { type: SCOPE.LOCATION, locationId: user.location_id };
  if (scopes.includes(SCOPE.DEPARTMENT)) {
    return { type: SCOPE.DEPARTMENT, locationId: user.location_id, departmentId: user.department_id };
  }
  return { type: 'none' };
}

/**
 * Which role must approve a record this user creates, or null when none is needed.
 * - always: a fixed approver whoever creates it (for example swap charges always go to Finance).
 * - area: money, stock or sales go to that area's manager; a manager's own area needs none.
 * - master (new suppliers/customers): the creator's line manager; managers need none.
 * Admin never needs approval except for an `always` rule.
 */
export function resolveApprover(user, module, { area, always } = {}) {
  if (always) return always;
  const codes = rolesIn(user, module);
  if (codes.includes(ROLES.ADMIN)) return null;
  if (area === AREAS.MASTER) {
    if (codes.some((c) => MANAGER_ROLES.has(c))) return null;
    for (const c of [ROLES.ACCOUNTS, ROLES.INVENTORY_ASSISTANT, ROLES.SALES]) {
      if (codes.includes(c)) return LINE_MANAGER[c];
    }
    return ROLES.ADMIN;
  }
  const approver = AREA_APPROVER[area];
  if (!approver) throw new Error(`Unknown approval area: ${area}`);
  return codes.includes(approver) ? null : approver;
}

/** Can this user decide this approval request? Admin decides anything, except their own. */
export function canDecide(user, request, approverRoleCode) {
  if (request.requested_by === user.id) return false;
  if (isAdmin(user)) return true;
  if (!rolesIn(user, request.module).includes(approverRoleCode)) return false;
  if (approverRoleCode === ROLES.INVENTORY_MANAGER && request.location_id) {
    return request.location_id === user.location_id;
  }
  if (approverRoleCode === ROLES.SALES_MANAGER && request.department_id) {
    return request.department_id === user.department_id;
  }
  return true;
}
