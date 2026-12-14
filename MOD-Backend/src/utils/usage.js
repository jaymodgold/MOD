// "Is this record used by any document?" Documents are built in later steps; each registers a
// check here, so setup records lock themselves once used without this file knowing every table.
//
//   registerUsageCheck('exchange_rate', async (db, rate) => (await db.bullion_payment.count({...})) > 0);
//   registerUsageCheck('base_currency', async (db) => (await db.bullion_invoice.count()) > 0);
const checks = new Map();

export function registerUsageCheck(kind, fn) {
  if (!checks.has(kind)) checks.set(kind, []);
  checks.get(kind).push(fn);
}

export async function isUsed(kind, db, record) {
  for (const fn of checks.get(kind) ?? []) {
    if (await fn(db, record)) return true;
  }
  return false;
}
