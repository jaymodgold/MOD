import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';

let t;
let bko;
let kyes;
let invOnly;
let supplier;
let admin;
let manager;
let managerUser;
let assistant;
let accounts;

before(async () => {
  t = await setup();
  bko = await t.office('BKO');
  kyes = await t.office('KYS');
  invOnly = await t.prisma.location.create({ data: { code: 'SKS', name: 'Sikasso', currency_code: 'XOF', bullion_inventory_only: true } });
  admin = await t.login(await t.user({ roles: [['ADMIN', 'all']] }));
  managerUser = await t.user({ roles: [['INVENTORY_MANAGER', 'bullion']], location_id: bko.id });
  manager = await t.login(managerUser);
  assistant = await t.login(await t.user({ roles: [['INVENTORY_ASSISTANT', 'bullion']], location_id: bko.id }));
  accounts = await t.login(await t.user({ roles: [['ACCOUNTS', 'bullion']] }));
  supplier = (await admin.post('/api/parties').send({ party_type: 'supplier', entity_type: 'company', name: 'Kéniéba Gold' })).body.data;
});
after(() => t.stop());

const bar = (extra = {}) => ({ item_type: 'bar', declared_gross_weight_g: '1000', declared_purity_pct: '99', ...extra });
const reception = (extra = {}) => ({ metal: 'gold', entry_type: 'purchase', party_id: supplier.id, items: [bar()], ...extra });

describe('reception by the Inventory Manager', () => {
  test('numbered per office and year, stock created and counted at once', async () => {
    const res = await manager.post('/api/bullion/receptions').send(reception({ received_at: '2026-12-09T09:00:00Z', items: [bar(), bar({ item_type: 'scrap' })] }));
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const r = res.body.data;
    assert.match(r.reception_no, /^BKO-RC-2026-\d{5}$/);
    assert.equal(r.location.id, bko.id);
    assert.equal(r.status, 'received');
    assert.equal(r.approval_request, null);
    assert.equal(r.items.length, 2);
    const stock = r.items[0].stock[0];
    assert.match(stock.stock_code, /^BKO-ST-2026-\d{5}$/);
    assert.equal(stock.net_weight_g, '1000');
    assert.equal(stock.fine_weight_g, '990');
    assert.equal(stock.counted, true);
    assert.equal(stock.owner_party_id, null);

    const second = (await manager.post('/api/bullion/receptions').send(reception())).body.data;
    assert.equal(Number(second.reception_no.slice(-5)), Number(r.reception_no.slice(-5)) + 1);
  });

  test('office test, sampling and a kept sample', async () => {
    const r = (
      await manager.post('/api/bullion/receptions').send(
        reception({
          items: [
            bar({
              office_gross_weight_g: '1000',
              office_purity_pct: '98.5',
              office_test_method: 'xrf',
              weight_before_sampling_g: '1000',
              weight_after_sampling_g: '997.5',
              sample_weight_g: '2.3',
              sample_disposition: 'kept',
            }),
          ],
        }),
      )
    ).body.data;
    const item = r.items[0];
    assert.equal(item.net_loss_g, '0.2');
    assert.ok(item.office_tested_at);
    assert.equal(item.stock.length, 2);
    const [piece, sample] = item.stock;
    assert.equal(piece.net_weight_g, '997.5');
    assert.equal(piece.purity_pct, '98.5');
    assert.equal(sample.item_type, 'sample');
    assert.equal(sample.net_weight_g, '2.3');

    // The sample is returned after all: its stock record goes away.
    const upd = await manager.put(`/api/bullion/receptions/${r.id}/items/${item.id}`).send({
      ...bar({ office_gross_weight_g: '1000', office_purity_pct: '98.5', weight_before_sampling_g: '1000', weight_after_sampling_g: '997.5', sample_weight_g: '2.3', sample_disposition: 'returned' }),
    });
    assert.equal(upd.body.data.items[0].stock.length, 1);
  });

  test('inventory-only: owned by the supplier/customer; inventory-only offices refuse purchases', async () => {
    const r = (await admin.post('/api/bullion/receptions').send(reception({ location_id: bko.id, entry_type: 'inventory_only' }))).body.data;
    assert.equal(r.items[0].stock[0].owner_party_id, supplier.id);
    const refused = await admin.post('/api/bullion/receptions').send(reception({ location_id: invOnly.id }));
    assert.equal(refused.body.error.code, 'INVENTORY_ONLY_OFFICE');
    assert.equal((await admin.post('/api/bullion/receptions').send(reception())).body.error.code, 'OFFICE_REQUIRED');
  });

  test('a manager works only in their own office', async () => {
    const other = await manager.post('/api/bullion/receptions').send(reception({ location_id: kyes.id }));
    assert.equal(other.body.error.code, 'OTHER_OFFICE');
    const kyesRec = (await admin.post('/api/bullion/receptions').send(reception({ location_id: kyes.id }))).body.data;
    assert.equal((await manager.get(`/api/bullion/receptions/${kyesRec.id}`)).status, 404);
    const list = await manager.get('/api/bullion/receptions').query({ page_size: 200 });
    assert.ok(list.body.data.every((x) => x.location.id === bko.id));
    // Accounts sees all offices but cannot make receptions.
    assert.equal((await accounts.get(`/api/bullion/receptions/${kyesRec.id}`)).status, 200);
    assert.equal((await accounts.post('/api/bullion/receptions').send(reception({ location_id: bko.id }))).status, 403);
  });

  test('the list gives piece count and gross weight (office where tested, else declared)', async () => {
    const r = (await manager.post('/api/bullion/receptions').send(reception({ items: [bar(), bar({ office_gross_weight_g: '998.5' })] }))).body.data;
    const row = (await manager.get('/api/bullion/receptions').query({ search: r.reception_no })).body.data[0];
    assert.equal(row.piece_count, 2);
    assert.equal(row.gross_weight_g, '1998.5');
  });

  test('a reception keeps its optional agreed carat (ledger rule); bars are weight + carat', async () => {
    const r = (await manager.post('/api/bullion/receptions').send(reception({ agreed_karat: '22', items: [{ item_type: 'bar', declared_gross_weight_g: '500', declared_karat: '22' }] }))).body.data;
    assert.equal(r.agreed_karat, '22');
    assert.equal(r.items[0].declared_purity_pct, '91.667');
    assert.equal(r.items[0].declared_fine_weight_g, '458.335');
    assert.equal((await manager.post('/api/bullion/receptions').send(reception({ agreed_karat: '25' }))).status, 400);
  });

  test('a bar may be saved without a carat: no purity or pure weight until it is tested', async () => {
    const r = (await manager.post('/api/bullion/receptions').send(reception({ items: [{ item_type: 'bar', declared_gross_weight_g: '500', declared_karat: null }] }))).body.data;
    assert.equal(r.items[0].declared_karat, null);
    assert.equal(r.items[0].declared_purity_pct, null);
    assert.equal(r.items[0].declared_fine_weight_g, null);
  });

  test('a reception keeps an optional agreed purity (%), separate from the carat', async () => {
    const r = (await manager.post('/api/bullion/receptions').send(reception({ agreed_purity_ppt: '995', agreed_karat: '22' }))).body.data;
    assert.equal(r.agreed_purity_ppt, '995');
    assert.equal(r.agreed_karat, '22');
    assert.equal(r.items[0].declared_purity_pct, '99'); // bars are not changed by it
    assert.equal((await manager.patch(`/api/bullion/receptions/${r.id}`).send({ agreed_purity_ppt: '980' })).body.data.agreed_purity_ppt, '980');
    assert.equal((await manager.post('/api/bullion/receptions').send(reception({ agreed_purity_ppt: '1001' }))).status, 400);
    assert.equal((await manager.post('/api/bullion/receptions').send(reception({ agreed_purity_ppt: '0' }))).status, 400);
    assert.equal((await manager.post('/api/bullion/receptions').send(reception())).body.data.agreed_purity_ppt, null);
  });

  test('the agent comes from the supplier/customer', async () => {
    const agent = (await admin.post('/api/agents').send({ name: 'Broker', commission_per_gram: '1', commission_currency: 'XOF' })).body.data;
    const withAgent = (await admin.post('/api/parties').send({ party_type: 'supplier', entity_type: 'company', name: 'Broker Gold', agent_id: agent.id })).body.data;
    // An agent sent by the caller is ignored: the party's own agent is used.
    const r = (await manager.post('/api/bullion/receptions').send(reception({ party_id: withAgent.id, agent_id: null, agreed_karat: '22', items: [bar({ declared_karat: '22', declared_purity_pct: undefined }), bar({ declared_karat: '22', declared_purity_pct: undefined })] }))).body.data;
    assert.equal(r.agent.id, agent.id);
    const plain = (await manager.post('/api/bullion/receptions').send(reception({ agent_id: agent.id }))).body.data;
    assert.equal(plain.agent, null);
    // A new party brings its own agent; the same party keeps it.
    const moved = (await manager.patch(`/api/bullion/receptions/${plain.id}`).send({ party_id: withAgent.id })).body.data;
    assert.equal(moved.agent.id, agent.id);
  });

  test('pieces can be added and removed, but never the last one', async () => {
    const r = (await manager.post('/api/bullion/receptions').send(reception())).body.data;
    const added = (await manager.post(`/api/bullion/receptions/${r.id}/items`).send(bar({ item_type: 'scrap' }))).body.data;
    assert.equal(added.items.length, 2);
    assert.equal(added.items[1].line_no, 2);
    const removed = (await manager.delete(`/api/bullion/receptions/${r.id}/items/${added.items[1].id}`)).body.data;
    assert.equal(removed.items.length, 1);
    const last = await manager.delete(`/api/bullion/receptions/${r.id}/items/${removed.items[0].id}`);
    assert.equal(last.body.error.code, 'LAST_PIECE');
  });

  test('cancelling sends the stock out and locks the reception', async () => {
    const r = (await manager.post('/api/bullion/receptions').send(reception())).body.data;
    const res = await manager.post(`/api/bullion/receptions/${r.id}/cancel`).send({ reason: 'Wrong supplier' });
    assert.equal(res.body.data.status, 'cancelled');
    assert.equal(res.body.data.items[0].stock[0].status, 'returned');
    const moves = await t.prisma.bullion_inventory_movement.findMany({ where: { inventory_id: r.items[0].stock[0].id }, orderBy: { id: 'asc' } });
    assert.deepEqual(moves.map((m) => [m.movement_type, m.status]), [['in', 'completed'], ['return_out', 'completed']]);
    assert.equal((await manager.patch(`/api/bullion/receptions/${r.id}`).send({ remarks: 'x' })).body.error.code, 'RECEPTION_LOCKED');
  });
});

describe('reception by the Inventory Assistant (needs approval)', () => {
  test('stock waits until the Inventory Manager approves', async () => {
    const r = (await assistant.post('/api/bullion/receptions').send(reception())).body.data;
    assert.equal(r.approval_request.status, 'pending');
    assert.equal(r.items[0].stock[0].counted, false);

    const inbox = await manager.get('/api/approvals').query({ view: 'inbox' });
    assert.ok(inbox.body.data.some((x) => x.id === r.approval_request.id && x.table_name === 'bullion_reception'));
    await manager.post(`/api/approvals/${r.approval_request.id}/decision`).send({ decision: 'approve' });

    const after = (await assistant.get(`/api/bullion/receptions/${r.id}`)).body.data;
    assert.equal(after.approval_request, null);
    assert.equal(after.items[0].stock[0].counted, true);
    const move = await t.prisma.bullion_inventory_movement.findFirst({ where: { inventory_id: after.items[0].stock[0].id } });
    assert.equal(move.approved_by, managerUser.id);

    // Once approved, only the manager may change it.
    const locked = await assistant.patch(`/api/bullion/receptions/${r.id}`).send({ remarks: 'late note' });
    assert.equal(locked.body.error.code, 'RECEPTION_APPROVED');
    assert.equal((await manager.patch(`/api/bullion/receptions/${r.id}`).send({ remarks: 'late note' })).status, 200);
  });

  test('the assistant can fix it while waiting; a rejection cancels it', async () => {
    const r = (await assistant.post('/api/bullion/receptions').send(reception())).body.data;
    const fixed = await assistant.put(`/api/bullion/receptions/${r.id}/items/${r.items[0].id}`).send(bar({ declared_gross_weight_g: '1001' }));
    assert.equal(fixed.body.data.items[0].stock[0].net_weight_g, '1001');
    assert.equal(fixed.body.data.items[0].stock[0].counted, false, 'still waiting');

    await manager.post(`/api/approvals/${r.approval_request.id}/decision`).send({ decision: 'reject', note: 'Not received' });
    const after = (await manager.get(`/api/bullion/receptions/${r.id}`)).body.data;
    assert.equal(after.status, 'cancelled');
    assert.equal(after.items[0].stock[0].status, 'returned');
    const moves = await t.prisma.bullion_inventory_movement.findMany({ where: { inventory_id: after.items[0].stock[0].id } });
    assert.deepEqual(moves.map((m) => m.status), ['rejected'], 'never counted, so no movement out');
  });

  test('a rejected or inactive supplier cannot be used; a waiting one can', async () => {
    const inactive = (await admin.post('/api/parties').send({ party_type: 'supplier', entity_type: 'company', name: 'Old Co' })).body.data;
    await admin.patch(`/api/parties/${inactive.id}`).send({ is_active: false });
    assert.equal((await manager.post('/api/bullion/receptions').send(reception({ party_id: inactive.id }))).body.error.code, 'PARTY_INACTIVE');
    const waiting = (await assistant.post('/api/parties').send({ party_type: 'supplier', entity_type: 'individual', name: 'New walk-in seller' })).body.data;
    assert.equal(waiting.approval_status, 'pending');
    assert.equal((await assistant.post('/api/bullion/receptions').send(reception({ party_id: waiting.id }))).status, 201);
  });
});
