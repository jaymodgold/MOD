import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';

let t;
let bko;
let party;
let admin;
let accounts;
let manager;
let assistant;

before(async () => {
  t = await setup();
  bko = await t.office('BKO');
  admin = await t.login(await t.user({ roles: [['ADMIN', 'all']] }));
  accounts = await t.login(await t.user({ roles: [['ACCOUNTS', 'bullion']] }));
  manager = await t.login(await t.user({ roles: [['INVENTORY_MANAGER', 'bullion']], location_id: bko.id }));
  assistant = await t.login(await t.user({ roles: [['INVENTORY_ASSISTANT', 'bullion']], location_id: bko.id }));
  party = (await admin.post('/api/parties').send({ party_type: 'both', entity_type: 'company', name: 'Return Co' })).body.data;
  await admin.post('/api/bullion/metal-rates').send({ metal: 'gold', location_id: bko.id, currency_code: 'XOF', rate_unit: 'gram', rate_session: 'am', buy_rate: '50000', sell_rate: '51000', effective_at: '2026-12-09T07:00:00Z' });
});
after(() => t.stop());

const reception = async (pieces, entry_type = 'purchase') =>
  (
    await admin.post('/api/bullion/receptions').send({
      location_id: bko.id, metal: 'gold', entry_type, party_id: party.id, received_at: '2026-12-09T08:00:00Z',
      items: Array.from({ length: pieces }, () => ({ item_type: 'bar', declared_gross_weight_g: '100', declared_purity_pct: '99', office_purity_pct: '98.5' })),
    })
  ).body.data;
const stockOf = (itemId) => t.prisma.bullion_inventory.findFirst({ where: { reception_item_id: itemId, item_type: { not: 'sample' } } });
const receptionStatus = async (id) => (await t.prisma.bullion_reception.findUnique({ where: { id } })).status;
const giveBack = (who, ids) => who.post('/api/bullion/stock/returns').send({ inventory_ids: ids, reason: 'supplier asked' });

describe('returns to supplier', () => {
  test('the Manager returns all pieces at once; the reception becomes returned', async () => {
    const r = await reception(2);
    const ids = [(await stockOf(r.items[0].id)).id, (await stockOf(r.items[1].id)).id];
    const res = await giveBack(manager, [ids[0]]);
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal((await stockOf(r.items[0].id)).status, 'returned');
    assert.equal(await receptionStatus(r.id), 'received', 'one piece still here');
    await giveBack(manager, [ids[1]]);
    assert.equal(await receptionStatus(r.id), 'returned');
    const items = await t.prisma.bullion_reception_item.findMany({ where: { reception_id: r.id } });
    assert.ok(items.every((i) => i.status === 'returned'));
    assert.equal((await giveBack(manager, [ids[0]])).body.error.code, 'STOCK_STATUS');
  });

  test("an Assistant's return waits for the Manager", async () => {
    const r = await reception(1);
    const s = await stockOf(r.items[0].id);
    assert.equal((await giveBack(assistant, [s.id])).status, 201);
    assert.equal((await stockOf(r.items[0].id)).status, 'in_stock');
    assert.equal((await giveBack(manager, [s.id])).body.error.code, 'STOCK_BUSY');
    const req = await t.prisma.approval_request.findFirst({ where: { table_name: 'bullion_inventory_movement', status: 'pending' }, orderBy: { id: 'desc' } });
    const ok = await manager.post(`/api/approvals/${req.id}/decision`).send({ decision: 'approve' });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal((await stockOf(r.items[0].id)).status, 'returned');
    assert.equal(await receptionStatus(r.id), 'returned');
  });

  test('held stock goes back to its owner', async () => {
    const r = await reception(1, 'inventory_only');
    const s = await stockOf(r.items[0].id);
    assert.equal(s.owner_party_id, party.id);
    assert.equal((await giveBack(manager, [s.id])).status, 201);
    assert.equal((await stockOf(r.items[0].id)).status, 'returned');
    assert.equal(await receptionStatus(r.id), 'returned');
  });

  test('invoiced pieces, company stock and other roles are refused; the rest invoiced → invoiced', async () => {
    const r = await reception(2);
    const inv = await accounts.post('/api/bullion/invoices').send({
      location_id: bko.id, invoice_type: 'purchase', metal: 'gold', pricing_type: 'fixed', invoice_date: '2026-12-09T10:00:00Z', party_id: party.id,
      lines: [{ line_type: 'gold', reception_item_id: r.items[0].id }],
    });
    assert.equal(inv.status, 201, JSON.stringify(inv.body));
    assert.equal((await giveBack(manager, [(await stockOf(r.items[0].id)).id])).body.error.code, 'PIECE_INVOICED');
    await giveBack(manager, [(await stockOf(r.items[1].id)).id]);
    assert.equal(await receptionStatus(r.id), 'invoiced');

    const company = await t.prisma.bullion_inventory.create({
      data: { stock_code: 'CO-1', metal: 'gold', location_id: bko.id, item_type: 'bar', gross_weight_g: '10', net_weight_g: '10', purity_pct: '99', fine_weight_g: '9.9', status: 'in_stock' },
    });
    assert.equal((await giveBack(manager, [company.id])).body.error.code, 'NOT_RETURNABLE');
    assert.equal((await giveBack(accounts, [company.id])).status, 403);
  });
});
