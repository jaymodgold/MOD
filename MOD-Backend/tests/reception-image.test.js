// B24: create a reception from an image — Claude reads the picture into a draft; nothing is saved.
// Claude is replaced by a fake here: no key, no network.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';

let t;
let bko;
let manager;
let accounts;
let sales;
let calls;
let answer;
let buildDraft;
let setAiClient;
let sniff;

const png = () => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(200)]);
const piece = (o) => ({ ref: null, weight_g: null, karat: null, pure_weight_g: null, eaux_g: null, density: null, uncertain: false, note: null, ...o });
const reading = (o) => ({
  document_kind: 'other', document_date: null, document_number: null, transaction_label: null, issuer_name: null, party_name: null, party_phone: null, delivered_by_name: null, metal: 'gold',
  agreed_karat: null, agreed_purity_ppt: null, stated_bar_count: null, stated_total_weight_g: null, stated_total_pure_weight_g: null, stated_total_eaux_g: null, pieces: [], notes: null, ...o,
});
// [weight, karat, eaux, density] rows
const bars = (rows) => rows.map(([w, k, e, d], i) => piece({ ref: 'Barre ' + (i + 1), weight_g: w, karat: k, eaux_g: e ?? null, density: d ?? null }));

// what Claude is expected to read from the sample papers the owner supplied
const screenshot = reading({
  document_kind: 'supplier_invoice', document_date: '2026-12-09', issuer_name: 'DJANKIMBA GOLD', transaction_label: 'VENTE', document_number: '00-2026 1050', party_name: 'dansoko malle',
  stated_bar_count: 2, stated_total_weight_g: 771.81, stated_total_eaux_g: 41.77,
  pieces: bars([[568.04, 22.5, 30.76, 18.4668], [203.77, 22.6, 11.01, 18.5077]]),
  notes: 'Base 73 600; Montant total 53 317 379,71; BAMBARA 10 663 476',
});
const handwritten = reading({
  document_kind: 'handwritten_note', document_date: '2026-12-08', stated_total_weight_g: 2973.84, stated_bar_count: 3, stated_total_eaux_g: 161.53, agreed_karat: 22.5,
  pieces: [piece({ weight_g: 1137.32, karat: 22.5, density: 18.41 }), piece({ weight_g: 1119.39, karat: 22.5, density: 18.41 }), piece({ weight_g: 717.13, karat: 22.5, density: 18.41, uncertain: true, note: 'last digit unclear' })],
  notes: '205.473.755 - 200.000.000 = 5.473.755',
});
const typed = reading({
  document_kind: 'supplier_invoice', document_date: '2026-12-17', issuer_name: 'DANSOKO DIVERS SARL', transaction_label: "FACTURE D'ACHAT", document_number: 'AC-261217-417', party_name: 'KARIM TRAORE',
  stated_total_weight_g: 1359.01, stated_total_pure_weight_g: 1260.33,
  pieces: [[309.54, 22.7, 292.77], [250.94, 21.7, 226.89], [386.98, 21.9, 353.12], [411.55, 22.6, 387.54]].map(([w, k, pure], i) => piece({ ref: 'Barre ' + (i + 1), weight_g: w, karat: k, pure_weight_g: pure })),
});
const fanta = (over, rows) => reading({ document_kind: 'supplier_invoice', issuer_name: 'STE FANTA DIABY ET FRERES', transaction_label: 'ACHAT', party_name: 'STE FANTA DIABY', ...over, pieces: bars(rows) });
const fantaOne = fanta({ document_date: '2026-12-12', document_number: '00-2026 5204', stated_bar_count: 1, stated_total_weight_g: 345.17, stated_total_eaux_g: 18.99 }, [[345.17, 22.1, 18.99, 18.1764]]);
const fantaTwo = fanta({ document_date: '2026-12-11', document_number: '00-2026 5202', stated_bar_count: 1, stated_total_weight_g: 435.0, stated_total_eaux_g: 23.16 }, [[435.0, 23.1, 23.16, 18.7824]]);
const fourteenRows = [
  [1000.01, 22.4, 54.52, 18.3421], [693.7, 22.5, 37.65, 18.425], [619.48, 22.3, 33.88, 18.2845], [501.45, 22.5, 27.17, 18.456], [442.27, 22.6, 23.9, 18.505], [431.1, 22.5, 23.4, 18.4231],
  [415.82, 23.0, 22.21, 18.7222], [399.7, 21.9, 22.1, 18.086], [398.77, 22.1, 21.91, 18.2004], [356.62, 22.0, 19.7, 18.1025], [321.24, 23.4, 16.9, 19.0083], [314.22, 22.6, 17.01, 18.4727],
  [250.3, 23.9, 12.98, 19.2835], [127.67, 21.7, 7.1, 17.9817],
];
const fantaBig = fanta({ document_date: '2026-12-09', document_number: '00-2026 5195', stated_bar_count: 14, stated_total_weight_g: 6272.35, stated_total_eaux_g: 340.43 }, fourteenRows);
const excel = reading({
  document_kind: 'other', document_date: '2026-11-02', party_name: 'fran', stated_total_weight_g: 3412.7, stated_total_pure_weight_g: 3255.87,
  pieces: [[1145.1, 22.91, 1093.09], [1103.4, 22.87, 1051.45], [1164.2, 22.91, 1111.33]].map(([w, k, pure], i) => piece({ ref: String(i + 1), weight_g: w, karat: k, pure_weight_g: pure })),
  notes: 'Engagement oui; Montant total 248 911 074; Relicat -4 028 749',
});

before(async () => {
  t = await setup();
  ({ buildDraft, setAiClient, sniff } = await import('../src/modules/bullion/receptions/image-reader.js'));
  bko = await t.office('BKO');
  manager = await t.login(await t.user({ roles: [['INVENTORY_MANAGER', 'bullion']], location_id: bko.id }));
  accounts = await t.login(await t.user({ roles: [['ACCOUNTS', 'bullion']] }));
  sales = await t.login(await t.user({ roles: [['SALES', 'jewellery']], location_id: bko.id }));
  const admin = await t.login(await t.user({ roles: [['ADMIN', 'all']] }));
  await admin.post('/api/parties').send({ party_type: 'supplier', entity_type: 'company', name: 'Dansoko Malle', phone: '+223 76 71 93 94' });
  await admin.post('/api/parties').send({ party_type: 'supplier', entity_type: 'company', name: 'Kayes Gold' });
  await admin.post('/api/parties').send({ party_type: 'supplier', entity_type: 'company', name: 'Ste Fanta Diaby' });
  await admin.post('/api/parties').send({ party_type: 'customer', entity_type: 'individual', name: 'Karim Traore' });
  setAiClient({
    beta: {
      messages: {
        parse: async (req) => {
          calls.push(req);
          if (answer instanceof Error) throw answer;
          return answer;
        },
      },
    },
  });
});
after(() => {
  setAiClient(null);
  return t.stop();
});

const ok = (r) => ({ stop_reason: 'end_turn', parsed_output: r, usage: { input_tokens: 1500, output_tokens: 400 }, model: 'claude-opus-5-5' });
const read = (who = manager, files = [['slip.png', png()]]) => {
  let r = who.post('/api/bullion/receptions/read-image');
  for (const [name, buf] of files) r = r.attach('files', buf, { filename: name, contentType: 'image/png' });
  return r;
};
const reset = (a) => {
  calls = [];
  answer = a;
};

describe('reading an image into a draft', () => {
  test('the old-program screenshot: weight, carat, density, water weight; the supplier is matched; every check agrees', async () => {
    reset(ok(screenshot));
    const res = await read();
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const d = res.body.data;
    assert.equal(d.document_date, '2026-12-09');
    assert.equal(d.party_matches[0].name, 'Dansoko Malle');
    assert.ok(d.party_matches[0].score >= 0.5);
    // water_weight_g is the weight IN water: the dry weight less the printed "Eaux" (568.04 - 30.76)
    assert.deepEqual(d.pieces.map((p) => [p.weight, p.karat, p.eaux_g, p.water_weight_g, p.density]), [
      ['568.04', '22.5', '30.76', '537.28', '18.4668'],
      ['203.77', '22.6', '11.01', '192.76', '18.5077'],
    ]);
    assert.equal(d.stated_total_weight_g, '771.81');
    assert.deepEqual(d.warnings, []); // weights, water totals and the count of 2 all agree
    assert.match(d.notes, /53 317 379/);
    assert.equal(d.agreed_karat, null); // two different carats
    assert.equal(d.source_reference, 'DJANKIMBA GOLD VENTE 00-2026 1050');
  });

  test('the handwritten note: three bars add up to the total written on it; an unsure bar is flagged', async () => {
    reset(ok(handwritten));
    const d = (await read()).body.data;
    assert.equal(d.pieces.length, 3);
    assert.equal(d.agreed_karat, '22.5');
    assert.equal(d.pieces[2].uncertain, true);
    assert.equal(d.pieces[0].uncertain, false);
    assert.deepEqual(d.warnings, []); // 1137.32 + 1119.39 + 717.13 = 2973.84, and 3 bars
    assert.equal(d.party_matches.length, 0);
    assert.equal(d.document_date, '2026-12-08');
  });

  test('a typed invoice: the party is the client line, not the letterhead; pure weights agree with weight x carat / 24', async () => {
    reset(ok(typed));
    const d = (await read()).body.data;
    assert.equal(d.party_matches[0].name, 'Karim Traore');
    assert.equal(d.issuer_name, 'DANSOKO DIVERS SARL');
    assert.equal(d.pieces.length, 4);
    assert.deepEqual(d.pieces.map((p) => p.pure_weight_g), ['292.77', '226.89', '353.12', '387.54']);
    assert.deepEqual(d.warnings, []); // 1359.01 g and 1260.33 g pure (rounding of 0.01 g is fine)
    assert.equal(d.source_reference, "DANSOKO DIVERS SARL FACTURE D'ACHAT AC-261217-417");
  });

  test('the three Fanta Diaby invoices, including the 14-bar sheet whose weights and water figures add up exactly', async () => {
    for (const [r, n] of [[fantaOne, 1], [fantaTwo, 1], [fantaBig, 14]]) {
      reset(ok(r));
      const d = (await read()).body.data;
      assert.equal(d.pieces.length, n);
      assert.equal(d.party_matches[0].name, 'Ste Fanta Diaby');
      assert.deepEqual(d.warnings, [], JSON.stringify(d.warnings));
    }
    reset(ok(fantaBig));
    const big = (await read()).body.data;
    assert.equal(big.pieces[0].weight, '1000.01');
    assert.equal(big.pieces[13].density, '17.9817');
    assert.equal(big.stated_total_eaux_g, '340.43');
  });

  test('the spreadsheet screenshot: date read day first, pure weights agree', async () => {
    reset(ok(excel));
    const d = (await read()).body.data;
    assert.equal(d.document_date, '2026-11-02');
    assert.equal(d.party_matches.length, 0); // no supplier called fran yet
    assert.ok(d.warnings.every((w) => w.code === 'PARTY_NOT_FOUND'), JSON.stringify(d.warnings));
    assert.equal(d.pieces.length, 3);
  });

  test('a misread figure is caught: weight against pure weight, density against water, totals and count', async () => {
    // 309.54 read as 309.94: the pure weight and both totals no longer agree
    reset(ok({ ...typed, pieces: typed.pieces.map((p, i) => (i === 0 ? { ...p, weight_g: 309.94 } : p)) }));
    let d = (await read()).body.data;
    let codes = d.warnings.map((w) => w.code);
    assert.ok(codes.includes('PURE_MISMATCH') && codes.includes('TOTAL_MISMATCH'), JSON.stringify(codes));
    assert.equal(d.pieces[0].uncertain, true);
    assert.equal(d.pieces[1].uncertain, false);
    // a density that is not weight / water
    reset(ok(fantaOne.pieces && { ...fantaOne, pieces: [{ ...fantaOne.pieces[0], density: 18.9 }] }));
    d = (await read()).body.data;
    assert.ok(d.warnings.some((w) => w.code === 'DENSITY_MISMATCH' && w.piece === 1));
    // a bar missed on the 14-bar sheet
    reset(ok({ ...fantaBig, pieces: fantaBig.pieces.slice(0, 13) }));
    codes = (await read()).body.data.warnings.map((w) => w.code);
    assert.ok(codes.includes('COUNT_MISMATCH') && codes.includes('TOTAL_MISMATCH') && codes.includes('EAUX_TOTAL_MISMATCH'), JSON.stringify(codes));
    // water figure larger than the weight
    reset(ok(fanta({}, [[100, 22, 150, null]])));
    assert.ok((await read()).body.data.warnings.some((w) => w.code === 'BAD_EAUX'));
  });

  test('a density is worked out from weight / water when the paper does not print it', async () => {
    reset(ok(fanta({}, [[345.17, 22.1, 18.99, null]])));
    const d = (await read()).body.data;
    assert.equal(d.pieces[0].density, '18.1764');
    assert.equal(d.pieces[0].water_weight_g, '326.18');
  });

  test('the request sent to Claude: the images, the model, structured output and nothing saved', async () => {
    reset(ok(handwritten));
    const before = await t.prisma.bullion_reception.count();
    await read(manager, [['a.png', png()], ['b.png', png()]]);
    const req = calls[0];
    assert.equal(req.model, 'claude-opus-5-5');
    assert.equal(req.messages[0].content.filter((b) => b.type === 'image').length, 2);
    assert.equal(req.messages[0].content[0].source.media_type, 'image/png');
    assert.ok(req.output_config.format);
    assert.equal(req.fallbacks, 'default');
    assert.match(req.system, /Never invent a value/);
    assert.match(req.system, /weight lost in water/);
    assert.equal(await t.prisma.bullion_reception.count(), before);
    const audit = await t.prisma.audit_log.findMany({ where: { action: 'ai_read' } });
    assert.ok(audit.length >= 1);
    assert.equal(audit.at(-1).changes.files, 2);
  });

  test('warns when a weight or carat is missing or wrong, the party is unknown, or there are no bars', async () => {
    reset(ok(reading({ party_name: 'Nobody Ltd', pieces: [piece({ weight_g: null, karat: 30 }), piece({ weight_g: 10, karat: 22 })] })));
    const w = (await read()).body.data.warnings.map((x) => x.code);
    assert.ok(w.includes('NO_WEIGHT') && w.includes('BAD_KARAT') && w.includes('PARTY_NOT_FOUND'));
    reset(ok(reading({ notes: 'only a total' })));
    assert.ok((await read()).body.data.warnings.some((x) => x.code === 'NO_PIECES'));
  });

  test('a phone number finds the party when the name is not readable', async () => {
    reset(ok(reading({ party_name: 'D. M.', party_phone: '0022376719394', pieces: [piece({ weight_g: 10, karat: 22 })] })));
    const d = (await read()).body.data;
    assert.equal(d.party_matches[0].name, 'Dansoko Malle');
  });
});

describe('checks and failures', () => {
  test('only users who can create receptions; everyone else is refused', async () => {
    reset(ok(screenshot));
    assert.equal((await read(accounts)).status, 403);
    assert.equal((await read(sales)).status, 403);
    assert.equal(calls.length, 0);
  });

  test('refuses no file, a file that is not a picture, too many files and a file over 5 MB', async () => {
    reset(ok(screenshot));
    assert.equal((await manager.post('/api/bullion/receptions/read-image')).body.error.code, 'NO_FILES');
    assert.equal((await read(manager, [['notes.txt', Buffer.from('hello hello hello hello')]])).body.error.code, 'BAD_FILE_TYPE');
    const seven = Array.from({ length: 7 }, (_, i) => [`p${i}.png`, png()]);
    assert.equal((await read(manager, seven)).body.error.code, 'TOO_MANY_FILES');
    const big = Buffer.concat([png(), Buffer.alloc(5 * 1024 * 1024)]);
    assert.equal((await read(manager, [['big.png', big]])).body.error.code, 'FILE_TOO_BIG');
    assert.equal(calls.length, 0);
  });

  test('a PDF is sent as a document', async () => {
    reset(ok(screenshot));
    const pdf = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(100)]);
    const res = await manager.post('/api/bullion/receptions/read-image').attach('files', pdf, { filename: 'inv.pdf', contentType: 'application/pdf' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(calls[0].messages[0].content[0].type, 'document');
  });

  test('Claude refusing, failing or being busy gives a plain message; no key says it is not switched on', async () => {
    reset({ stop_reason: 'refusal', parsed_output: null, usage: {} });
    assert.equal((await read()).body.error.code, 'AI_REFUSED');
    reset({ stop_reason: 'end_turn', parsed_output: null, usage: {} });
    assert.equal((await read()).body.error.code, 'AI_FAILED');
    reset(Object.assign(new Error('boom'), { status: 500 }));
    const failed = await read();
    assert.equal(failed.status, 502);
    assert.equal(failed.body.error.code, 'AI_FAILED');
    reset(Object.assign(new Error('slow down'), { status: 429 }));
    assert.equal((await read()).body.error.code, 'AI_BUSY');
    setAiClient(null); // no fake, and the tests run with no key
    const off = await read();
    assert.equal(off.status, 503);
    assert.equal(off.body.error.code, 'AI_NOT_CONFIGURED');
  });
});

describe('the reason is told when Claude cannot be used', () => {
  const apiError = (status, message) => Object.assign(new Error(message), { status, name: 'APIError', error: { error: { message } } });
  test('a refused request, an unknown model, no credit, a busy service and an empty answer each say what happened', async () => {
    const fresh = await t.login(await t.user({ roles: [['INVENTORY_MANAGER', 'bullion']], location_id: bko.id })); // its own hourly limit
    // an earlier test removed the fake client to test "no key"; put one back
    setAiClient({ beta: { messages: { parse: async (req) => (calls.push(req), answer instanceof Error ? Promise.reject(answer) : answer) } } });
    reset(apiError(400, 'output_config.format: unsupported schema'));
    let r = await read(fresh);
    assert.equal(r.body.error.code, 'AI_REQUEST');
    assert.match(r.body.error.message, /unsupported schema/);
    reset(apiError(404, 'model: claude-opus-5-5'));
    r = await read(fresh);
    assert.equal(r.body.error.code, 'AI_MODEL');
    assert.match(r.body.error.message, /claude-opus-5-5/);
    reset(apiError(400, 'Your credit balance is too low to access the Anthropic API.'));
    r = await read(fresh);
    assert.equal(r.body.error.code, 'AI_NO_CREDIT');
    reset(apiError(529, 'Overloaded'));
    assert.equal((await read(fresh)).body.error.code, 'AI_BUSY');
    reset({ stop_reason: 'max_tokens', parsed_output: null, usage: {} });
    r = await read(fresh);
    assert.equal(r.body.error.code, 'AI_FAILED');
    assert.match(r.body.error.message, /Claude stopped: max_tokens/);
  });
});

describe('helpers', () => {
  test('sniff trusts the bytes, not the name', () => {
    assert.equal(sniff(png()).mime, 'image/png');
    assert.equal(sniff(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(20)])).mime, 'image/jpeg');
    assert.equal(sniff(Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 '), Buffer.alloc(10)])).mime, 'image/webp');
    assert.equal(sniff(Buffer.from('MZ not an image at all')), null);
  });
  test('buildDraft rounds weights to 3 decimals and drops nonsense dates and purities', () => {
    const d = buildDraft(reading({ document_date: '31/12/2026', agreed_purity_ppt: 1500, pieces: [piece({ weight_g: 10.123456, karat: 22.5 })] }), []);
    assert.equal(d.pieces[0].weight, '10.123');
    assert.equal(d.document_date, null);
    assert.equal(d.agreed_purity_ppt, null);
  });
});
