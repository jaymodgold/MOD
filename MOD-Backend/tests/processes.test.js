import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';

let t;
let bko;
let admin;
let accounts;
let manager;
let assistant;
let refinery;
let n = 0;

before(async () => {
  t = await setup();
  bko = await t.office('BKO');
  admin = await t.login(await t.user({ roles: [['ADMIN', 'all']] }));
  accounts = await t.login(await t.user({ roles: [['ACCOUNTS', 'bullion']] }));
  manager = await t.login(await t.user({ roles: [['INVENTORY_MANAGER', 'bullion']], location_id: bko.id }));
  assistant = await t.login(await t.user({ roles: [['INVENTORY_ASSISTANT', 'bullion']], location_id: bko.id }));
  refinery = (await admin.post('/api/parties').send({ party_type: 'supplier', entity_type: 'company', name: 'Refinery SA' })).body.data;
  // Buy rates for market value: gold 50,000/g, silver 600/g (old enough to be "latest").
  for (const [metal, rate] of [['gold', '50000'], ['silver', '600']]) {
    await admin.post('/api/bullion/metal-rates').send({ metal, currency_code: 'XOF', rate_unit: 'gram', rate_session: 'am', buy_rate: rate, sell_rate: rate, effective_at: '2020-01-01T08:00:00Z' });
  }
});
after(() => t.stop());

const stock = (extra = {}) =>
  t.prisma.bullion_inventory.create({
    data: { stock_code: `PRC-${++n}`, metal: 'gold', location_id: bko.id, item_type: 'scrap', gross_weight_g: '100', net_weight_g: '100', purity_pct: '99.5', fine_weight_g: '99.5', cost_amount: '5000000', cost_currency_code: 'XOF', status: 'in_stock', ...extra },
  });
const status = async (id) => (await t.prisma.bullion_inventory.findUnique({ where: { id } })).status;

describe('bullion processes', () => {
  test('melting: inputs leave stock, outputs arrive with cost shared by fine weight', async () => {
    const a = await stock();
    const b = await stock({ gross_weight_g: '50', net_weight_g: '50', purity_pct: '90', fine_weight_g: '45', cost_amount: '2000000' });
    const res = await manager.post('/api/bullion/processes').send({ process_type: 'melting', inventory_ids: [a.id, b.id] });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const p = res.body.data;
    assert.match(p.process_no, /^BKO-PR-\d{4}-\d{5}$/);
    assert.equal(p.status, 'open');
    assert.equal(p.input_fine_weight_g, '144.5');
    assert.equal(await status(a.id), 'in_process');

    const done = await manager.post(`/api/bullion/processes/${p.id}/complete`).send({
      outputs: [
        { metal: 'gold', item_type: 'bar', gross_weight_g: '140', purity_pct: '99.9', serial_no: 'B-001' },
        { metal: 'gold', item_type: 'scrap', gross_weight_g: '4', purity_pct: '99' },
      ],
    });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    const d = done.body.data;
    assert.equal(d.status, 'completed');
    assert.equal(d.output_fine_weight_g, '143.82'); // 139.86 + 3.96
    assert.equal(d.loss_fine_weight_g, '0.68');
    assert.equal(d.loss_weight_g, '6');
    assert.equal(d.loss_pct, '0.471');
    // The outputs carry the cost of the grams that came out: 7,000,000 less the lost 0.68 fine g at 7,000,000 / 144.5
    // (32,941.18, expensed as weight loss in Profit and losses), shared by fine weight.
    assert.deepEqual(d.outputs.map((o) => o.cost_amount), ['6775224.91', '191833.91']);
    assert.equal((Number(d.outputs[0].cost_amount) + Number(d.outputs[1].cost_amount)).toFixed(2), '6967058.82');
    assert.equal(await status(a.id), 'melted');
    const out = d.outputs[0];
    assert.equal(out.status, 'in_stock');
    const moves = await t.prisma.bullion_inventory_movement.findMany({ where: { process_id: p.id } });
    assert.equal(moves.filter((m) => m.movement_type === 'process_out').length, 2);
    assert.equal(moves.filter((m) => m.movement_type === 'process_in').length, 2);
    // The new bar gets its own lab report.
    const lab = await manager.post('/api/bullion/lab/reports').send({ inventory_id: out.id, test_method: 'fire_assay', purity_pct: '99.95' });
    assert.equal(lab.status, 201, JSON.stringify(lab.body));
  });

  test('silver separation: gold in, gold and silver out, cost by market value', async () => {
    const g = await stock({ net_weight_g: '100', gross_weight_g: '100', purity_pct: '90', fine_weight_g: '90', cost_amount: '4500000' });
    await manager.post('/api/bullion/lab/reports').send({ inventory_id: g.id, test_method: 'fire_assay', purity_pct: '90', silver_pct: '9' });
    const p = (await manager.post('/api/bullion/processes').send({ process_type: 'silver_separation', inventory_ids: [g.id] })).body.data;
    const d = (
      await manager.post(`/api/bullion/processes/${p.id}/complete`).send({
        outputs: [
          { metal: 'gold', item_type: 'bar', gross_weight_g: '89.5', purity_pct: '99.99' },
          { metal: 'silver', item_type: 'bar', gross_weight_g: '9.2', purity_pct: '97' },
        ],
      })
    ).body.data;
    assert.equal(d.output_fine_weight_g, '89.491');
    assert.equal(d.silver_input_fine_g, '9');
    assert.equal(d.silver_output_fine_g, '8.924');
    assert.equal(d.silver_loss_fine_g, '0.076');
    const [gold, silver] = d.outputs;
    assert.equal(silver.metal, 'silver');
    // 4,500,000 less the lost gold (0.509 fine g at 4,500,000 / 90 = 25,450), which is expensed as weight loss.
    assert.equal(Number(gold.cost_amount) + Number(silver.cost_amount), 4474550);
    // Market value: gold 89.491 x 50,000 vs silver 8.924 x 600 → silver gets about 5,378.
    assert.ok(Number(silver.cost_amount) > 5300 && Number(silver.cost_amount) < 5400, silver.cost_amount);
  });

  test('checks, cancel, and linking the refinery fee invoice', async () => {
    const party = (await admin.post('/api/parties').send({ party_type: 'both', entity_type: 'company', name: 'Owner Co' })).body.data;
    const held = await stock({ owner_party_id: party.id, cost_amount: null, cost_currency_code: null });
    assert.equal((await manager.post('/api/bullion/processes').send({ process_type: 'melting', inventory_ids: [held.id] })).body.error.code, 'NOT_COMPANY_STOCK');
    const silver = await stock({ metal: 'silver' });
    const gold = await stock();
    assert.equal((await manager.post('/api/bullion/processes').send({ process_type: 'melting', inventory_ids: [silver.id, gold.id] })).body.error.code, 'ONE_METAL');
    assert.equal((await manager.post('/api/bullion/processes').send({ process_type: 'silver_separation', inventory_ids: [silver.id] })).body.error.code, 'SEPARATION_GOLD');
    assert.equal((await assistant.post('/api/bullion/processes').send({ process_type: 'melting', inventory_ids: [gold.id] })).status, 403);

    const p = (await manager.post('/api/bullion/processes').send({ process_type: 'refining', inventory_ids: [gold.id], refinery_party_id: refinery.id })).body.data;
    assert.equal((await manager.post(`/api/bullion/processes/${p.id}/complete`).send({ outputs: [{ metal: 'gold', item_type: 'bar', gross_weight_g: '101', purity_pct: '99.9' }] })).body.error.code, 'OUTPUT_ABOVE_INPUT');
    assert.equal((await manager.post(`/api/bullion/processes/${p.id}/complete`).send({ outputs: [{ metal: 'silver', item_type: 'bar', gross_weight_g: '1', purity_pct: '99' }] })).body.error.code, 'METAL_MISMATCH');

    // Accounts makes the fee-only invoice and links it.
    const fee = (await accounts.post('/api/bullion/invoices').send({
      location_id: bko.id, invoice_type: 'purchase', pricing_type: 'fixed', party_id: refinery.id,
      lines: [{ line_type: 'service', description: 'Refining fee', amount: '150000' }],
    })).body.data;
    const linked = await accounts.patch(`/api/bullion/processes/${p.id}/fee-invoice`).send({ service_invoice_id: fee.id });
    assert.equal(linked.status, 200, JSON.stringify(linked.body));
    assert.equal(linked.body.data.fee_invoice.invoice_no, fee.invoice_no);
    assert.equal(linked.body.data.refinery.name, 'Refinery SA');
    assert.equal((await assistant.patch(`/api/bullion/processes/${p.id}/fee-invoice`).send({ service_invoice_id: null })).status, 403);

    const c = await manager.post(`/api/bullion/processes/${p.id}/cancel`).send({ reason: 'refinery closed' });
    assert.equal(c.body.data.status, 'cancelled');
    assert.equal(await status(gold.id), 'in_stock');
    assert.equal((await manager.post(`/api/bullion/processes/${p.id}/complete`).send({ outputs: [{ metal: 'gold', item_type: 'bar', gross_weight_g: '1', purity_pct: '99' }] })).body.error.code, 'PROCESS_STATUS');
    assert.ok((await accounts.get('/api/bullion/processes')).body.total >= 1);
  });
});
