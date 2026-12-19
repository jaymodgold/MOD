// B24: create a reception from an image. Claude reads only the bars (weight and carat); the rest of the paper is
// ignored. Claude is replaced by a fake here: no key, no network. The papers are the owner's samples.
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
// what Claude returns: 0 = not shown
const bar = (weight_g, karat, uncertain = false) => ({ weight_g, karat, uncertain });
const reading = (pieces, stated_total_weight_g = 0) => ({ pieces, stated_total_weight_g });

const screenshot = reading([bar(568.04, 22.5), bar(203.77, 22.6)], 771.81);
const handwritten = reading([bar(1137.32, 22.5), bar(1119.39, 22.5), bar(717.13, 22.5, true)], 2973.84);
const typed = reading([bar(309.54, 22.7), bar(250.94, 21.7), bar(386.98, 21.9), bar(411.55, 22.6)], 1359.01);
const fourteen = reading(
  [
    [1000.01, 22.4], [693.7, 22.5], [619.48, 22.3], [501.45, 22.5], [442.27, 22.6], [431.1, 22.5], [415.82, 23.0],
    [399.7, 21.9], [398.77, 22.1], [356.62, 22.0], [321.24, 23.4], [314.22, 22.6], [250.3, 23.9], [127.67, 21.7],
  ].map(([w, k]) => bar(w, k)),
  6272.35,
);
const excel = reading([bar(1145.1, 22.91), bar(1103.4, 22.87), bar(1164.2, 22.91)], 3412.7);

before(async () => {
  t = await setup();
  ({ buildDraft, setAiClient, sniff } = await import('../src/modules/bullion/receptions/image-reader.js'));
  bko = await t.office('BKO');
  manager = await t.login(await t.user({ roles: [['INVENTORY_MANAGER', 'bullion']], location_id: bko.id }));
  accounts = await t.login(await t.user({ roles: [['ACCOUNTS', 'bullion']] }));
  sales = await t.login(await t.user({ roles: [['SALES', 'jewellery']], location_id: bko.id }));
  setAiClient({ beta: { messages: { parse: async (req) => (calls.push(req), answer instanceof Error ? Promise.reject(answer) : answer) } } });
});
after(() => {
  setAiClient(null);
  return t.stop();
});

const ok = (r) => ({ stop_reason: 'end_turn', parsed_output: r, usage: { input_tokens: 1500, output_tokens: 200 }, model: 'claude-opus-5-5' });
const read = (who = manager, files = [['slip.png', png()]]) => {
  let r = who.post('/api/bullion/receptions/read-image');
  for (const [name, buf] of files) r = r.attach('files', buf, { filename: name, contentType: 'image/png' });
  return r;
};
const reset = (a) => {
  calls = [];
  answer = a;
};

describe('reading an image into bars', () => {
  test('only the bars come back: weight and carat, nothing else', async () => {
    reset(ok(screenshot));
    const res = await read();
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(Object.keys(res.body.data).sort(), ['pieces', 'stated_total_weight_g', 'warnings']);
    assert.deepEqual(res.body.data.pieces, [
      { weight: '568.04', karat: '22.5', uncertain: false },
      { weight: '203.77', karat: '22.6', uncertain: false },
    ]);
    assert.deepEqual(res.body.data.warnings, []); // 568.04 + 203.77 = 771.81
  });

  test('the owner\'s papers: handwritten note, typed invoice, 14-bar sheet, spreadsheet all add up to their printed totals', async () => {
    for (const [r, n] of [[handwritten, 3], [typed, 4], [fourteen, 14], [excel, 3]]) {
      reset(ok(r));
      const d = (await read()).body.data;
      assert.equal(d.pieces.length, n);
      assert.deepEqual(d.warnings, [], JSON.stringify(d.warnings));
    }
    reset(ok(handwritten));
    const d = (await read()).body.data;
    assert.equal(d.pieces[2].uncertain, true);
    assert.equal(d.pieces[0].uncertain, false);
  });

  test('warns when the bars do not add up to the printed total, or a weight or carat is missing or wrong', async () => {
    reset(ok(reading([bar(100, 22), bar(200, 22)], 310)));
    assert.deepEqual((await read()).body.data.warnings.map((w) => w.code), ['TOTAL_MISMATCH']);
    reset(ok(reading([bar(0, 22), bar(10, 0), bar(10, 30)])));
    const d = (await read()).body.data;
    assert.deepEqual(d.warnings.map((w) => w.code), ['NO_WEIGHT', 'NO_KARAT', 'BAD_KARAT']);
    assert.equal(d.pieces[0].weight, null);
    assert.equal(d.pieces[0].uncertain, true);
    assert.equal(d.pieces[1].karat, null);
    assert.equal(d.pieces[2].karat, null);
    reset(ok(reading([])));
    assert.deepEqual((await read()).body.data.warnings.map((w) => w.code), ['NO_PIECES']);
  });

  test('the request sent to Claude: the images, the model, a small format and nothing saved', async () => {
    reset(ok(handwritten));
    const before = await t.prisma.bullion_reception.count();
    await read(manager, [['a.png', png()], ['b.png', png()]]);
    const req = calls[0];
    assert.equal(req.model, 'claude-opus-5-5');
    assert.equal(req.messages[0].content.filter((b) => b.type === 'image').length, 2);
    assert.ok(req.output_config.format);
    assert.equal(req.fallbacks, 'default');
    assert.match(req.system, /Return ONLY the bars/);
    assert.equal(await t.prisma.bullion_reception.count(), before);
    const audit = (await t.prisma.audit_log.findMany({ where: { action: 'ai_read' } })).at(-1);
    assert.equal(audit.changes.files, 2);
    assert.equal(audit.changes.pieces, 3);
  });
});

describe('checks and failures', () => {
  test('users who can create receptions or purchase invoices may read; everyone else is refused', async () => {
    reset(ok(screenshot));
    assert.equal((await read(sales)).status, 403);
    assert.equal(calls.length, 0);
    assert.equal((await read(accounts)).status, 200); // Accounts make invoices, which can bring their own bars
    assert.equal(calls.length, 1);
  });

  test('refuses no file, a file that is not a picture, too many files and a picture over 5 MB', async () => {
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

  test('Claude refusing or failing gives a plain message; no key says it is not switched on', async () => {
    const fresh = await t.login(await t.user({ roles: [['INVENTORY_MANAGER', 'bullion']], location_id: bko.id })); // its own hourly limit
    reset({ stop_reason: 'refusal', parsed_output: null, usage: {} });
    assert.equal((await read(fresh)).body.error.code, 'AI_REFUSED');
    reset({ stop_reason: 'end_turn', parsed_output: null, usage: {} });
    assert.equal((await read(fresh)).body.error.code, 'AI_FAILED');
    reset(Object.assign(new Error('boom'), { status: 500 }));
    const failed = await read(fresh);
    assert.equal(failed.status, 502);
    assert.equal(failed.body.error.code, 'AI_FAILED');
    setAiClient(null); // no fake, and the tests run with no key
    const off = await read(fresh);
    assert.equal(off.status, 503);
    assert.equal(off.body.error.code, 'AI_NOT_CONFIGURED');
  });

  test('the real reason is told when Claude cannot be used', async () => {
    const fresh = await t.login(await t.user({ roles: [['INVENTORY_MANAGER', 'bullion']], location_id: bko.id }));
    setAiClient({ beta: { messages: { parse: async (req) => (calls.push(req), answer instanceof Error ? Promise.reject(answer) : answer) } } });
    const apiError = (status, message) => Object.assign(new Error(message), { status, name: 'APIError', error: { error: { message } } });
    reset(apiError(400, 'output_config.format: unsupported schema'));
    let r = await read(fresh);
    assert.equal(r.body.error.code, 'AI_REQUEST');
    assert.match(r.body.error.message, /unsupported schema/);
    reset(apiError(404, 'model: claude-opus-5-5'));
    r = await read(fresh);
    assert.equal(r.body.error.code, 'AI_MODEL');
    reset(apiError(400, 'Your credit balance is too low to access the Anthropic API.'));
    assert.equal((await read(fresh)).body.error.code, 'AI_NO_CREDIT');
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
  test('buildDraft keeps 3 decimals', () => {
    const d = buildDraft({ pieces: [{ weight_g: 10.123456, karat: 22.5, uncertain: false }], stated_total_weight_g: null });
    assert.equal(d.pieces[0].weight, '10.123');
  });
});
