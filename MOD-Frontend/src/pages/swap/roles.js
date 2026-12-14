// Who may do what on the Swap page (the server checks again).
const rolesOf = (user) => user?.access?.bullion?.roles ?? [];

/** Finance and Admin decide swap charges. */
export const canDecide = (user) => rolesOf(user).some((r) => r === 'FINANCE_MANAGER' || r === 'ADMIN');

/** Only Admin sets default swap rates and runs the daily job by hand. */
export const isAdmin = (user) => rolesOf(user).includes('ADMIN');

export const PCT = /^-?\d+(\.\d{1,4})?$/;
export const pct = (v) => (v == null ? '—' : `${Number(v) > 0 ? '+' : ''}${Number(v)}%`);
