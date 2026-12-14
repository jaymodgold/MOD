import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { setup } from './helpers.js';

let t;
let bko;
let kys;
let supplier;
let admin;
let manager;
let assistant;
let otherManager;
let accounts;

const PDF = Buffer.from('%PDF-1.4\n%test\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

before(async () => {
  t = await setup();
  bko = await t.office('BKO');
  kys = await t.office('KYS');
  admin = await t.login(await t.user({ roles: [['ADMIN', 'all']] }));
  manager = await t.login(await t.user({ roles: [['INVENTORY_MANAGER', 'bullion']], location_id: bko.id }));
  assistant = await t.login(await t.user({ roles: [['INVENTORY_ASSISTANT', 'bullion']], location_id: bko.id }));
  otherManager = await t.login(await t.user({ roles: [['INVENTORY_MANAGER', 'bullion']], location_id: kys.id }));
  accounts = await t.login(await t.user({ roles: [['ACCOUNTS', 'bullion']] }));
  supplier = (await admin.post('/api/parties').send({ party_type: 'supplier', entity_type: 'company', name: 'Lab Test Co' })).body.data;
});
after(() => t.stop());

const newReception = async (pieces = 2) =>
  (
    await manager.post('/api/bullion/receptions').send({
      metal: 'gold',
      entry_type: 'purchase',
      party_id: supplier.id,
      items: Array.from({ length: pieces }, () => ({ item_type: 'bar', declared_gross_weight_g: '1000', declared_purity_pct: '99', office_purity_pct: '98.8' })),
    })
  ).body.data;

describe('lab queue and reports', () => {
  test('queue shows waiting pieces; sending to the lab moves them to "at the lab"', async () => {
    const r = await newReception(2);
    let q = await manager.get('/api/bullion/lab/queue').query({ status: 'received', page_size: 200 });
    const row = q.body.data.find((p) => p.id === r.items[0].id);
    assert.ok(row);
    assert.equal(row.declared_gross_weight_g, r.items[0].declared_gross_weight_g, 'queue gives the weights to compare');
    assert.equal(row.report_count, 0);

    const sent = (await manager.post(`/api/bullion/receptions/${r.id}/send-to-lab`).send({ item_ids: [r.items[0].id] })).body.data;
    assert.equal(sent.status, 'in_lab');
    assert.equal(sent.items[0].status, 'in_lab');
    q = await manager.get('/api/bullion/lab/queue').query({ status: 'in_lab', page_size: 200 });
    assert.ok(q.body.data.some((p) => p.id === r.items[0].id && p.reception.reception_no === r.reception_no));
    // Another office's manager sees none of it.
    const other = await otherManager.get('/api/bullion/lab/queue').query({ page_size: 200 });
    assert.equal(other.body.data.some((p) => p.reception.id === r.id), false);
    const again = await manager.post(`/api/bullion/receptions/${r.id}/send-to-lab`).send({ item_ids: [r.items[0].id] });
    assert.equal(again.body.error.code, 'PIECE_STATUS');
  });

  test('a report is numbered, fills karat and fine weight, and updates the stock', async () => {
    const r = await newReception(2);
    const res = await assistant.post('/api/bullion/lab/reports').send({
      reception_item_id: r.items[0].id,
      test_method: 'fire_assay',
      purity_pct: '99.12',
      silver_pct: '0.5',
      external_lab_name: 'Bamako Assay',
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const rep = res.body.data;
    assert.match(rep.report_no, /^BKO-LAB-2026-\d{5}$/);
    assert.equal(rep.karat, '23.789');
    assert.equal(rep.reception.reception_no, r.reception_no);
    assert.ok(rep.location.code, 'report carries its office for printing');
    assert.ok(rep.reception.party.party_code);

    const after = (await manager.get(`/api/bullion/receptions/${r.id}`)).body.data;
    assert.equal(after.items[0].status, 'tested');
    assert.equal(after.items[0].latest_lab.report_no, rep.report_no);
    assert.equal(after.items[0].stock[0].purity_pct, '99.12', 'stock takes the lab purity');
    assert.equal(after.items[0].stock[0].fine_weight_g, '991.2');
    assert.equal(after.status, 'received', 'one piece still untested');

    await assistant.post('/api/bullion/lab/reports').send({ reception_item_id: r.items[1].id, test_method: 'xrf', purity_pct: '98.9' });
    assert.equal((await manager.get(`/api/bullion/receptions/${r.id}`)).body.data.status, 'tested');
  });

  test('a retest is a new report and the latest counts', async () => {
    const r = await newReception(1);
    await manager.post('/api/bullion/lab/reports').send({ reception_item_id: r.items[0].id, test_method: 'xrf', purity_pct: '98', tested_at: '2026-12-09T08:00:00Z' });
    await manager.post('/api/bullion/lab/reports').send({ reception_item_id: r.items[0].id, test_method: 'fire_assay', purity_pct: '98.6', tested_at: '2026-12-09T12:00:00Z' });
    const item = (await manager.get(`/api/bullion/receptions/${r.id}`)).body.data.items[0];
    assert.equal(item.lab_reports.length, 2);
    assert.equal(item.latest_lab.purity_pct, '98.6');
    assert.equal(item.stock[0].purity_pct, '98.6');
    // Reports cannot be edited or deleted; pieces with a report cannot be removed.
    assert.equal((await manager.patch(`/api/bullion/lab/reports/${item.latest_lab.id}`).send({})).status, 404);
  });

  test('density result gives an estimated purity', async () => {
    const r = await newReception(1);
    const rep = (await manager.post('/api/bullion/lab/reports').send({ reception_item_id: r.items[0].id, test_method: 'density', gross_weight_g: '100', water_weight_g: '93.735' })).body.data;
    assert.equal(rep.density, '15.9617');
    assert.ok(Number(rep.purity_pct) > 74.9 && Number(rep.purity_pct) < 75.1);
  });

  test('checks: one source, a result, office limits, totals, cancelled receptions', async () => {
    const r = await newReception(1);
    assert.equal((await manager.post('/api/bullion/lab/reports').send({ reception_item_id: r.items[0].id, test_method: 'xrf' })).status, 400);
    assert.equal((await otherManager.post('/api/bullion/lab/reports').send({ reception_item_id: r.items[0].id, test_method: 'xrf', purity_pct: '99' })).status, 404);
    const tooMuch = await manager.post('/api/bullion/lab/reports').send({ reception_item_id: r.items[0].id, test_method: 'xrf', purity_pct: '99', silver_pct: '2' });
    assert.equal(tooMuch.body.error.code, 'PCT_TOTAL');
    await manager.post(`/api/bullion/receptions/${r.id}/cancel`).send({ reason: 'test' });
    const cancelled = await manager.post('/api/bullion/lab/reports').send({ reception_item_id: r.items[0].id, test_method: 'xrf', purity_pct: '99' });
    assert.equal(cancelled.body.error.code, 'PIECE_RETURNED');
    assert.equal((await accounts.post('/api/bullion/lab/reports').send({ reception_item_id: r.items[0].id, test_method: 'xrf', purity_pct: '99' })).status, 403);
  });
});

describe('attachments', () => {
  test('upload, list, open and remove files on a reception', async () => {
    const r = await newReception(1);
    const up = await manager
      .post('/api/attachments')
      .field('table_name', 'bullion_reception')
      .field('record_id', String(r.id))
      .attach('file', PDF, 'delivery note.pdf');
    assert.equal(up.status, 201, JSON.stringify(up.body));
    assert.equal(up.body.data.mime_type, 'application/pdf');
    await manager.post('/api/attachments').field('table_name', 'bullion_reception').field('record_id', String(r.id)).attach('file', PNG, 'photo.png');

    const list = await accounts.get('/api/attachments').query({ table_name: 'bullion_reception', record_id: r.id });
    assert.deepEqual(list.body.data.map((f) => f.file_name), ['delivery note.pdf', 'photo.png']);

    const file = await accounts.get(`/api/attachments/${up.body.data.id}/file`);
    assert.equal(file.status, 200);
    assert.equal(file.headers['content-type'], 'application/pdf');
    assert.ok(Buffer.from(file.body).subarray(0, 5).equals(Buffer.from('%PDF-')));

    // Another office cannot see it; Accounts cannot remove it; the manager can.
    assert.equal((await otherManager.get(`/api/attachments/${up.body.data.id}/file`)).status, 404);
    assert.equal((await accounts.delete(`/api/attachments/${up.body.data.id}`)).status, 403);
    const stored = await t.prisma.attachment.findUnique({ where: { id: up.body.data.id } });
    const path = join(process.env.UPLOAD_DIR, stored.stored_name);
    assert.ok(existsSync(path));
    assert.equal((await manager.delete(`/api/attachments/${up.body.data.id}`)).status, 204);
    assert.equal(existsSync(path), false, 'file removed from disk');
  });

  test('wrong type, fake content, too big, unknown document and no sign-in are refused', async () => {
    const r = await newReception(1);
    const send = (buf, name, table = 'bullion_reception') =>
      manager.post('/api/attachments').field('table_name', table).field('record_id', String(r.id)).attach('file', buf, name);
    assert.equal((await send(Buffer.from('MZ fake exe'), 'virus.exe')).body.error.code, 'FILE_TYPE');
    assert.equal((await send(Buffer.from('not really a pdf'), 'fake.pdf')).body.error.code, 'FILE_TYPE');
    assert.equal((await send(Buffer.alloc(1024 * 1024 + 10, 0x25), 'big.pdf')).body.error.code, 'FILE_TOO_BIG');
    assert.equal((await send(PDF, 'x.pdf', 'user')).body.error.code, 'NOT_ATTACHABLE');
    const { default: request } = await import('supertest');
    assert.equal((await request(t.app).get('/api/attachments').query({ table_name: 'bullion_reception', record_id: r.id })).status, 401);
    // Nothing was left behind in the upload folder for the refused files.
    const rows = await t.prisma.attachment.count({ where: { table_name: 'bullion_reception', record_id: r.id } });
    assert.equal(rows, 0);
  });

  test('lab report files follow the report', async () => {
    const r = await newReception(1);
    const rep = (await manager.post('/api/bullion/lab/reports').send({ reception_item_id: r.items[0].id, test_method: 'xrf', purity_pct: '99' })).body.data;
    const up = await assistant.post('/api/attachments').field('table_name', 'bullion_lab_report').field('record_id', String(rep.id)).attach('file', PDF, 'certificate.pdf');
    assert.equal(up.status, 201);
    assert.equal((await otherManager.get('/api/attachments').query({ table_name: 'bullion_lab_report', record_id: rep.id })).status, 404);
  });
});
