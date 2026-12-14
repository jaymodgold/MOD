// Ledger import helpers (B17).
export const AREAS = ['suppliers', 'receptions', 'lots', 'invoices', 'payments', 'purity_reports', 'deliveries'];

const LISTS = ['suppliers', 'receptions', 'invoices', 'payments', 'lots', 'deliveries', 'labs', 'locations', 'parties', 'groups'];

/** The backup object, or null when the text is not a Gold Settlement Ledger backup. */
export function readBackup(text) {
  let o;
  try {
    o = JSON.parse(text);
  } catch {
    return null;
  }
  if (!o || typeof o.data !== 'object' || !o.data || !LISTS.some((c) => Array.isArray(o.data[c]))) return null;
  return o;
}
