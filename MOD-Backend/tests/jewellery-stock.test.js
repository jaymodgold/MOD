import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { D } from '../src/utils/weights.js';
import { setup } from './helpers.js';

let t;
let bko;
let kys;
let admin;
let manager;
let assistant;
let kysManager;
let kysAssistant;
let sales;
let ring;
let chain;

before(async () => {
  t = await setup();
  bko = await t.office('BKO');
  kys = await t.office('KYS');
  admin = await t.login(await t.user({ roles: [['ADMIN', 'all']] }));
  manager = await t.login(await t.user({ roles: [['INVENTORY_MANAGER', 'jewellery']], location_id: bko.id }));
  assistant = await t.login(await t.user({ roles: [['INVENTORY_ASSISTANT', 'jewellery']], location_id: bko.id }));
  kysManager = await t.login(await t.user({ roles: [['INVENTORY_MANAGER', 'jewellery']], location_id: kys.id }));
  kysAssistant = await t.login(await t.user({ roles: [['INVENTORY_ASSISTANT', 'jewellery']], location_id: kys.id }));
  sales = await t.login(await t.user({ roles: [['SALES', 'jewellery']], location_id: bko.id }));
  ring = (await admin.post('/api/jewellery/categories').send({ code: 'RING', name: 'Rings', tracking_type: 'tagged' })).body.data;
  chain = (await admin.post('/api/jewellery/categories').send({ code: 'CHAIN', name: 'Chains', tracking_type: 'weight' })).body.data;
});
after(() => t.stop());

const piece = (extra) => ({ category_id: ring.id, metal: 'gold', purity_name: '18K', purity_pct: '75', net_weight_g: '5', gross_weight_g: '5.2', cost_amount: '200000', ...extra });
const lot = (extra) => ({ category_id: chain.id, metal: 'gold', purity_name: '22K', purity_pct: '91.6', net_weight_g: '100', cost_amount: '4000000', ...extra });
const reload = (id) => t.prisma.jewellery_stock.findUnique({ where: { id } });
const decide = async (who, requestId, decision = 'approve') => {
  const res = await who.post(`/api/approvals/${requestId}/decision`).send({ decision, note: 'ok' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
};
const lotOf = (location_id) => t.prisma.jewellery_stock.findFirst({ where: { category_id: chain.id, location_id, status: 'in_stock' } });
const pendingRequest = (table) => t.prisma.approval_request.findFirst({ where: { table_name: table, status: 'pending' }, orderBy: { id: 'desc' } });

describe('jewellery opening stock', () => {
  test('tagged pieces get tags; weight goes into one lot at average cost', async () => {
    const res = await manager.post('/api/jewellery/stock/opening').send({ items: [piece(), piece({ tag_no: 'r-77' }), lot(), lot({ net_weight_g: '50', cost_amount: '2100000', quantity: 4 })] });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.data.pending, false);
    const tags = res.body.data.stock.filter((x) => x.tracking === 'tagged').map((x) => x.tag_no);
    assert.deepEqual(tags, ['BKO-RING-00001', 'R-77']);
    const l = await lotOf(bko.id);
    assert.deepEqual([l.net_weight_g.toString(), l.cost_amount.toString(), l.quantity], ['150', '6100000', 4]);

    assert.equal((await manager.post('/api/jewellery/stock/opening').send({ items: [piece({ tag_no: 'R-77' })] })).body.error.code, 'TAG_EXISTS');
    assert.equal((await manager.post('/api/jewellery/stock/opening').send({ items: [lot({ tag_no: 'X1' })] })).body.error.code, 'LOT_NO_TAG');
    assert.equal((await manager.post('/api/jewellery/stock/opening').send({ items: [piece({ quantity: 2 })] })).body.error.code, 'TAGGED_ONE');
    assert.equal((await sales.post('/api/jewellery/stock/opening').send({ items: [piece()] })).status, 403);
    assert.equal((await sales.get('/api/jewellery/stock').query({ tracking: 'tagged' })).body.total, 2, 'Sales sees stock');
  });

  test("an Assistant's entry waits for the Inventory Manager", async () => {
    const res = await assistant.post('/api/jewellery/stock/opening').send({ items: [piece()] });
    assert.equal(res.body.data.pending, true);
    assert.equal(await t.prisma.jewellery_stock.count({ where: { tag_no: 'BKO-RING-00002' } }), 0);
    await decide(manager, res.body.data.approval_request_id);
    assert.equal(await t.prisma.jewellery_stock.count({ where: { tag_no: 'BKO-RING-00002' } }), 1);
  });
});

describe('jewellery transfers', () => {
  test('part of a lot travels, becomes the receiving lot, and a difference is adjusted', async () => {
    const before = await lotOf(bko.id);
    const tr = (await manager.post('/api/jewellery/stock/transfers').send({ items: [{ stock_id: before.id, weight_g: '30' }], to_location_id: kys.id })).body.data[0];
    assert.equal(tr.state, 'in_transit');
    const left = await reload(before.id);
    assert.deepEqual([left.net_weight_g.toString(), left.cost_amount.toString()], ['120', '4880000'], 'cost shared by weight');
    assert.equal(tr.stock.net_weight_g, '30');
    assert.equal((await manager.post('/api/jewellery/stock/transfers').send({ items: [{ stock_id: before.id, weight_g: '500' }], to_location_id: kys.id })).body.error.code, 'LOT_SHORT');

    const got = await kysAssistant.post(`/api/jewellery/stock/transfers/${tr.id}/receive`).send({ received_weight_g: '29.9' });
    assert.equal(got.status, 200, JSON.stringify(got.body));
    let kysLot = await lotOf(kys.id);
    assert.equal(kysLot.id, tr.stock.id, 'no lot there yet: the part becomes it');
    assert.equal(kysLot.net_weight_g.toString(), '30', "the Assistant's difference waits for the Manager");
    await decide(kysManager, (await pendingRequest('jewellery_stock_movement')).id);
    kysLot = await lotOf(kys.id);
    assert.equal(kysLot.net_weight_g.toString(), '29.9');

    // A second part merges into the KYS lot.
    const tr2 = (await manager.post('/api/jewellery/stock/transfers').send({ items: [{ stock_id: before.id, weight_g: '20' }], to_location_id: kys.id })).body.data[0];
    await kysManager.post(`/api/jewellery/stock/transfers/${tr2.id}/receive`).send({ received_weight_g: '20' });
    assert.equal((await lotOf(kys.id)).net_weight_g.toString(), '49.9');
    assert.equal((await reload(tr2.stock.id)).status, 'merged');

    // Stopped before arrival: the part goes back into the lot.
    const tr3 = (await manager.post('/api/jewellery/stock/transfers').send({ items: [{ stock_id: before.id, weight_g: '10' }], to_location_id: kys.id })).body.data[0];
    assert.equal((await lotOf(bko.id)).net_weight_g.toString(), '90');
    const stop = await manager.post(`/api/jewellery/stock/transfers/${tr3.id}/cancel`).send({ reason: 'wrong office' });
    assert.equal(stop.body.data.state, 'cancelled');
    assert.equal((await lotOf(bko.id)).net_weight_g.toString(), '100');
  });

  test("a tagged piece moves whole; an Assistant's transfer waits for the Manager", async () => {
    const p = await t.prisma.jewellery_stock.findUnique({ where: { tag_no: 'R-77' } });
    assert.equal((await assistant.post('/api/jewellery/stock/transfers').send({ items: [{ stock_id: p.id, weight_g: '1' }], to_location_id: kys.id })).body.error.code, 'PIECE_WHOLE');
    const tr = (await assistant.post('/api/jewellery/stock/transfers').send({ items: [{ stock_id: p.id }], to_location_id: kys.id })).body.data[0];
    assert.equal(tr.state, 'waiting_approval');
    assert.equal((await kysManager.post(`/api/jewellery/stock/transfers/${tr.id}/receive`).send({ received_weight_g: '5' })).body.error.code, 'TRANSFER_STATUS');
    await decide(manager, tr.approval_request.id);
    assert.equal((await reload(p.id)).status, 'in_transit');
    assert.equal((await kysManager.get(`/api/jewellery/stock/${p.id}`)).status, 200, 'the receiver sees what is coming');
    await kysManager.post(`/api/jewellery/stock/transfers/${tr.id}/receive`).send({ received_weight_g: '5' });
    const after = await reload(p.id);
    assert.deepEqual([after.location_id, after.status], [kys.id, 'in_stock']);
  });
});

describe('jewellery adjustments', () => {
  test('lot weight correction keeps average cost; write-off waits for the Manager', async () => {
    const l = await lotOf(bko.id);
    const cost = D(l.cost_amount);
    const res = await manager.post(`/api/jewellery/stock/${l.id}/adjust`).send({ kind: 'correct', net_weight_g: '80', reason: 'reweighed' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const after = await reload(l.id);
    assert.equal(after.net_weight_g.toString(), '80');
    assert.equal(after.cost_amount.toString(), cost.mul(80).div(l.net_weight_g).toDecimalPlaces(2).toString());
    assert.equal((await manager.post(`/api/jewellery/stock/${l.id}/adjust`).send({ kind: 'correct', purity_pct: '90', reason: 'x' })).body.error.code, 'LOT_PURITY');

    const p = await t.prisma.jewellery_stock.findUnique({ where: { tag_no: 'BKO-RING-00001' } });
    await assistant.post(`/api/jewellery/stock/${p.id}/adjust`).send({ kind: 'write_off', reason: 'lost' });
    assert.equal((await reload(p.id)).status, 'in_stock');
    assert.equal((await manager.post(`/api/jewellery/stock/${p.id}/adjust`).send({ kind: 'write_off', reason: 'x' })).body.error.code, 'STOCK_BUSY');
    await decide(manager, (await pendingRequest('jewellery_stock_movement')).id);
    assert.equal((await reload(p.id)).status, 'written_off');

    const sum = (await manager.get('/api/jewellery/stock/summary')).body.data;
    assert.ok(sum.some((r) => r.category_id === chain.id && r.net_weight_g === '80'));
  });
});

// Piece photos (decided 2026-12-12): pictures on a stock record; the first one is its photo.
describe('jewellery stock photos', () => {
  const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');
  const PDF = Buffer.from('%PDF-1.4\n%test\n');
  test('stock managers add pictures; list and piece show the first picture; sales may only look', async () => {
    const res = await manager.post('/api/jewellery/stock/opening').send({ items: [piece({ tag_no: 'PH-1' })] });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const st = await t.prisma.jewellery_stock.findFirst({ where: { tag_no: 'PH-1' } });
    const add = (who, buf, name) => who.post('/api/attachments').field('table_name', 'jewellery_stock').field('record_id', String(st.id)).attach('file', buf, name);
    assert.equal((await add(manager, PDF, 'invoice.pdf')).status, 201);
    const photo = (await add(manager, PNG, 'ring.png')).body.data;
    assert.ok(photo.id);
    assert.equal((await add(sales, PNG, 'x.png')).status, 403);

    const list = (await sales.get('/api/jewellery/stock?search=PH-1')).body.data;
    assert.equal(list[0].photo_id, photo.id); // the PDF is not a photo
    assert.equal((await manager.get(`/api/jewellery/stock/${st.id}`)).body.data.photo_id, photo.id);
    assert.equal((await sales.get(`/api/attachments/${photo.id}/file`)).status, 200);
    const other = (await kysManager.get(`/api/attachments?table_name=jewellery_stock&record_id=${st.id}`));
    assert.equal(other.status, 404);
  });
});

// Tag printing (B19): the list by ids (any status) and the rate sheet on a price date.
describe('jewellery tag printing data', () => {
  test('list by ids and rates at a date', async () => {
    const res = await manager.post('/api/jewellery/stock/opening').send({ items: [piece({ tag_no: 'TG-1' }), piece({ tag_no: 'TG-2' })] });
    const [a, b] = res.body.data.stock;
    await t.prisma.jewellery_stock.update({ where: { id: b.id }, data: { status: 'sold' } });
    const got = (await manager.get(`/api/jewellery/stock?ids=${a.id},${b.id}`)).body.data.map((r) => r.tag_no).sort();
    assert.deepEqual(got, ['TG-1', 'TG-2']);
    assert.equal((await manager.get('/api/jewellery/stock?ids=1;2')).status, 400);

    await admin.post('/api/jewellery/rates').send({ rates: [{ metal: 'gold', purity_name: '18K', purity_pct: '75', sell_rate_per_g: '40000', effective_at: '2026-12-01T00:00:00Z' }] });
    await admin.post('/api/jewellery/rates').send({ rates: [{ metal: 'gold', purity_name: '18K', purity_pct: '75', sell_rate_per_g: '42000', effective_at: '2026-12-10T00:00:00Z' }] });
    const rate = async (q) => (await manager.get(`/api/jewellery/rates/current?location_id=${bko.id}${q}`)).body.data.data.find((r) => r.purity_name === '18K')?.sell_rate_per_g;
    assert.equal(String(await rate('&at=2026-12-05T12:00:00Z')), '40000');
    assert.equal(String(await rate('')), '42000');
    assert.equal(await rate('&at=2026-11-01T00:00:00Z'), undefined);
    // a company sheet in another currency than the base (B: Stitch currency picker)
    await admin.post('/api/jewellery/rates').send({ rates: [{ metal: 'gold', currency_code: 'USD', purity_name: '18K', purity_pct: '75', sell_rate_per_g: '70', effective_at: '2026-12-01T00:00:00Z' }] });
    const usd = (await manager.get('/api/jewellery/rates/current?currency_code=USD')).body.data;
    assert.equal(usd.currency_code, 'USD');
    assert.equal(String(usd.data.find((r) => r.purity_name === '18K').sell_rate_per_g), '70');
  });
});
