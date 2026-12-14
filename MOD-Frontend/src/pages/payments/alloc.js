// Allocation table of a new payment (B4.2), same order as the server: the party's open invoices
// first, then overpaid ones of the other kind (refunds), oldest first; never above an invoice's
// open amount. Only invoices in the payment's currency are filled automatically.

const round2 = (v) => Math.round(v * 100) / 100;
export const MONEY = /^\d+(\.\d{1,2})?$/;
export const GRAMS = /^\d+(\.\d{1,3})?$/;

/** { [invoiceId]: 'amount' } filled oldest first from `amount`. */
export function autoFill(invoices, amount, currency) {
  let left = Number(amount) || 0;
  const out = {};
  const order = [...invoices.filter((i) => !i.refund), ...invoices.filter((i) => i.refund)];
  for (const inv of order) {
    if (left <= 0) break;
    if (currency && inv.currency_code !== currency) continue;
    const take = Math.min(Number(inv.open_amount) || 0, left);
    if (take <= 0) continue;
    out[inv.id] = String(round2(take));
    left = round2(left - take);
  }
  return out;
}

/** Sum of typed allocations. */
export const allocated = (values) => round2(Object.values(values).reduce((a, v) => a + (Number(v) || 0), 0));

/** Allocations to send: only filled rows. */
export const toAllocations = (values, metal) =>
  Object.entries(values)
    .filter(([, v]) => Number(v) > 0)
    .map(([id, v]) => ({ invoice_id: Number(id), ...(metal ? { weight_g: v } : { amount: v }) }));

export const METHODS = ['cash', 'bank_transfer', 'cheque', 'mobile_money', 'metal'];
/** Account type a money method uses (as the server). */
export const ACCOUNT_FOR = { cash: 'cash', bank_transfer: 'bank', cheque: 'bank', mobile_money: 'mobile_money' };
