// B1.5: what each approval request is about, in one shape for the Approvals screen:
// { number, party, amount, currency, weight_g }. The record behind the request is read from its
// own table; fields are picked from the first that exists, so every kind of request works
// without a case per table. Anything missing is null (for example a request with no record yet).
import { prisma } from '../../../config/prisma.js';
import { D } from '../../../utils/weights.js';

const NUMBER = [
  'invoice_no', 'fixing_no', 'payment_no', 'reception_no', 'report_no', 'process_no', 'charge_no', 'movement_no',
  'order_no', 'repair_no', 'return_no', 'receipt_no', 'purchase_no', 'count_no', 'old_gold_no', 'transaction_no', 'stock_code',
  'tag_no', 'account_code', 'party_code', 'code',
];
const AMOUNT = ['total_amount', 'amount', 'refund_amount', 'total_value', 'charge_amount', 'opening_balance'];
const WEIGHT = ['weight_g', 'total_fine_weight_g', 'metal_fine_weight_g', 'fine_weight_g', 'total_net_weight_g', 'net_weight_g'];
const pick = (row, keys) => keys.find((k) => row[k] != null);

/** Tables that are not Prisma models (or have no `id`) are skipped. */
function model(table) {
  const m = prisma[table];
  return m && typeof m.findMany === 'function' ? m : null;
}

export async function describe(requests) {
  const byTable = new Map();
  for (const r of requests) {
    if (!r.record_id) continue;
    const ids = byTable.get(r.table_name) ?? new Set();
    ids.add(r.record_id);
    byTable.set(r.table_name, ids);
  }
  const records = new Map();
  for (const [table, ids] of byTable) {
    const m = model(table);
    if (!m) continue;
    try {
      for (const row of await m.findMany({ where: { id: { in: [...ids] } } })) records.set(`${table}|${row.id}`, row);
    } catch {
      // a table without an `id` key: leave it undescribed
    }
  }
  const partyIds = new Set();
  for (const row of records.values()) {
    if (row.party_id) partyIds.add(row.party_id);
  }
  const parties = new Map(
    (await prisma.party.findMany({ where: { id: { in: [...partyIds] } }, select: { id: true, name: true } })).map((p) => [p.id, p.name]),
  );

  return requests.map((r) => {
    const row = records.get(`${r.table_name}|${r.record_id}`);
    const changes = r.proposed_changes ?? {};
    const src = row ?? changes;
    const n = pick(src, NUMBER) ?? pick(changes, NUMBER);
    const a = pick(src, AMOUNT) ?? pick(changes, AMOUNT);
    const w = pick(src, WEIGHT) ?? pick(changes, WEIGHT);
    const party = row?.party_id ? parties.get(row.party_id) : r.table_name === 'party' ? row?.name : null;
    return {
      ...r,
      subject: {
        number: n ? String(src[n] ?? changes[n]) : null,
        party: party ?? row?.walk_in_name ?? null,
        amount: a ? D(src[a] ?? changes[a]).toString() : null,
        currency: a ? (src.currency_code ?? src.cost_currency_code ?? changes.currency_code ?? null) : null,
        weight_g: w ? D(src[w] ?? changes[w]).toString() : null,
      },
    };
  });
}
