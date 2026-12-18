import { pctFromPpt } from '@/lib/format';

// Refining helpers: permissions, output rows and the in/out/loss sums (the API checks the same).

export const TYPES = ['melting', 'refining', 'silver_separation'];
export const STATUSES = ['open', 'completed', 'cancelled'];

const perms = (user) => user?.access?.bullion?.permissions ?? [];
export const canManage = (user) => perms(user).includes('bullion.process.manage');
export const canLink = (user) => canManage(user) || perms(user).includes('bullion.invoice.manage');

const GRAMS = /^\d+(\.\d{1,3})?$/;
const PPT = /^\d{1,4}(\.\d{1,2})?$/; // purity is typed in per mille (‰)
// Half up, with a nudge for binary fractions (88.4115 must give 88.412, as the API does).
const r3 = (n) => Math.sign(n) * (Math.round(Math.abs(n) * 1000 + 1e-7) / 1000);

export const blankRow = (metal) => ({ metal, item_type: 'bar', gross: '', net: '', purity: '', serial: '', refiner: '' });

/** Fine grams of an output row (net, or gross when net is empty), or null. */
export function rowFine(o) {
  const w = o.net || o.gross;
  if (!GRAMS.test(w) || !PPT.test(o.purity)) return null;
  return r3((Number(w) * Number(o.purity)) / 1000);
}

/** Row is complete and consistent. */
export function rowOk(o) {
  if (!GRAMS.test(o.gross) || Number(o.gross) <= 0) return false;
  if (!PPT.test(o.purity) || Number(o.purity) <= 0 || Number(o.purity) > 1000) return false;
  if (o.net && (!GRAMS.test(o.net) || Number(o.net) <= 0 || Number(o.net) > Number(o.gross))) return false;
  return true;
}

/** Output fine per metal. */
export function outFine(rows) {
  const out = {};
  for (const o of rows) out[o.metal] = r3((out[o.metal] ?? 0) + (rowFine(o) ?? 0));
  return out;
}

/** Row → API output. */
export const toOutput = (o) => ({
  metal: o.metal,
  item_type: o.item_type,
  gross_weight_g: o.gross,
  ...(o.net && { net_weight_g: o.net }),
  purity_pct: pctFromPpt(o.purity), // the server stores a percentage
  serial_no: o.serial.trim() || null,
  refiner_name: o.refiner.trim() || null,
});

/** Pieces that may go into a job: in stock, company-owned. */
export const refinable = (r) => r.status === 'in_stock' && !r.held_for_party;
