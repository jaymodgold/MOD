// B16: deliveries (the ledger's "Delivery LIV-…") — delivery parties in Setup, company stock
// shipped as `delivered`, sold later from the delivery, cancel puts pieces back in stock.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';

let t;
let bko;
let kys;
let party;
let admin;
let accounts;
let finance;
let manager;
let carrier;
let recipient;

const at = (h) => `2026-12-12T${h}:00:00Z`;

before(async () => {
  t = await setup();
  bko = await t.office('BKO');
  kys = await t.office('KYS');
  admin = await t.login(await t.user({ roles: [['ADMIN', 'all']] }));
  accounts = await t.login(await t.user({ roles: [['ACCOUNTS', 'bullion']] }));
  finance = await t.login(await t.user({ roles: [['FINANCE_MANAGER', 'bullion']] }));
  manager = await t.login(await t.user({ roles: [['INVENTORY_MANAGER', 'bullion']], location_id: bko.id }));
  party = (await admin.post('/api/parties').send({ party_type: 'both', entity_type: 'company', name: 'Delivery Co' })).body.data;
  await admin.post('/api/bullion/metal-rates').send({ metal: 'gold', location_id: bko.id, currency_code: 'XOF', rate_unit: 'gram', rate_session: 'am', buy_rate: '50000', sell_rate: '51000', effective_at: at('07') });
});
after(() => t.stop());

/** Company stock: a purchase reception of `n` bars, invoiced. */
async function companyStock(n = 2) {
  const r = (await admin.post('/api/bullion/receptions').send({
    location_id: bko.id, metal: 'gold', entry_type: 'purchase', party_id: party.id, received_at: at('08'),
    items: Array.from({ length: n }, () => ({ item_type: 'bar', declared_gross_weight_g: '1000', declared_purity_pct: '99' })),
  })).body.data;
  const inv = await accounts.post('/api/bullion/invoices').send({ location_id: bko.id, invoice_type: 'purchase', metal: 'gold', pricing_type: 'fixed', invoice_date: at('09'), party_id: party.id, lines: r.items.map((i) => ({ line_type: 'gold', reception_item_id: i.id })) });
  assert.equal(inv.status, 201, JSON.stringify(inv.body));
  return t.prisma.bullion_inventory.findMany({ where: { reception_item_id: { in: r.items.map((i) => i.id) } }, orderBy: { id: 'asc' } });
}

describe('delivery parties', () => {
  test('stock managers keep the list; carriers and recipients are filtered', async () => {
    carrier = (await manager.post('/api/delivery-parties').send({ name: 'DHL Bamako', kind: 'carrier', phone: '+223 1' })).body.data;
    recipient = (await manager.post('/api/delivery-parties').send({ name: 'Dubai Refinery', kind: 'recipient' })).body.data;
    const both = (await manager.post('/api/delivery-parties').send({ name: 'Moussa', kind: 'both' })).body.data;
    assert.ok(carrier.id && recipient.id && both.id);
    assert.equal((await manager.post('/api/delivery-parties').send({ name: 'dhl bamako', kind: 'carrier' })).body.error.code, 'NAME_EXISTS');
    const carriers = (await manager.get('/api/delivery-parties?kind=carrier&status=active')).body.data.map((p) => p.name);
    assert.deepEqual(carriers, ['DHL Bamako', 'Moussa']);
    assert.equal((await accounts.post('/api/delivery-parties').send({ name: 'X', kind: 'carrier' })).status, 403);
  });
});

describe('deliveries', () => {
  test('ship company stock, sell it from the delivery, cancel only when nothing is sold', async () => {
    const [a, b] = await companyStock(2);
    const avail = await manager.get('/api/bullion/deliveries/available?metal=gold');
    assert.equal(avail.status, 200, JSON.stringify(avail.body));
    assert.ok(avail.body.data.some((x) => x.id === a.id && x.reception.reception_no));

    const base = { metal: 'gold', delivered_at: at('12'), delivered_by_id: carrier.id, delivered_to_id: recipient.id, inventory_ids: [a.id, b.id] };
    assert.equal((await manager.post('/api/bullion/deliveries').send({ ...base, delivered_by_id: recipient.id })).body.error.code, 'DELIVERED_BY');
    const res = await manager.post('/api/bullion/deliveries').send({ ...base, remarks: 'Flight EK 794' });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const d = res.body.data;
    assert.match(d.delivery_no, /^BKO-DL-2026-\d{5}$/);
    assert.equal(d.delivered_by.name, 'DHL Bamako');
    assert.equal(d.delivered_to.name, 'Dubai Refinery');
    assert.deepEqual(d.items.map((i) => i.stock.status), ['delivered', 'delivered']);
    assert.equal(d.totals.gross_weight_g, '2000');
    const moves = await t.prisma.bullion_inventory_movement.findMany({ where: { inventory_id: a.id }, orderBy: { id: 'asc' } });
    assert.deepEqual(moves.map((m) => m.movement_type), ['in', 'delivery_out']);

    // Delivered pieces cannot be delivered again or moved, but a sale can take them.
    assert.equal((await manager.post('/api/bullion/deliveries').send({ ...base, inventory_ids: [a.id] })).body.error.code, 'STOCK_STATUS');
    assert.ok(!(await manager.get('/api/bullion/deliveries/available?metal=gold')).body.data.some((x) => x.id === a.id));
    const open = (await accounts.get(`/api/bullion/invoices/open-stock?metal=gold&location_id=${bko.id}`)).body.data;
    assert.ok(open.some((x) => x.id === a.id));
    const sale = await finance.post('/api/bullion/invoices').send({ location_id: bko.id, invoice_type: 'sale', metal: 'gold', pricing_type: 'fixed', invoice_date: at('13'), party_id: party.id, lines: [{ line_type: 'gold', inventory_id: a.id }] });
    assert.equal(sale.status, 201, JSON.stringify(sale.body));
    assert.equal((await t.prisma.bullion_inventory.findUnique({ where: { id: a.id } })).status, 'sold');

    // Cancelling the delivery waits for the sale to be cancelled.
    assert.equal((await manager.post(`/api/bullion/deliveries/${d.id}/cancel`).send({ reason: 'Flight cancelled' })).body.error.code, 'PIECES_USED');
    const cancelSale = await finance.post(`/api/bullion/invoices/${sale.body.data.id}/cancel`).send({ reason: 'wrong' });
    assert.ok([200, 202].includes(cancelSale.status), JSON.stringify(cancelSale.body));
    // The sale gives the piece back as still delivered.
    assert.equal((await t.prisma.bullion_inventory.findUnique({ where: { id: a.id } })).status, 'delivered');

    const cancelled = await manager.post(`/api/bullion/deliveries/${d.id}/cancel`).send({ reason: 'Flight cancelled' });
    assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
    assert.equal(cancelled.body.data.status, 'cancelled');
    assert.deepEqual(cancelled.body.data.items.map((i) => i.stock.status), ['in_stock', 'in_stock']);
    const after = await t.prisma.bullion_inventory_movement.findMany({ where: { inventory_id: b.id }, orderBy: { id: 'asc' } });
    assert.deepEqual(after.map((m) => m.movement_type), ['in', 'delivery_out', 'delivery_return']);

    const list = await manager.get('/api/bullion/deliveries?status=cancelled');
    assert.ok(list.body.data.some((x) => x.id === d.id && x.piece_count === 2 && x.gross_weight_g === '2000'));
  });

  test('another office cannot see or use the delivery', async () => {
    const [a] = await companyStock(1);
    const d = (await manager.post('/api/bullion/deliveries').send({ metal: 'gold', delivered_by_id: carrier.id, delivered_to_id: recipient.id, inventory_ids: [a.id] })).body.data;
    const kysUser = await t.login(await t.user({ roles: [['INVENTORY_MANAGER', 'bullion']], location_id: kys.id }));
    assert.equal((await kysUser.get(`/api/bullion/deliveries/${d.id}`)).status, 404);
  });
});
