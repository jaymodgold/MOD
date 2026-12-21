import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';

let t;
let bko;
let kys;
let admin;
let accounts;
let bkoManager;
let bkoAssistant;
let kysManager;
let kysAssistant;
let carrier;
let n = 0;

before(async () => {
  t = await setup();
  bko = await t.office('BKO');
  kys = await t.office('KYS');
  admin = await t.login(await t.user({ roles: [['ADMIN', 'all']] }));
  accounts = await t.login(await t.user({ roles: [['ACCOUNTS', 'bullion']] }));
  bkoManager = await t.login(await t.user({ roles: [['INVENTORY_MANAGER', 'bullion']], location_id: bko.id }));
  bkoAssistant = await t.login(await t.user({ roles: [['INVENTORY_ASSISTANT', 'bullion']], location_id: bko.id }));
  kysManager = await t.login(await t.user({ roles: [['INVENTORY_MANAGER', 'bullion']], location_id: kys.id }));
  kysAssistant = await t.login(await t.user({ roles: [['INVENTORY_ASSISTANT', 'bullion']], location_id: kys.id }));
  carrier = (await admin.post('/api/delivery-parties').send({ name: 'Test Carrier', kind: 'carrier', phone: '+223 70 00 00 09' })).body.data;
});
after(() => t.stop());

/** Company stock not linked to a reception: 100 g gross/net at 99.5% → 99.5 g fine. */
const stock = (extra = {}) =>
  t.prisma.bullion_inventory.create({
    data: { stock_code: `TST-${++n}`, metal: 'gold', location_id: bko.id, item_type: 'bar', gross_weight_g: '100', net_weight_g: '100', purity_pct: '99.5', fine_weight_g: '99.5', status: 'in_stock', ...extra },
  });
const reload = (id) => t.prisma.bullion_inventory.findUnique({ where: { id } });
const approve = async (requestId) => {
  const res = await bkoManager.post(`/api/approvals/${requestId}/decision`).send({ decision: 'approve' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
};

describe('bullion stock transfers', () => {
  test("an Assistant's transfer waits for the Manager, then the receiving Manager confirms", async () => {
    const s = await stock();
    const res = await bkoAssistant.post('/api/bullion/stock/transfers').send({ inventory_ids: [s.id], to_location_id: kys.id, carrier_id: carrier.id });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const tr = res.body.data[0];
    assert.equal(tr.state, 'waiting_approval');
    assert.equal(tr.carrier.name, 'Test Carrier');
    assert.equal(tr.carrier.phone, '+223 70 00 00 09');
    assert.equal((await reload(s.id)).status, 'in_stock');
    assert.equal((await kysManager.post(`/api/bullion/stock/transfers/${tr.id}/receive`).send({ received_weight_g: '100' })).body.error.code, 'TRANSFER_STATUS');
    // Busy: no second transfer or adjustment meanwhile.
    assert.equal((await bkoManager.post(`/api/bullion/stock/${s.id}/adjust`).send({ kind: 'write_off', reason: 'x' })).body.error.code, 'STOCK_BUSY');

    await approve(tr.approval_request.id);
    assert.equal((await reload(s.id)).status, 'in_transit');
    const incoming = await kysManager.get('/api/bullion/stock/transfers').query({ direction: 'incoming', state: 'in_transit' });
    assert.ok(incoming.body.data.some((x) => x.id === tr.id));
    assert.equal((await kysManager.get(`/api/bullion/stock/${s.id}`)).status, 200, 'the receiver sees what is coming');

    assert.equal((await kysAssistant.post(`/api/bullion/stock/transfers/${tr.id}/receive`).send({ received_weight_g: '100' })).status, 403);
    assert.equal((await bkoManager.post(`/api/bullion/stock/transfers/${tr.id}/receive`).send({ received_weight_g: '100' })).status, 404, 'only the receiving office');
    const got = await kysManager.post(`/api/bullion/stock/transfers/${tr.id}/receive`).send({ received_weight_g: '100' });
    assert.equal(got.status, 200, JSON.stringify(got.body));
    assert.equal(got.body.data.state, 'received');
    const after = await reload(s.id);
    assert.equal(after.location_id, kys.id);
    assert.equal(after.status, 'in_stock');
    assert.equal((await bkoManager.get(`/api/bullion/stock/${s.id}`)).status, 404, 'no longer the sender’s');
  });

  test('a different arrival weight is explained by an adjustment', async () => {
    const s = await stock();
    const tr = (await bkoManager.post('/api/bullion/stock/transfers').send({ inventory_ids: [s.id], to_location_id: kys.id, carrier_id: carrier.id })).body.data[0];
    assert.equal(tr.state, 'in_transit', "the Manager's transfer leaves at once");
    assert.ok('net_weight_g' in tr.stock && 'serial_no' in tr.stock && tr.from.name && tr.to.name, 'piece and office details for the delivery note');
    await kysManager.post(`/api/bullion/stock/transfers/${tr.id}/receive`).send({ received_weight_g: '99.8' });
    const after = await reload(s.id);
    assert.equal(after.net_weight_g.toString(), '99.8');
    assert.equal(after.gross_weight_g.toString(), '99.8');
    assert.equal(after.fine_weight_g.toString(), '99.301'); // 99.8 x 99.5%
    const detail = (await kysManager.get(`/api/bullion/stock/${s.id}`)).body.data;
    assert.deepEqual(detail.movements.map((m) => [m.movement_type, m.status]), [['transfer', 'completed'], ['adjust', 'completed']]);
    assert.equal(detail.movements[1].weight_g, '-0.2');
    assert.match(detail.movements[1].remarks, /sent 100 g, received 99.8 g/);
  });

  test('the sender can stop a transfer before it arrives; checks', async () => {
    const s = await stock();
    const tr = (await bkoManager.post('/api/bullion/stock/transfers').send({ inventory_ids: [s.id], to_location_id: kys.id, carrier_id: carrier.id })).body.data[0];
    const stop = await bkoManager.post(`/api/bullion/stock/transfers/${tr.id}/cancel`).send({ reason: 'wrong office' });
    assert.equal(stop.body.data.state, 'cancelled');
    assert.equal((await reload(s.id)).status, 'in_stock');
    assert.equal((await bkoManager.post('/api/bullion/stock/transfers').send({ inventory_ids: [s.id], to_location_id: bko.id, carrier_id: carrier.id })).body.error.code, 'SAME_OFFICE');
    assert.equal((await kysManager.post('/api/bullion/stock/transfers').send({ inventory_ids: [s.id], to_location_id: kys.id, carrier_id: carrier.id })).status, 404);
    assert.equal((await accounts.post('/api/bullion/stock/transfers').send({ inventory_ids: [s.id], to_location_id: kys.id, carrier_id: carrier.id })).status, 403);
  });
});

describe('bullion stock adjustments', () => {
  test("an Assistant's correction waits for the Manager; the Manager's write-off is immediate", async () => {
    const s = await stock();
    const res = await bkoAssistant.post(`/api/bullion/stock/${s.id}/adjust`).send({ kind: 'correct', purity_pct: '99', reason: 'retested' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal((await reload(s.id)).purity_pct.toString(), '99.5', 'unchanged until approved');
    const reqs = await bkoManager.get('/api/approvals').query({ view: 'inbox', table_name: 'bullion_inventory_movement' });
    await approve(reqs.body.data.at(-1).id);
    const after = await reload(s.id);
    assert.equal(after.purity_pct.toString(), '99');
    assert.equal(after.fine_weight_g.toString(), '99');

    const w = await bkoManager.post(`/api/bullion/stock/${s.id}/adjust`).send({ kind: 'write_off', reason: 'lost' });
    assert.equal(w.body.data.status, 'written_off');
    assert.equal(w.body.data.movements.at(-1).weight_g, '-100');
    assert.equal((await bkoManager.post(`/api/bullion/stock/${s.id}/adjust`).send({ kind: 'write_off', reason: 'x' })).body.error.code, 'STOCK_STATUS');
  });

  test('checks: reception stock follows its piece; net above gross; empty correction', async () => {
    const party = (await admin.post('/api/parties').send({ party_type: 'both', entity_type: 'company', name: 'Stock Co' })).body.data;
    const r = (await bkoManager.post('/api/bullion/receptions').send({ metal: 'gold', entry_type: 'purchase', party_id: party.id, items: [{ item_type: 'bar', declared_gross_weight_g: '10', declared_purity_pct: '99' }] })).body.data;
    const pieceStock = r.items[0].stock[0];
    assert.equal((await bkoManager.post(`/api/bullion/stock/${pieceStock.id}/adjust`).send({ kind: 'write_off', reason: 'x' })).body.error.code, 'ADJUST_RECEPTION');
    const s = await stock();
    assert.equal((await bkoManager.post(`/api/bullion/stock/${s.id}/adjust`).send({ kind: 'correct', net_weight_g: '120', reason: 'x' })).body.error.code, 'NET_ABOVE_GROSS');
    assert.equal((await bkoManager.post(`/api/bullion/stock/${s.id}/adjust`).send({ kind: 'correct', reason: 'x' })).status, 400);
  });

  test('list, scope and summary', async () => {
    const party = (await admin.post('/api/parties').send({ party_type: 'both', entity_type: 'company', name: 'Held Co' })).body.data;
    await stock({ owner_party_id: party.id, location_id: kys.id, cost_amount: null });
    const kysList = await kysManager.get('/api/bullion/stock').query({ ownership: 'held', page_size: 200 });
    assert.ok(kysList.body.data.length >= 1);
    assert.ok(kysList.body.data.every((x) => x.held_for_party && x.location.code === 'KYS'));
    const bkoList = await bkoManager.get('/api/bullion/stock').query({ page_size: 200 });
    assert.ok(bkoList.body.data.every((x) => x.location.code === 'BKO'));
    const all = await accounts.get('/api/bullion/stock').query({ page_size: 200 });
    assert.ok(all.body.data.some((x) => x.location.code === 'KYS') && all.body.data.some((x) => x.location.code === 'BKO'));
    const sum = (await accounts.get('/api/bullion/stock/summary')).body.data;
    const kysGold = sum.find((x) => x.location.code === 'KYS' && x.metal === 'gold');
    assert.ok(Number(kysGold.held_fine_weight_g) >= 99.5);
    assert.equal(typeof kysGold.by_type, 'object'); // company fine grams per bar / scrap / sample
    assert.equal(typeof kysGold.in_transit_pieces, 'number');
  });
});

describe('the shipping party of a transfer', () => {
  test('is required, must be an active carrier (or both), and shows on the transfer', async () => {
    const s = await stock();
    const send = (extra) => bkoManager.post('/api/bullion/stock/transfers').send({ inventory_ids: [s.id], to_location_id: kys.id, ...extra });
    assert.equal((await send({})).status, 400, 'a shipping party is required');
    const recipient = (await admin.post('/api/delivery-parties').send({ name: 'Only A Recipient', kind: 'recipient' })).body.data;
    assert.equal((await send({ carrier_id: recipient.id })).body.error.code, 'NOT_A_CARRIER');
    assert.equal((await send({ carrier_id: 999999 })).body.error.code, 'BAD_REFERENCE');
    const off = (await admin.post('/api/delivery-parties').send({ name: 'Stopped Carrier', kind: 'carrier' })).body.data;
    await admin.patch(`/api/delivery-parties/${off.id}`).send({ is_active: false });
    assert.equal((await send({ carrier_id: off.id })).body.error.code, 'CARRIER_INACTIVE');
    const both = (await admin.post('/api/delivery-parties').send({ name: 'Carrier And Recipient', kind: 'both' })).body.data;
    const ok = await send({ carrier_id: both.id });
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    const tr = (await bkoManager.get(`/api/bullion/stock/transfers/${ok.body.data[0].id}`)).body.data;
    assert.equal(tr.carrier.id, both.id);
    const list = (await bkoManager.get('/api/bullion/stock/transfers')).body.data;
    assert.equal(list.find((x) => x.id === tr.id).carrier.name, 'Carrier And Recipient');
  });
});

describe('stock decisions can be taken back', () => {
  const reopen = (who, requestId) => who.post(`/api/approvals/${requestId}/reopen`).send({ note: 'taking it back' });
  const decide = (who, requestId, decision, note) => who.post(`/api/approvals/${requestId}/decision`).send({ decision, ...(note && { note }) });
  /** The approval request of the last movement of a stock record. */
  const requestFor = async (stockId) => {
    const m = await t.prisma.bullion_inventory_movement.findFirst({ where: { inventory_id: stockId }, orderBy: { id: 'desc' } });
    return t.prisma.approval_request.findFirst({ where: { table_name: 'bullion_inventory_movement', record_id: m.id } });
  };

  test('an approved transfer that has not arrived goes back to waiting, the stock is in the office again; a rejected one waits again', async () => {
    const s1 = await stock();
    const tr = (await bkoAssistant.post('/api/bullion/stock/transfers').send({ inventory_ids: [s1.id], to_location_id: kys.id, carrier_id: carrier.id })).body.data[0];
    await approve(tr.approval_request.id);
    assert.equal((await reload(s1.id)).status, 'in_transit');
    const back = await reopen(bkoManager, tr.approval_request.id);
    assert.equal(back.status, 200, JSON.stringify(back.body));
    assert.equal((await reload(s1.id)).status, 'in_stock');
    assert.equal((await bkoManager.get(`/api/bullion/stock/transfers/${tr.id}`)).body.data.state, 'waiting_approval');
    await approve(tr.approval_request.id);
    assert.equal((await reload(s1.id)).status, 'in_transit');
    // once it has arrived it cannot be taken back
    await kysManager.post(`/api/bullion/stock/transfers/${tr.id}/receive`).send({ received_weight_g: '100' });
    assert.equal((await reopen(bkoManager, tr.approval_request.id)).body.error.code, 'REOPEN_NOT_SUPPORTED', 'it arrived');
    const s2 = await stock();
    const tr2 = (await bkoAssistant.post('/api/bullion/stock/transfers').send({ inventory_ids: [s2.id], to_location_id: kys.id, carrier_id: carrier.id })).body.data[0];
    await decide(bkoManager, tr2.approval_request.id, 'reject', 'not now');
    assert.equal((await reopen(bkoManager, tr2.approval_request.id)).status, 200);
    assert.equal((await bkoManager.get(`/api/bullion/stock/transfers/${tr2.id}`)).body.data.state, 'waiting_approval');
  });

  test('an approved correction puts the weights back; an approved write-off puts the stock back', async () => {
    const s1 = await stock();
    const adj = (await bkoAssistant.post(`/api/bullion/stock/${s1.id}/adjust`).send({ kind: 'correct', purity_pct: '99', reason: 'retested' })).body.data;
    const request = await requestFor(s1.id);
    await approve(request.id);
    assert.equal(Number((await reload(s1.id)).purity_pct), 99);
    const back = await reopen(bkoManager, request.id);
    assert.equal(back.status, 200, JSON.stringify(back.body));
    const after = await reload(s1.id);
    assert.deepEqual([Number(after.purity_pct), Number(after.fine_weight_g)], [99.5, 99.5]);
    await approve(request.id);
    assert.equal(Number((await reload(s1.id)).purity_pct), 99);

    const s2 = await stock();
    await bkoAssistant.post(`/api/bullion/stock/${s2.id}/adjust`).send({ kind: 'write_off', reason: 'lost' });
    const wo = await requestFor(s2.id);
    await approve(wo.id);
    assert.equal((await reload(s2.id)).status, 'written_off');
    assert.equal((await reopen(bkoManager, wo.id)).status, 200);
    assert.equal((await reload(s2.id)).status, 'in_stock');
    assert.ok(adj);
  });

  test('an approved correction cannot be taken back once the stock changed again', async () => {
    const s1 = await stock();
    await bkoAssistant.post(`/api/bullion/stock/${s1.id}/adjust`).send({ kind: 'correct', purity_pct: '98', reason: 'retested' });
    const request = await requestFor(s1.id);
    await approve(request.id);
    await t.prisma.bullion_inventory.update({ where: { id: s1.id }, data: { purity_pct: '97' } });
    assert.equal((await reopen(bkoManager, request.id)).body.error.code, 'REOPEN_NOT_SUPPORTED');
  });

  test('an approved return to a supplier brings the stock back', async () => {
    const owner = (await admin.post('/api/parties').send({ party_type: 'supplier', entity_type: 'company', name: 'Held Stock Owner' })).body.data;
    const s1 = await stock({ owner_party_id: owner.id });
    await bkoAssistant.post('/api/bullion/stock/returns').send({ inventory_ids: [s1.id], reason: 'not ours' });
    const request = await requestFor(s1.id);
    await approve(request.id);
    assert.equal((await reload(s1.id)).status, 'returned');
    assert.equal((await reopen(bkoManager, request.id)).status, 200);
    assert.equal((await reload(s1.id)).status, 'in_stock');
    await approve(request.id);
    assert.equal((await reload(s1.id)).status, 'returned');
  });
});
