// B25: read a lab certificate into a draft of "Import results" rows. Claude is replaced by a fake; the sample
// is the A.R.Y Gold Laboratory PDF the owner supplied (6 certificates, one per page, after a summary page).
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';

let t;
let bko;
let kys;
let admin;
let manager;
let assistant;
let otherManager;
let sales;
let lab;
let supplier;
let setAiClient;
let buildCertificateDraft;
let calls;
let answer;

const WEIGHTS = [906.0, 615.4, 498.5, 824.9, 652.2, 401.5]; // client weights on the summary page
const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(200)]);

// what Claude is expected to read from pages 2 to 7 of the sample
const cert = (n, o) => ({
  page: n + 2, report_no: `CE${9207 + n}`, issue_date: '2026-12-04', test_date: '2026-12-03', client_reference: `DRILLING BAR-LOT-3-${7 + n}`,
  total_weight_g: [906.2, 615.6, 498.7, 825.1, 652.4, 401.7][n], sample_weight_g: [4.6, 2.8, 4.3, 3.0, 2.5, 3.0][n], purity_ppt: [925.5, 902.1, 960.5, 933.7, 920.7, 923.6][n],
  karat: [22.213, 21.651, 23.053, 22.411, 22.1, 22.17][n], deviation: n === 0 || n === 2 ? 'THIS ITEM IS NON HOMOGENEOUS' : null, uncertain: false, note: null, ...o,
});
const SUMMARY = [
  [906.0, 0.925, 838.05], [615.4, 0.902, 555.09], [498.5, 0.96, 478.56], [824.9, 0.933, 769.63], [652.2, 0.92, 600.02], [401.5, 0.923, 370.58],
].map(([c, p, pure]) => ({ client_weight_g: c, purity_fraction: p, pure_weight_g: pure }));
const reading = (o = {}) => ({
  lab_name: 'A.R.Y Gold Laboratory', test_method: 'fire_assay', certificates: [0, 1, 2, 3, 4, 5].map((n) => cert(n)), summary_rows: SUMMARY, skipped_pages: [1], notes: null, ...o,
});

before(async () => {
  t = await setup();
  ({ setAiClient } = await import('../src/utils/ai.js'));
  ({ buildCertificateDraft } = await import('../src/modules/bullion/lab/certificate-reader.js'));
  bko = await t.office('BKO');
  kys = await t.office('KYS');
  admin = await t.login(await t.user({ roles: [['ADMIN', 'all']] }));
  manager = await t.login(await t.user({ roles: [['INVENTORY_MANAGER', 'bullion']], location_id: bko.id }));
  assistant = await t.login(await t.user({ roles: [['INVENTORY_ASSISTANT', 'bullion']], location_id: bko.id }));
  otherManager = await t.login(await t.user({ roles: [['INVENTORY_MANAGER', 'bullion']], location_id: kys.id }));
  sales = await t.login(await t.user({ roles: [['SALES', 'jewellery']], location_id: bko.id }));
  supplier = (await admin.post('/api/parties').send({ party_type: 'supplier', entity_type: 'company', name: 'Babain' })).body.data;
  lab = (await manager.post('/api/labs').send({ code: 'ARY', name: 'A.R.Y Gold Laboratory' })).body.data;
  setAiClient({ beta: { messages: { parse: async (req) => (calls.push(req), answer instanceof Error ? Promise.reject(answer) : answer) } } });
});
after(() => {
  setAiClient(null);
  return t.stop();
});

const ok = (r) => ({ stop_reason: 'end_turn', parsed_output: r, usage: { input_tokens: 9000, output_tokens: 700 }, model: 'claude-opus-5-5' });
const reset = (r) => {
  calls = [];
  answer = r;
};

/** A sent lot of six bars with the summary page's weights. */
async function sentLot(weights = WEIGHTS) {
  const r = (
    await manager.post('/api/bullion/receptions').send({
      metal: 'gold', entry_type: 'purchase', party_id: supplier.id,
      items: weights.map((g) => ({ item_type: 'bar', declared_gross_weight_g: String(g), declared_karat: '22' })),
    })
  ).body.data;
  const lot = (await manager.post('/api/bullion/lab/lots').send({ lab_id: lab.id, metal: 'gold', items: r.items.map((i) => ({ reception_item_id: i.id })) })).body.data;
  const sent = await manager.post(`/api/bullion/lab/lots/${lot.id}/send`);
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  return sent.body.data;
}
const read = (who, lot, files = [['ary.pdf', PDF, 'application/pdf']]) => {
  let r = who.post(`/api/bullion/lab/lots/${lot.id}/read-certificate`);
  for (const [name, buf, type] of files) r = r.attach('files', buf, { filename: name, contentType: type });
  return r;
};

describe('the A.R.Y sample: six certificates after a summary page', () => {
  test('each certificate is matched to its bar by weight (the lab is 0.2 g above), the summary page is skipped', async () => {
    const lot = await sentLot();
    reset(ok(reading()));
    const res = await read(manager, lot);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const d = res.body.data;
    assert.equal(d.lab_name, 'A.R.Y Gold Laboratory');
    assert.equal(d.test_method, 'fire_assay');
    assert.equal(d.tested_at, '2026-12-03');
    assert.deepEqual(d.skipped_pages, [1]);
    assert.equal(d.certificate_count, 6);
    assert.deepEqual(d.rows.map((r) => r.page), [2, 3, 4, 5, 6, 7]);
    assert.deepEqual(d.rows.map((r) => r.report_no), ['CE9207', 'CE9208', 'CE9209', 'CE9210', 'CE9211', 'CE9212']);
    assert.deepEqual(d.rows.map((r) => r.purity_ppt), ['925.5', '902.1', '960.5', '933.7', '920.7', '923.6']);
    assert.deepEqual(d.rows.map((r) => r.item_id), lot.items.map((i) => i.id)); // bar 1 → certificate page 2, and so on
    assert.ok(d.rows.every((r) => r.match === 'weight'), JSON.stringify(d.rows.map((r) => r.match)));
    assert.deepEqual(d.unmatched_items, []);
  });

  test('the two non-homogeneous bars are flagged; the summary page agrees (purity cut to 3 decimals, pure weight)', async () => {
    const lot = await sentLot();
    reset(ok(reading()));
    const d = (await read(manager, lot)).body.data;
    const flagged = d.rows.filter((r) => r.warnings.some((x) => x.code === 'DEVIATION')).map((r) => r.report_no);
    assert.deepEqual(flagged, ['CE9207', 'CE9209']);
    assert.deepEqual(d.warnings, [], JSON.stringify(d.warnings)); // count 6 = 6, summary 925.5 → 0.925 ...
    assert.equal(d.summary.present, true);
    assert.ok(d.rows.every((r) => !r.warnings.some((x) => x.code !== 'DEVIATION')), 'only the deviation warnings');
  });

  test('nothing is saved by reading; the rows then save through the normal results import', async () => {
    const lot = await sentLot();
    reset(ok(reading()));
    const d = (await read(manager, lot)).body.data;
    const before = (await manager.get(`/api/bullion/lab/lots/${lot.id}`)).body.data;
    assert.ok(before.items.every((i) => i.report == null), 'still no result after reading');
    // the screen attaches the certificate PDF to the lot first; the page numbers point into it
    const file = await manager.post('/api/attachments').field('table_name', 'bullion_lab_lot').field('record_id', String(lot.id)).attach('file', PDF, { filename: 'ary.pdf', contentType: 'application/pdf' });
    assert.equal(file.status, 201, JSON.stringify(file.body));
    const save = await manager.post(`/api/bullion/lab/lots/${lot.id}/results`).send({
      test_method: d.test_method, tested_at: d.tested_at, certificate_attachment_id: file.body.data.id,
      results: d.rows.map((r) => ({ item_id: r.item_id, lab_ref: r.report_no, purity_ppt: r.purity_ppt, certificate_page: r.page, remarks: r.deviation })),
    });
    assert.equal(save.status, 201, JSON.stringify(save.body));
    const after2 = save.body.data.lot;
    assert.equal(after2.status, 'completed');
    assert.deepEqual(after2.items.map((i) => i.report.lab_ref), ['CE9207', 'CE9208', 'CE9209', 'CE9210', 'CE9211', 'CE9212']);
    assert.deepEqual(after2.items.map((i) => i.report.certificate_page), [2, 3, 4, 5, 6, 7]);
  });

  test('the request: the PDF as a document, structured output, an audit entry without the file', async () => {
    const lot = await sentLot();
    reset(ok(reading()));
    await read(manager, lot);
    const req = calls[0];
    assert.equal(req.messages[0].content[0].type, 'document');
    assert.ok(req.output_config.format);
    assert.match(req.system, /Total Weight/);
    const audit = (await t.prisma.audit_log.findMany({ where: { action: 'ai_read_certificate', record_id: lot.id } })).at(-1);
    assert.equal(audit.changes.certificates, 6);
    assert.equal(audit.changes.files, 1);
  });
});

describe('matching', () => {
  test('a reference that ends with the lot line or the bar number wins over the weight', async () => {
    const lot = await sentLot();
    reset(ok(reading({ certificates: [0, 1, 2, 3, 4, 5].map((n) => cert(n, { client_reference: `LOT-3-${n + 1}`, total_weight_g: null })) })));
    const d = (await read(manager, lot)).body.data;
    assert.deepEqual(d.rows.map((r) => r.match), Array(6).fill('reference'));
    assert.deepEqual(d.rows.map((r) => r.item_id), lot.items.map((i) => i.id));
  });

  test('two bars of nearly the same weight are not guessed by weight; the order is used only when it is safe', async () => {
    const lot = await sentLot([500.0, 500.1]);
    const two = [0, 1].map((n) => cert(n, { client_reference: null, total_weight_g: 500.2 + n * 0.05 }));
    reset(ok(reading({ certificates: two, summary_rows: [] })));
    const d = (await read(manager, lot)).body.data;
    assert.deepEqual(d.rows.map((r) => r.match), ['order', 'order']);
    assert.ok(d.rows.every((r) => r.warnings.some((x) => x.code === 'BY_ORDER')));
    // one certificate fewer than bars: nothing is guessed
    reset(ok(reading({ certificates: [cert(0, { client_reference: null, total_weight_g: 500.2 })], summary_rows: [] })));
    const one = (await read(manager, lot)).body.data;
    assert.equal(one.rows[0].item_id, null);
    assert.ok(one.rows[0].warnings.some((x) => x.code === 'NO_MATCH'));
    assert.ok(one.warnings.some((x) => x.code === 'COUNT_MISMATCH'));
    assert.equal(one.unmatched_items.length, 2);
  });

  test('a weight too far from our bar is warned about even when the reference matched', () => {
    const items = [{ id: 1, line_no: 1, report: null, piece: { line_no: 1, declared_gross_weight_g: '906' }, reception: { reception_no: 'R-1' } }];
    const d = buildCertificateDraft(reading({ certificates: [cert(0, { client_reference: 'LOT-1', total_weight_g: 910 })], summary_rows: [] }), { items });
    assert.equal(d.rows[0].match, 'reference');
    assert.ok(d.rows[0].warnings.some((x) => x.code === 'WEIGHT_MISMATCH'));
  });
});

describe('checks', () => {
  test('impossible purity, karat that does not fit, a purity worked out from karat, a repeated report', async () => {
    const lot = await sentLot();
    const certs = [
      cert(0, { purity_ppt: 1250 }),
      cert(1, { karat: 19.5 }),
      cert(2, { purity_ppt: null, karat: 23.0 }),
      cert(3, { report_no: 'CE9207' }),
      cert(4),
      cert(5),
    ];
    reset(ok(reading({ certificates: certs, summary_rows: [] })));
    const d = (await read(manager, lot)).body.data;
    const codes = (i) => d.rows[i].warnings.map((x) => x.code);
    assert.ok(codes(0).includes('PURITY_RANGE'));
    assert.ok(codes(1).includes('KARAT_MISMATCH'));
    assert.ok(codes(2).includes('FROM_KARAT'));
    assert.equal(d.rows[2].purity_ppt, '958.3'); // 23 karat = 958.3 ‰
    assert.ok(codes(3).includes('DUPLICATE_REPORT'));
  });

  test('the summary page disagrees with a certificate, or its pure weight does not add up', async () => {
    const lot = await sentLot();
    const bad = SUMMARY.map((s, i) => (i === 1 ? { ...s, purity_fraction: 0.91 } : i === 4 ? { ...s, pure_weight_g: 700 } : s));
    reset(ok(reading({ summary_rows: bad })));
    const codes = (await read(manager, lot)).body.data.warnings.map((x) => x.code);
    assert.ok(codes.includes('SUMMARY_MISMATCH'));
    assert.ok(codes.includes('SUMMARY_PURE'));
  });

  test('purity that is rounded instead of cut would be caught: 960.5 ‰ is 0.960, not 0.961', async () => {
    const lot = await sentLot();
    const wrong = SUMMARY.map((s, i) => (i === 2 ? { ...s, purity_fraction: 0.961, pure_weight_g: 479.06 } : s));
    reset(ok(reading({ summary_rows: wrong })));
    assert.ok((await read(manager, lot)).body.data.warnings.some((x) => x.code === 'SUMMARY_MISMATCH'));
  });
});

describe('who and when', () => {
  test('only a sent lot; the right office; reception managers (Inventory Manager and Assistant); not jewellery users', async () => {
    const lot = await sentLot();
    reset(ok(reading()));
    assert.equal((await read(sales, lot)).status, 403);
    assert.equal((await read(otherManager, lot)).status, 404); // another office: hidden
    assert.equal((await read(assistant, lot)).status, 200);
    const open = (await manager.post('/api/bullion/lab/lots').send({ lab_id: lab.id, metal: 'gold', items: [{ reception_item_id: (await manager.post('/api/bullion/receptions').send({ metal: 'gold', entry_type: 'purchase', party_id: supplier.id, items: [{ item_type: 'bar', declared_gross_weight_g: '100', declared_karat: '22' }] })).body.data.items[0].id }] })).body.data;
    const refused = await read(manager, open);
    assert.equal(refused.status, 400);
    assert.equal(refused.body.error.code, 'LOT_NOT_SENT');
  });

  test('no file, a file that is not a PDF or picture, no key and a Claude failure give plain errors', async () => {
    const lot = await sentLot();
    reset(ok(reading()));
    assert.equal((await manager.post(`/api/bullion/lab/lots/${lot.id}/read-certificate`)).body.error.code, 'NO_FILES');
    assert.equal((await read(manager, lot, [['notes.txt', Buffer.from('hello hello hello'), 'text/plain']])).body.error.code, 'BAD_FILE_TYPE');
    reset({ stop_reason: 'refusal', parsed_output: null, usage: {} });
    assert.equal((await read(manager, lot)).body.error.code, 'AI_REFUSED');
    reset(Object.assign(new Error('boom'), { status: 500 }));
    assert.equal((await read(manager, lot)).body.error.code, 'AI_FAILED');
    setAiClient(null);
    assert.equal((await read(manager, lot)).body.error.code, 'AI_NOT_CONFIGURED');
  });
});
