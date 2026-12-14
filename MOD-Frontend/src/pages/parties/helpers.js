// Shared bits for the suppliers & customers screens.
const SALES_ONLY = new Set(['SALES', 'SALES_MANAGER']);

/** Sales roles see and add customers only (the API enforces the same rule). */
export const seesSuppliers = (user) => (user?.roles ?? []).some((r) => !SALES_ONLY.has(r.code));

export const LEDGER_PERM = { bullion: 'bullion.ledger.view', jewellery: 'jewellery.ledger.view' };

/** Money balances per currency, e.g. { XOF: '-1000' } → [['XOF', -1000]] (never converted). */
export const entries = (obj) => Object.entries(obj ?? {}).map(([k, v]) => [k, Number(v)]);
