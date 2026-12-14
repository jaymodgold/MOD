// Who may act on a transfer (the API checks the same).

const roles = (user) => user?.access?.bullion?.roles ?? [];
const allOffices = (user) => user?.access?.bullion?.scope?.type === 'all';
const perms = (user) => user?.access?.bullion?.permissions ?? [];
const manage = (user) => perms(user).includes('bullion.stock.manage');

/** The receiving office's Inventory Manager (or Admin) confirms arrival of a transfer in transit. */
export const canReceive = (user, tr) =>
  tr.state === 'in_transit' && manage(user) && roles(user).some((r) => r === 'INVENTORY_MANAGER' || r === 'ADMIN') && (allOffices(user) || user?.location?.id === tr.to.id);

/** The sending office stops a transfer that has not arrived. */
export const canCancel = (user, tr) => (tr.state === 'waiting_approval' || tr.state === 'in_transit') && manage(user) && (allOffices(user) || user?.location?.id === tr.from.id);

/** Difference received − sent, or null before arrival. */
export const difference = (tr) => (tr.received_weight_g == null || tr.weight_g == null ? null : Math.round((Number(tr.received_weight_g) - Number(tr.weight_g)) * 1000) / 1000);

export const noteHref = (ids) => `/print/bullion/transfer-note?ids=${ids.join(',')}`;
