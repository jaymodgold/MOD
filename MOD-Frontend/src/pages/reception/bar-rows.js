// Bar rows for the reception bar table (see bars.jsx).
import { fineWeight, karatToPurity } from './calc';

const W3 = /^\d+(\.\d{1,3})?$/;
export const n = (v) => (v === '' || v == null ? null : Number(v));
export const pure = (w, k) => fineWeight(n(w), karatToPurity(n(k)));
const karat = (v) => (v == null ? '' : String(Number(v)));

let seq = 0;
/** A new editable row; `karat` starts with the reception's agreed carat. */
export const newBar = (k = '') => ({ key: `n${++seq}`, weight: '', karat: k ?? '' });
/** Saved piece → editable row. */
export const toRow = (item) => ({ key: `i${item.id}`, id: item.id, weight: item.declared_gross_weight_g == null ? '' : String(Number(item.declared_gross_weight_g)), karat: karat(item.declared_karat), status: item.status, locked: item.status === 'invoiced', tested: item.status !== 'received' || item.latest_lab != null });

/** Saved items vs edited rows → the API calls needed: { add, change, remove }. */
export function diffBars(items, rows) {
  const byId = new Map(items.map((i) => [i.id, toRow(i)]));
  const kept = new Set(rows.filter((r) => r.id).map((r) => r.id));
  return {
    add: rows.filter((r) => !r.id),
    change: rows.filter((r) => r.id && !r.locked && (byId.get(r.id)?.weight !== r.weight || byId.get(r.id)?.karat !== r.karat)),
    remove: items.filter((i) => !kept.has(i.id)),
  };
}
/** Row → API piece. */
// Water weight and density come only from an image reading; they follow the weight they were read with.
export const toPiece = (r) => ({ item_type: 'bar', declared_gross_weight_g: r.weight, declared_karat: r.karat === '' ? null : r.karat, ...(r.water && { declared_water_weight_g: r.water }), ...(r.density && { declared_density: r.density }) });

/** Problems per row key: { weight?, karat? }. Empty when all rows are fine. */
export function checkBars(rows, t) {
  const errors = {};
  for (const r of rows) {
    const e = {};
    if (!r.weight) e.weight = t('signIn.required');
    else if (!W3.test(r.weight) || Number(r.weight) <= 0) e.weight = t('bars.badWeight');
    // The carat is optional: a bar without one is saved, and has no pure weight until the lab tests it.
    if (r.karat && (!W3.test(r.karat) || Number(r.karat) <= 0 || Number(r.karat) > 24)) e.karat = t('bars.badKarat');
    if (Object.keys(e).length) errors[r.key] = e;
  }
  return errors;
}
