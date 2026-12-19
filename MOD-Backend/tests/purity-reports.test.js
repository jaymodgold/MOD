// B15: purity reports (the ledger's "purity report only" invoices) — bars of any supplier, buyer
// weight, purity from the report that counts, provisional values, sent with undo, certificates.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import { setup } from './helpers.js';

let t;
let bko;
let kys;
let customer;
let supplier;
let admin;
let manager;
let lab;

const at = (h) => `2026-12-12T${h}:00:00Z`;

before(async () => {
  t = await setup();
  bko = await t.office('BKO');
  kys = await t.office('KYS');
  admin = await t.login(await t.user({ roles: [['ADMIN', 'all']] }));
  manager = await t.login(await t.user({ roles: [['INVENTORY_MANAGER', 'bullion']], location_id: bko.id }));
  customer = (await admin.post('/api/parties').send({ party_type: 'customer', entity_type: 'company', name: 'Buyer Co' })).body.data;
  supplier = (await admin.post('/api/parties').send({ party_type: 'supplier', entity_type: 'company', name: 'Mine Co' })).body.data;
  lab = (await admin.post('/api/labs').send({ code: 'SGS', name: 'SGS Bamako' })).body.data;
});
after(() => t.stop());

async function reception(party, bars, location = bko) {
  const res = await admin.post('/api/bullion/receptions').send({
    location_id: location.id, metal: 'gold', entry_type: 'purchase', party_id: party.id, received_at: at('08'), agreed_karat: '22',
    items: Array.from({ length: bars }, () => ({ item_type: 'bar', declared_gross_weight_g: '1000', declared_karat: '22' })),
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.data;
}

async function pdf(pages) {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i += 1) doc.addPage([200, 200]);
  return Buffer.from(await doc.save());
}

describe('purity reports', () => {
  test('bars, buyer weight, lab purity, sent with undo, cancel and certificate pages', async () => {
    const mine = await reception(customer, 2);
    const other = await reception(supplier, 1);

    // The picker offers bars of the office and metal from any party.
    const picker = await manager.get('/api/bullion/lab/purity-reports/bars?metal=gold');
    assert.equal(picker.status, 200, JSON.stringify(picker.body));
    const ids = picker.body.data.map((b) => b.id);
    for (const b of [...mine.items, ...other.items]) assert.ok(ids.includes(b.id));

    // A supplier cannot receive a purity report; a bar of another office cannot join.
    const base = { party_id: customer.id, metal: 'gold', report_date: at('10'), items: [{ reception_item_id: mine.items[0].id }] };
    assert.equal((await manager.post('/api/bullion/lab/purity-reports').send({ ...base, party_id: supplier.id })).body.error.code, 'PARTY_TYPE');
    const far = await reception(customer, 1, kys);
    assert.equal((await admin.post('/api/bullion/lab/purity-reports').send({ ...base, location_id: bko.id, items: [{ reception_item_id: far.items[0].id }] })).body.error.code, 'OTHER_OFFICE');

    const res = await manager.post('/api/bullion/lab/purity-reports').send({
      ...base,
      agreed_purity_pct: '91.6',
      items: [{ reception_item_id: mine.items[0].id, buyer_weight_g: '1001.5' }, { reception_item_id: mine.items[1].id }, { reception_item_id: other.items[0].id, buyer_weight_g: '998' }],
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const r = res.body.data;
    assert.match(r.report_no, /^BKO-PR-2026-\d{5}$/);
    assert.equal(r.complete, false);
    // No lab yet: provisional pure weight on the agreed purity (buyer weight, else declared).
    assert.deepEqual(r.items.map((b) => b.provisional.pure_weight_g), ['917.374', '916', '914.168']);
    assert.equal(r.totals.provisional_pure_weight_g, '2747.542');

    // A bar is on one open report only.
    assert.equal((await manager.post('/api/bullion/lab/purity-reports').send(base)).body.error.code, 'ON_OTHER_REPORT');
    assert.ok(!(await manager.get('/api/bullion/lab/purity-reports/bars?metal=gold')).body.data.some((b) => b.id === mine.items[0].id));

    // Lab lot with a certificate PDF; results with pages.
    const lot = (await manager.post('/api/bullion/lab/lots').send({ lot_type: 'lot', lab_id: lab.id, metal: 'gold', items: r.items.map((b) => ({ reception_item_id: b.reception_item_id })) })).body.data;
    const cert = (await manager.post('/api/attachments').field('table_name', 'bullion_lab_lot').field('record_id', String(lot.id)).attach('file', await pdf(3), 'certificate.pdf')).body.data;
    await manager.post(`/api/bullion/lab/lots/${lot.id}/send`);
    const results = await manager.post(`/api/bullion/lab/lots/${lot.id}/results`).send({
      test_method: 'fire_assay', certificate_attachment_id: cert.id,
      results: [
        { item_id: lot.items[0].id, lab_ref: 'L1', purity_ppt: '916.79', certificate_page: 1 },
        { item_id: lot.items[1].id, lab_ref: 'L2', purity_ppt: '995', certificate_page: 3 },
      ],
    });
    assert.equal(results.status, 201, JSON.stringify(results.body));

    // Sending needs every buyer weight and every lab result.
    assert.equal((await manager.post(`/api/bullion/lab/purity-reports/${r.id}/sent`)).body.error.code, 'BUYER_WEIGHT_MISSING');
    const edit = await manager.put(`/api/bullion/lab/purity-reports/${r.id}`).send({
      party_id: customer.id, agreed_purity_pct: '91.6',
      items: [{ reception_item_id: mine.items[0].id, buyer_weight_g: '1001.5' }, { reception_item_id: mine.items[1].id, buyer_weight_g: '1000' }, { reception_item_id: other.items[0].id, buyer_weight_g: '998' }],
    });
    assert.equal(edit.status, 200, JSON.stringify(edit.body));
    assert.equal((await manager.post(`/api/bullion/lab/purity-reports/${r.id}/sent`)).body.error.code, 'LAB_PENDING');
    await manager.post(`/api/bullion/lab/lots/${lot.id}/items/${lot.items[2].id}/result`).send({ test_method: 'fire_assay', purity_ppt: '900' });

    const full = (await manager.get(`/api/bullion/lab/purity-reports/${r.id}`)).body.data;
    // 916.79 ppt → 91.679 %; 1001.5 × 91.679 % = 918.165 g; 1000 × 99.5 % = 995; 998 × 90 % = 898.2.
    assert.deepEqual(full.items.map((b) => [b.purity_pct, b.pure_weight_g, b.lab.lab_ref]), [
      ['91.679', '918.165', 'L1'],
      ['99.5', '995', 'L2'],
      ['90', '898.2', null],
    ]);
    assert.equal(full.complete, true);
    assert.equal(full.totals.pure_weight_g, '2811.365');
    assert.equal(full.totals.ounces, '90.387');
    assert.equal(full.items[0].ounces, '29.52');
    assert.equal(full.totals.ounce_g, '31.1034768', 'no weight type is marked: the troy ounce');
    // The ounce is the weight type marked as the ounce in Setup.
    const mark = (await admin.post('/api/weight-types').send({ name: 'Test oz', weight_g: '30', is_ounce: true })).body.data;
    const marked = (await manager.get(`/api/bullion/lab/purity-reports/${r.id}`)).body.data;
    assert.equal(marked.totals.ounce_g, '30');
    assert.equal(marked.totals.ounces, '93.712'); // 2811.365 / 30
    assert.equal(marked.items[0].ounces, '30.606'); // 918.165 / 30 = 30.6055
    await admin.patch(`/api/weight-types/${mark.id}`).send({ is_active: false });
    assert.equal((await manager.get(`/api/bullion/lab/purity-reports/${r.id}`)).body.data.totals.ounces, '90.387', 'an inactive type is not the ounce');

    const sent = await manager.post(`/api/bullion/lab/purity-reports/${r.id}/sent`);
    assert.equal(sent.status, 200, JSON.stringify(sent.body));
    assert.ok(sent.body.data.report_sent_at);
    assert.equal((await manager.put(`/api/bullion/lab/purity-reports/${r.id}`).send({ party_id: customer.id, items: [{ reception_item_id: mine.items[0].id }] })).body.error.code, 'REPORT_SENT');
    assert.equal((await manager.post(`/api/bullion/lab/purity-reports/${r.id}/cancel`).send({ reason: 'x' })).body.error.code, 'REPORT_SENT');

    const list = await manager.get('/api/bullion/lab/purity-reports?sent=yes');
    assert.deepEqual(list.body.data.map((x) => [x.report_no, x.bar_count, x.buyer_weight_g]), [[r.report_no, 3, '2999.5']]);
    assert.equal((await manager.get('/api/bullion/lab/purity-reports?sent=no')).body.total, 0);

    // Certificates: pages 1 and 3 of the lab PDF; the third bar has no page.
    const certs = await manager.get(`/api/bullion/lab/purity-reports/${r.id}/certificates`).buffer(true).parse((res, cb) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    assert.equal(certs.status, 200);
    assert.equal(certs.headers['content-type'], 'application/pdf');
    assert.equal((await PDFDocument.load(certs.body)).getPageCount(), 2);

    // Undo sent, then cancel: the bars are free again.
    const undo = await manager.delete(`/api/bullion/lab/purity-reports/${r.id}/sent`);
    assert.equal(undo.body.data.report_sent_at, null);
    const cancelled = await manager.post(`/api/bullion/lab/purity-reports/${r.id}/cancel`).send({ reason: 'Wrong customer' });
    assert.equal(cancelled.body.data.status, 'cancelled');
    assert.ok((await manager.get('/api/bullion/lab/purity-reports/bars?metal=gold')).body.data.some((b) => b.id === mine.items[0].id));
  });

  test('another office cannot see the report', async () => {
    const r = await reception(customer, 1);
    const rep = (await manager.post('/api/bullion/lab/purity-reports').send({ party_id: customer.id, metal: 'gold', items: [{ reception_item_id: r.items[0].id }] })).body.data;
    const kysUser = await t.login(await t.user({ roles: [['INVENTORY_MANAGER', 'bullion']], location_id: kys.id }));
    assert.equal((await kysUser.get(`/api/bullion/lab/purity-reports/${rep.id}`)).status, 404);
  });
});
