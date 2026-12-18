import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';
import { cut3, purityFromPpt } from '../src/utils/weights.js';
import { fillTest } from '../src/modules/bullion/receptions/pieces.js';

// B2.4 (decided 2026-12-11, from the Gold Settlement Ledger): labs, lab lots and retest lots,
// which report counts per piece, purity in ppt cut (not rounded), agreed carat never from density.

let t;
let bko;
let kys;
let supplier;
let admin;
let manager;
let assistant;
let otherManager;
let sales;
let labA;
let labB;

const PDF = Buffer.from('%PDF-1.4\n%test\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');

before(async () => {
  t = await setup();
  bko = await t.office('BKO');
  kys = await t.office('KYS');
  admin = await t.login(await t.user({ roles: [['ADMIN', 'all']] }));
  manager = await t.login(await t.user({ roles: [['INVENTORY_MANAGER', 'bullion']], location_id: bko.id }));
  assistant = await t.login(await t.user({ roles: [['INVENTORY_ASSISTANT', 'bullion']], location_id: bko.id }));
  otherManager = await t.login(await t.user({ roles: [['INVENTORY_MANAGER', 'bullion']], location_id: kys.id }));
  sales = await t.login(await t.user({ roles: [['SALES', 'jewellery']], location_id: bko.id }));
  supplier = (await admin.post('/api/parties').send({ party_type: 'supplier', entity_type: 'company', name: 'Lot Test Co' })).body.data;
  labA = (await manager.post('/api/labs').send({ code: 'lab-a', name: 'Bamako Assay' })).body.data;
  labB = (await admin.post('/api/labs').send({ code: 'LAB-B', name: 'Dubai Refinery Lab' })).body.data;
});
after(() => t.stop());

const newReception = async (pieces = 2, by = manager) =>
  (
    await by.post('/api/bullion/receptions').send({
      metal: 'gold',
      entry_type: 'purchase',
      party_id: supplier.id,
      items: Array.from({ length: pieces }, () => ({ item_type: 'bar', declared_gross_weight_g: '1000', declared_karat: '22', office_purity_pct: '91.5' })),
    })
  ).body.data;

const lot = (items, extra = {}) => manager.post('/api/bullion/lab/lots').send({ lab_id: labA.id, metal: 'gold', items, ...extra });
const piece = (r, i = 0) => ({ reception_item_id: r.items[i].id });

describe('purity rules', () => {
  test('ppt → % is cut, not rounded; the agreed carat never comes from density', () => {
    assert.equal(purityFromPpt('916.79').toString(), '91.679');
    assert.equal(purityFromPpt('999.99').toString(), '99.999');
    assert.equal(cut3('91.6799').toString(), '91.679');
    const declared = fillTest('gold', { declared_gross_weight_g: '100', declared_water_weight_g: '94.82' }, 'declared');
    assert.ok(declared.declared_density, 'density is still worked out');
    assert.equal(declared.declared_purity_pct, undefined, 'no purity from density for the agreed value');
    const office = fillTest('gold', { office_gross_weight_g: '100', office_water_weight_g: '94.82' }, 'office');
    assert.ok(office.office_purity_pct, 'the office test still estimates purity from density');
  });
});

describe('labs (Setup)', () => {
  test('Inventory Manager and Admin manage labs; codes are unique; everyone can list them', async () => {
    assert.equal(labA.code, 'LAB-A');
    assert.equal((await manager.post('/api/labs').send({ code: 'LAB-A', name: 'Again' })).body.error.code, 'CODE_EXISTS');
    assert.equal((await assistant.post('/api/labs').send({ code: 'X', name: 'X' })).status, 403);
    assert.equal((await sales.get('/api/labs')).status, 200);
    const off = await admin.patch(`/api/labs/${labB.id}`).send({ phone: '+971 4 000 0000' });
    assert.equal(off.body.data.phone, '+971 4 000 0000');
  });
});

describe('lab lots', () => {
  test('a lot mixes receptions, is numbered per office, sends pieces to the lab and completes with the last result', async () => {
    const r1 = await newReception(2);
    const r2 = await newReception(1);
    const res = await lot([piece(r1, 0), piece(r1, 1), piece(r2, 0)], { remarks: 'Weekly batch' });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const l = res.body.data;
    assert.match(l.lot_no, /^BKO-LOT-\d{4}-\d{5}$/);
    assert.equal(l.status, 'open');
    assert.equal(l.items.length, 3);
    assert.equal(l.lab.name, 'Bamako Assay');

    // A piece cannot be in two open lots; open lots can drop pieces.
    assert.equal((await lot([piece(r1, 0)])).body.error.code, 'IN_OTHER_LOT');
    const dropped = (await manager.delete(`/api/bullion/lab/lots/${l.id}/items/${l.items[2].id}`)).body.data;
    assert.equal(dropped.items.length, 2);
    await manager.post(`/api/bullion/lab/lots/${l.id}/items`).send({ items: [piece(r2, 0)] });

    // Results only once sent.
    assert.equal((await manager.post(`/api/bullion/lab/lots/${l.id}/items/${l.items[0].id}/result`).send({ test_method: 'fire_assay', purity_ppt: '916.79' })).body.error.code, 'LOT_STATUS');
    const sent = (await manager.post(`/api/bullion/lab/lots/${l.id}/send`)).body.data;
    assert.equal(sent.status, 'sent');
    assert.equal((await manager.get(`/api/bullion/receptions/${r1.id}`)).body.data.status, 'in_lab');
    const q = (await manager.get('/api/bullion/lab/queue').query({ page_size: 200 })).body.data;
    assert.equal(q.find((p) => p.id === r1.items[0].id).lot.lot_no, l.lot_no);

    // The lab's certificate is a file on the lot; each result points at its page.
    const cert = (await manager.post('/api/attachments').field('table_name', 'bullion_lab_lot').field('record_id', String(l.id)).attach('file', PDF, 'certificate.pdf')).body.data;
    const first = await manager.post(`/api/bullion/lab/lots/${l.id}/items/${sent.items[0].id}/result`).send({
      test_method: 'fire_assay', purity_ppt: '916.79', net_weight_g: '1000', lab_ref: 'BA-2291', certificate_attachment_id: cert.id, certificate_page: 3,
    });
    assert.equal(first.status, 201, JSON.stringify(first.body));
    const report = (await manager.get(`/api/bullion/lab/reports/${first.body.data.report_id}`)).body.data;
    assert.equal(report.purity_pct, '91.679', 'ppt is cut, not rounded');
    assert.equal(report.purity_ppt, '916.79');
    assert.equal(report.lab_ref, 'BA-2291');
    assert.equal(report.certificate_page, 3);
    assert.equal(report.lab.id, labA.id);
    assert.equal(report.lot.lot_no, l.lot_no);
    assert.equal(report.external_lab_name, 'Bamako Assay');
    assert.equal((await manager.post(`/api/bullion/lab/lots/${l.id}/items/${sent.items[0].id}/result`).send({ test_method: 'xrf', purity_pct: '91' })).body.error.code, 'HAS_RESULT');

    // ppt and % must agree; a certificate must be the lot's own file.
    const mismatch = await manager.post(`/api/bullion/lab/lots/${l.id}/items/${sent.items[1].id}/result`).send({ test_method: 'xrf', purity_ppt: '916.79', purity_pct: '91.68' });
    assert.equal(mismatch.body.error.code, 'PPT_MISMATCH');
    const recFile = (await manager.post('/api/attachments').field('table_name', 'bullion_reception').field('record_id', String(r1.id)).attach('file', PDF, 'note.pdf')).body.data;
    const wrongFile = await manager.post(`/api/bullion/lab/lots/${l.id}/items/${sent.items[1].id}/result`).send({ test_method: 'xrf', purity_pct: '91', certificate_attachment_id: recFile.id });
    assert.equal(wrongFile.body.error.code, 'CERTIFICATE_FILE');

    await manager.post(`/api/bullion/lab/lots/${l.id}/items/${sent.items[1].id}/result`).send({ test_method: 'xrf', purity_pct: '91.2' });
    const done = (await manager.post(`/api/bullion/lab/lots/${l.id}/items/${sent.items[2].id}/result`).send({ test_method: 'xrf', purity_pct: '91.3' })).body.data.lot;
    assert.equal(done.status, 'completed');
    assert.equal((await manager.get(`/api/bullion/receptions/${r1.id}`)).body.data.status, 'tested');
    const list = (await manager.get('/api/bullion/lab/lots').query({ status: 'completed' })).body.data;
    const row = list.find((x) => x.id === l.id);
    assert.equal(row.piece_count, 3);
    assert.equal(row.result_count, 3);
  });

  test('lot checks: office, metal, already tested, another office cannot see it', async () => {
    const r = await newReception(1);
    assert.equal((await lot([piece(r)], { metal: 'silver' })).body.error.code, 'OTHER_METAL');
    const kysRec = (await admin.post('/api/bullion/receptions').send({ location_id: kys.id, metal: 'gold', entry_type: 'purchase', party_id: supplier.id, items: [{ item_type: 'bar', declared_gross_weight_g: '10' }] })).body.data;
    assert.equal((await lot([{ reception_item_id: kysRec.items[0].id }])).body.error.code, 'OTHER_OFFICE');
    await manager.post('/api/bullion/lab/reports').send({ reception_item_id: r.items[0].id, test_method: 'xrf', purity_pct: '91' });
    assert.equal((await lot([piece(r)])).body.error.code, 'ALREADY_TESTED');
    const l = (await lot([piece(await newReception(1))])).body.data;
    assert.equal((await otherManager.get(`/api/bullion/lab/lots/${l.id}`)).status, 404);
    assert.equal((await assistant.post('/api/bullion/lab/lots').send({ lab_id: labA.id, metal: 'gold', items: [piece(await newReception(1))] })).status, 201, 'assistants make lots too');
  });

  test('cancelling a sent lot puts untested pieces back to waiting', async () => {
    const r = await newReception(1);
    const l = (await lot([piece(r)])).body.data;
    await manager.post(`/api/bullion/lab/lots/${l.id}/send`);
    assert.equal((await manager.post(`/api/bullion/lab/lots/${l.id}/cancel`).send({})).status, 400, 'a reason is needed');
    const c = (await manager.post(`/api/bullion/lab/lots/${l.id}/cancel`).send({ reason: 'Lab closed' })).body.data;
    assert.equal(c.status, 'cancelled');
    const after = (await manager.get(`/api/bullion/receptions/${r.id}`)).body.data;
    assert.equal(after.items[0].status, 'received');
    assert.equal(after.status, 'received');
    assert.equal((await lot([piece(r)])).status, 201, 'the piece can go in a new lot');
  });
});

describe('retest lots and which report counts', () => {
  test('a retest goes to a different lab; the user then chooses which report counts', async () => {
    const r = await newReception(1);
    const l = (await lot([piece(r)])).body.data;
    await manager.post(`/api/bullion/lab/lots/${l.id}/send`);
    const sent = (await manager.get(`/api/bullion/lab/lots/${l.id}`)).body.data;
    await manager.post(`/api/bullion/lab/lots/${l.id}/items/${sent.items[0].id}/result`).send({ test_method: 'fire_assay', purity_ppt: '915.5', net_weight_g: '1000' });

    assert.equal((await lot([piece(r)], { lot_type: 'retest' })).body.error.code, 'SAME_LAB');
    const untested = await newReception(1);
    assert.equal((await lot([piece(untested)], { lot_type: 'retest', lab_id: labB.id })).body.error.code, 'NOT_TESTED');
    const rt = (await lot([piece(r)], { lot_type: 'retest', lab_id: labB.id })).body.data;
    assert.match(rt.lot_no, /^BKO-RT-\d{4}-\d{5}$/);
    await manager.post(`/api/bullion/lab/lots/${rt.id}/send`);
    let item = (await manager.get(`/api/bullion/receptions/${r.id}`)).body.data.items[0];
    assert.equal(item.stock[0].purity_pct, '91.55', 'the first report counts until the retest has results');
    assert.equal(item.status, 'tested', 'a tested piece keeps its status while retested');

    const rtFull = (await manager.get(`/api/bullion/lab/lots/${rt.id}`)).body.data;
    await manager.post(`/api/bullion/lab/lots/${rt.id}/items/${rtFull.items[0].id}/result`).send({ test_method: 'fire_assay', purity_ppt: '917.2', net_weight_g: '1000' });
    item = (await manager.get(`/api/bullion/receptions/${r.id}`)).body.data.items[0];
    assert.equal(item.latest_lab.purity_pct, '91.72', 'by default the retest counts');
    assert.equal(item.stock[0].purity_pct, '91.72');

    // The user picks the first report for this piece; stock follows.
    const first = item.lab_reports.find((x) => x.purity_pct === '91.55');
    const chosen = (await manager.put(`/api/bullion/receptions/${r.id}/items/${item.id}/counting-report`).send({ lab_report_id: first.id })).body.data.items[0];
    assert.equal(chosen.counting_lab_report_id, first.id);
    assert.equal(chosen.latest_lab.id, first.id);
    assert.equal(chosen.stock[0].purity_pct, '91.55');
    assert.equal(chosen.lab_reports[0].lab.name, 'Dubai Refinery Lab');

    // Back to the default; a report of another piece is refused.
    const back = (await manager.put(`/api/bullion/receptions/${r.id}/items/${item.id}/counting-report`).send({ lab_report_id: null })).body.data.items[0];
    assert.equal(back.stock[0].purity_pct, '91.72');
    const other = await newReception(1);
    const otherReport = (await manager.post('/api/bullion/lab/reports').send({ reception_item_id: other.items[0].id, test_method: 'xrf', purity_pct: '90' })).body.data;
    const wrong = await manager.put(`/api/bullion/receptions/${r.id}/items/${item.id}/counting-report`).send({ lab_report_id: otherReport.id });
    assert.equal(wrong.body.error.code, 'NOT_THIS_PIECE');
  });

  test('a single report without a lot still works, with a lab from the list and ppt', async () => {
    const r = await newReception(1);
    const res = await manager.post('/api/bullion/lab/reports').send({ reception_item_id: r.items[0].id, test_method: 'xrf', lab_id: labB.id, purity_ppt: '999.99', lab_ref: 'Q-1' });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.data.purity_pct, '99.999');
    assert.equal(res.body.data.lab.code, 'LAB-B');
    assert.equal(res.body.data.lot, null);
  });
});

describe('importing lab results (B14)', () => {
  test('all results of a lot in one call; all or nothing, the failing row named', async () => {
    const r = await newReception(3);
    const l = (await lot([piece(r, 0), piece(r, 1), piece(r, 2)])).body.data;
    const sent = (await manager.post(`/api/bullion/lab/lots/${l.id}/send`)).body.data;
    const [a, b, c] = sent.items.map((i) => i.id);
    const shared = { test_method: 'fire_assay', tested_at: '2026-12-10T10:00:00Z' };

    // Row 2 is wrong (both ppt and a different %): nothing is saved.
    const bad = await manager.post(`/api/bullion/lab/lots/${l.id}/results`).send({ ...shared, results: [{ item_id: a, purity_ppt: '916.79' }, { item_id: b, purity_ppt: '916.79', purity_pct: '91.00' }] });
    assert.equal(bad.status, 400);
    assert.match(bad.body.error.message, /^Row 2: /);
    assert.equal((await manager.get(`/api/bullion/lab/lots/${l.id}`)).body.data.items.filter((i) => i.lab_report_id).length, 0);
    assert.equal((await manager.post(`/api/bullion/lab/lots/${l.id}/results`).send({ ...shared, results: [{ item_id: a, purity_ppt: '916' }, { item_id: a, purity_ppt: '917' }] })).body.error.code, 'DUPLICATE_PIECE');

    // Two now, the last one later: the lot completes with it.
    const two = await manager.post(`/api/bullion/lab/lots/${l.id}/results`).send({ ...shared, results: [{ item_id: a, lab_ref: 'L-1', purity_ppt: '916.79' }, { item_id: b, lab_ref: 'L-2', purity_ppt: '999.99' }] });
    assert.equal(two.status, 201, JSON.stringify(two.body));
    assert.equal(two.body.data.report_ids.length, 2);
    assert.equal(two.body.data.lot.status, 'sent');
    const rep = two.body.data.lot.items.find((i) => i.id === a).report;
    assert.equal(rep.purity_pct, '91.679');
    assert.equal(rep.lab_ref, 'L-1');
    const last = (await manager.post(`/api/bullion/lab/lots/${l.id}/results`).send({ test_method: 'xrf', results: [{ item_id: c, purity_pct: '91.5' }] })).body.data;
    assert.equal(last.lot.status, 'completed');
    assert.equal((await manager.post(`/api/bullion/lab/lots/${l.id}/results`).send({ ...shared, results: [{ item_id: c, purity_pct: '91' }] })).body.error.code, 'LOT_STATUS');
  });
});

describe('lot bars link on to their invoice and purity report', () => {
  test('each lot item lists the invoices and the purity reports that carry its bar', async () => {
    const r = await newReception(2);
    const l = (await lot([piece(r, 0), piece(r, 1)])).body.data;
    const plain = (await manager.get(`/api/bullion/lab/lots/${l.id}`)).body.data;
    assert.deepEqual(plain.items.map((i) => [i.invoices.length, i.purity_reports.length]), [[0, 0], [0, 0]]);

    const inv = await admin.post('/api/bullion/invoices').send({
      location_id: bko.id, invoice_type: 'purchase', metal: 'gold', pricing_type: 'unfixed', party_id: supplier.id, margin_pct: '10', provisional_rate_per_g: '50000',
      lines: [{ line_type: 'gold', reception_item_id: r.items[0].id, premium_per_g: '-50' }],
    });
    assert.equal(inv.status, 201, JSON.stringify(inv.body));
    const customer = (await admin.post('/api/parties').send({ party_type: 'customer', entity_type: 'company', name: 'Lot Link Buyer' })).body.data;
    const pr = await manager.post('/api/bullion/lab/purity-reports').send({ party_id: customer.id, metal: 'gold', report_date: '2026-12-10T10:00:00Z', items: [{ reception_item_id: r.items[0].id }] });
    assert.equal(pr.status, 201, JSON.stringify(pr.body));

    const linked = (await manager.get(`/api/bullion/lab/lots/${l.id}`)).body.data;
    const bar1 = linked.items.find((i) => i.reception_item_id === r.items[0].id);
    const bar2 = linked.items.find((i) => i.reception_item_id === r.items[1].id);
    assert.deepEqual(bar1.invoices.map((i) => i.invoice_no), [inv.body.data.invoice_no]);
    assert.equal(bar1.invoices[0].invoice_type, 'purchase');
    assert.deepEqual(bar1.purity_reports.map((x) => x.report_no), [pr.body.data.report_no]);
    assert.deepEqual([bar2.invoices.length, bar2.purity_reports.length], [0, 0]);
    assert.equal(bar1.piece.bullion_invoice_item, undefined);
  });
});
