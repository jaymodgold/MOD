import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';

let t;
let bko;
let kys;
let admin;
let manager;
let assistant;
let ring;
let chain;
let bangle;

before(async () => {
  t = await setup();
  bko = await t.office('BKO');
  kys = await t.office('KYS');
  admin = await t.login(await t.user({ roles: [['ADMIN', 'all']] }));
  manager = await t.login(await t.user({ roles: [['INVENTORY_MANAGER', 'jewellery']], location_id: bko.id }));
  assistant = await t.login(await t.user({ roles: [['INVENTORY_ASSISTANT', 'jewellery']], location_id: bko.id }));
  ring = (await admin.post('/api/jewellery/categories').send({ code: 'RING', name: 'Rings', tracking_type: 'tagged' })).body.data;
  chain = (await admin.post('/api/jewellery/categories').send({ code: 'CHAIN', name: 'Chains', tracking_type: 'weight' })).body.data;
  bangle = (await admin.post('/api/jewellery/categories').send({ code: 'BANGLE', name: 'Bangles', tracking_type: 'tagged' })).body.data;
});
after(() => t.stop());

const piece = (category_id) => ({ category_id, metal: 'gold', purity_name: '18K', purity_pct: '75', net_weight_g: '5', cost_amount: '200000' });
const reloadTag = (tag_no) => t.prisma.jewellery_stock.findUnique({ where: { tag_no } });
const lot = () => t.prisma.jewellery_stock.findFirst({ where: { category_id: chain.id, location_id: bko.id, status: 'in_stock' } });
const decide = async (requestId, decision = 'approve') => {
  const res = await manager.post(`/api/approvals/${requestId}/decision`).send({ decision, note: 'ok' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
};

async function stockUp() {
  const res = await manager.post('/api/jewellery/stock/opening').send({
    items: [piece(ring.id), piece(ring.id), piece(ring.id), piece(bangle.id), { category_id: chain.id, metal: 'gold', purity_name: '22K', purity_pct: '91.6', net_weight_g: '100', quantity: 10, cost_amount: '4000000' }],
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
}

describe('jewellery stock counts', () => {
  test('scan pieces, weigh lots; approval turns differences into adjustments', async () => {
    await stockUp();
    const res = await assistant.post('/api/jewellery/stock-counts').send({ category_ids: [ring.id, chain.id] });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const count = res.body.data;
    assert.match(count.count_no, /^BKO-SC-\d{4}-00001$/);
    assert.equal(count.lines.length, 4, '3 rings + 1 lot; the bangle is not on this count');

    await assistant.post(`/api/jewellery/stock-counts/${count.id}/scan`).send({ tag_no: 'BKO-RING-00001' });
    await assistant.post(`/api/jewellery/stock-counts/${count.id}/scan`).send({ tag_no: 'bko-ring-00002', weight_g: '4.9' });
    const wrong = await assistant.post(`/api/jewellery/stock-counts/${count.id}/scan`).send({ tag_no: 'BKO-BANGLE-00001' });
    assert.equal(wrong.body.error.code, 'TAG_NOT_ON_COUNT');
    assert.match(wrong.body.error.message, /category is not on this count/);

    // Counted stock is locked.
    const r1 = await reloadTag('BKO-RING-00001');
    assert.equal((await manager.post('/api/jewellery/stock/transfers').send({ items: [{ stock_id: r1.id }], to_location_id: kys.id })).body.error.code, 'STOCK_COUNTING');
    assert.equal((await manager.post('/api/jewellery/stock/opening').send({ items: [{ category_id: chain.id, metal: 'gold', purity_name: '22K', purity_pct: '91.6', net_weight_g: '1' }] })).body.error.code, 'STOCK_COUNTING');
    assert.equal((await manager.post('/api/jewellery/stock-counts').send({ category_ids: [ring.id] })).body.error.code, 'COUNT_OPEN');

    assert.equal((await assistant.post(`/api/jewellery/stock-counts/${count.id}/submit`)).body.error.code, 'LINES_UNCOUNTED');
    const lotLine = count.lines.find((l) => l.jewellery_stock.tag_no === null);
    await assistant.put(`/api/jewellery/stock-counts/${count.id}/lines/${lotLine.id}`).send({ counted_weight_g: '98', counted_quantity: 10 });
    const sub = await assistant.post(`/api/jewellery/stock-counts/${count.id}/submit`);
    assert.equal(sub.status, 200, JSON.stringify(sub.body));
    assert.equal(sub.body.data.pending, true);
    assert.equal((await reloadTag('BKO-RING-00003')).status, 'in_stock', 'nothing changes before approval');

    await decide(sub.body.data.count.approval_request.id);
    const after = (await manager.get(`/api/jewellery/stock-counts/${count.id}`)).body.data;
    assert.equal(after.status, 'approved');
    assert.equal((await reloadTag('BKO-RING-00003')).status, 'written_off', 'not scanned → missing');
    assert.equal((await reloadTag('BKO-RING-00002')).net_weight_g.toString(), '4.9');
    const l = await lot();
    assert.deepEqual([l.net_weight_g.toString(), l.cost_amount.toString()], ['98', '3920000']);
    const moves = await t.prisma.jewellery_stock_movement.findMany({ where: { stock_count_line_id: { not: null } } });
    assert.equal(moves.length, 3, 'one adjustment per difference, linked to its line');

    // Lock released.
    const tr = await manager.post('/api/jewellery/stock/transfers').send({ items: [{ stock_id: r1.id }], to_location_id: kys.id });
    assert.equal(tr.status, 201, JSON.stringify(tr.body));
  });

  test("the Manager's count applies at once; a rejected count reopens; cancelling frees the stock", async () => {
    const c = (await manager.post('/api/jewellery/stock-counts').send({ category_ids: [bangle.id] })).body.data;
    await manager.post(`/api/jewellery/stock-counts/${c.id}/scan`).send({ tag_no: 'BKO-BANGLE-00001' });
    const sub = (await manager.post(`/api/jewellery/stock-counts/${c.id}/submit`)).body.data;
    assert.deepEqual([sub.pending, sub.count.status], [false, 'approved']);

    const c2 = (await assistant.post('/api/jewellery/stock-counts').send({ category_ids: [bangle.id] })).body.data;
    const s2 = (await assistant.post(`/api/jewellery/stock-counts/${c2.id}/submit`)).body.data;
    await decide(s2.count.approval_request.id, 'reject');
    assert.equal((await assistant.get(`/api/jewellery/stock-counts/${c2.id}`)).body.data.status, 'open');
    assert.equal((await reloadTag('BKO-BANGLE-00001')).status, 'in_stock', 'rejected: nothing written off');

    await assistant.post(`/api/jewellery/stock-counts/${c2.id}/cancel`).send({ reason: 'start again' });
    const b = await reloadTag('BKO-BANGLE-00001');
    const adj = await manager.post(`/api/jewellery/stock/${b.id}/adjust`).send({ kind: 'correct', net_weight_g: '4.8', reason: 'x' });
    assert.equal(adj.status, 200, JSON.stringify(adj.body));
  });
});

// B20 screens: totals per count in the list and on the count, office and counter names, piece
// details (net g, category, photo) on each line, search by number or counter.
describe('jewellery stock count screens data', () => {
  test('list and count carry totals, names and line details', async () => {
    await stockUp();
    const c = (await manager.post('/api/jewellery/stock-counts').send({ category_ids: [ring.id, chain.id] })).body.data;
    assert.equal(c.location.code, 'BKO');
    assert.ok(c.counted_by_user.name.startsWith('Test'));
    const ringLine = c.lines.find((l) => l.jewellery_stock.tag_no);
    assert.equal(ringLine.jewellery_stock.jewellery_category.name, 'Rings');
    assert.ok(Number(ringLine.jewellery_stock.net_weight_g) > 0);
    assert.ok('photo_id' in ringLine.jewellery_stock);
    const tagged = c.lines.filter((l) => l.jewellery_stock.tag_no).length;
    assert.equal(c.totals.missing, tagged);

    // one piece found weighing 4.9 g, the lot weighed 99.5 g
    let after = (await manager.post(`/api/jewellery/stock-counts/${c.id}/scan`).send({ tag_no: ringLine.jewellery_stock.tag_no, weight_g: '4.9' })).body.data;
    const lotLine = after.lines.find((l) => !l.jewellery_stock.tag_no);
    after = (await manager.put(`/api/jewellery/stock-counts/${c.id}/lines/${lotLine.id}`).send({ counted_weight_g: '99.5', counted_quantity: 10 })).body.data;
    assert.equal(after.totals.missing, tagged - 1);
    const want = String(Math.round((4.9 - Number(ringLine.expected_weight_g) + 99.5 - Number(lotLine.expected_weight_g)) * 1000) / 1000);
    assert.equal(after.totals.weight_difference_g, want);

    const list = (await manager.get(`/api/jewellery/stock-counts?search=${c.count_no}`)).body.data;
    assert.equal(list.length, 1);
    assert.equal(list[0].totals.weight_difference_g, want);
    assert.equal(list[0].totals.missing, tagged - 1);
    assert.equal((await manager.get('/api/jewellery/stock-counts?search=nobody-like-this')).body.data.length, 0);
    await manager.post(`/api/jewellery/stock-counts/${c.id}/cancel`).send({ reason: 'test' });
  });
});
