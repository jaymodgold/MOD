// Allocation of a new price fixing (same order as the server): the party's open unfixed invoices,
// oldest first, never above an invoice's unfixed grams. What is left stays open on the fixing.

const round3 = (v) => Math.round(v * 1000) / 1000;
export const GRAMS = /^\d+(\.\d{1,3})?$/;
export const RATE = /^\d+(\.\d{1,8})?$/; // a rate per gram: 8 decimals

/** { [invoiceId]: 'grams' } filled in order from `weight`. */
export function autoFill(invoices, weight) {
  let left = Number(weight) || 0;
  const out = {};
  for (const inv of invoices) {
    if (left <= 0) break;
    const take = Math.min(Number(inv.open_g) || 0, left);
    if (take <= 0) continue;
    out[inv.id] = String(round3(take));
    left = round3(left - take);
  }
  return out;
}

export const allocated = (values) => round3(Object.values(values).reduce((a, v) => a + (Number(v) || 0), 0));

export const toAllocations = (values) =>
  Object.entries(values)
    .filter(([, v]) => Number(v) > 0)
    .map(([id, v]) => ({ invoice_id: Number(id), weight_g: v }));

/** Fixing side for an invoice type, and back. */
export const SIDE_FOR = { purchase: 'buy', sale: 'sell' };
export const STATUSES = ['pending', 'open', 'partly_allocated', 'allocated', 'rejected', 'cancelled'];
