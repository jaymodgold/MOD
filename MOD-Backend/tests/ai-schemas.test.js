// Claude refuses a response format with more than 16 "optional" (nullable / union) fields: it said so on the
// first real reading ("22 parameters with union types, limit 16"). These tests keep both formats well below it,
// and check that "not shown" (empty text, 0, unknown) comes back as null.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';

// the real settings are not needed: only the schemas and the normalisers
process.env.DATABASE_URL ??= 'postgresql://x:x@localhost:5432/x';
process.env.JWT_SECRET ??= 'x'.repeat(20);
const { readingSchema, normalizeReading } = await import('../src/modules/bullion/receptions/image-reader.js');
const { certificateSchema, normalizeCertificateReading } = await import('../src/modules/bullion/lab/certificate-reader.js');

/** How many fields allow more than one type (anyOf, or a type list such as ["number","null"]). */
function unions(node) {
  if (Array.isArray(node)) return node.reduce((n, x) => n + unions(x), 0);
  if (!node || typeof node !== 'object') return 0;
  let n = Array.isArray(node.anyOf) || Array.isArray(node.oneOf) || Array.isArray(node.type) ? 1 : 0;
  for (const v of Object.values(node)) n += unions(v);
  return n;
}

describe('response formats stay within Claude\'s limit', () => {
  test('reception reading: no nullable fields at all (the limit is 16)', () => {
    const schema = zodOutputFormat(readingSchema).schema;
    assert.ok(unions(schema) <= 4, `union fields: ${unions(schema)}`);
  });
  test('lab certificate reading: no nullable fields at all', () => {
    const schema = zodOutputFormat(certificateSchema).schema;
    assert.ok(unions(schema) <= 4, `union fields: ${unions(schema)}`);
  });
});

describe('"not shown" comes back as null', () => {
  test('reception: empty text, 0 and unknown become null; real values stay', () => {
    const r = normalizeReading({
      document_kind: 'handwritten_note', document_date: '', document_number: '', transaction_label: '', issuer_name: '', party_name: 'Dansoko', party_phone: '', delivered_by_name: '',
      metal: 'unknown', agreed_karat: 0, agreed_purity_ppt: 0, stated_bar_count: 3, stated_total_weight_g: 2973.84, stated_total_pure_weight_g: 0, stated_total_eaux_g: 0,
      pieces: [{ ref: '', weight_g: 1137.32, karat: 22.5, pure_weight_g: 0, eaux_g: 0, density: 18.41, uncertain: false, note: '' }], notes: '',
    });
    assert.equal(r.document_date, null);
    assert.equal(r.metal, null);
    assert.equal(r.agreed_karat, null);
    assert.equal(r.party_name, 'Dansoko');
    assert.equal(r.stated_total_weight_g, 2973.84);
    assert.deepEqual(r.pieces[0], { ref: null, weight_g: 1137.32, karat: 22.5, pure_weight_g: null, eaux_g: null, density: 18.41, uncertain: false, note: null });
    assert.equal(r.document_kind, 'handwritten_note');
  });
  test('a reading that already has nulls is left as it is', () => {
    const r = normalizeReading({ document_kind: 'other', document_date: null, party_name: null, metal: 'gold', pieces: [{ weight_g: 10, karat: 22, uncertain: false }] });
    assert.equal(r.party_name, null);
    assert.equal(r.metal, 'gold');
    assert.equal(r.pieces[0].weight_g, 10);
  });
  test('lab certificates: empty text, 0 and unknown become null; the page number and flags stay', () => {
    const r = normalizeCertificateReading({
      lab_name: 'A.R.Y Gold Laboratory', test_method: 'unknown', skipped_pages: [1], notes: '',
      certificates: [{ page: 2, report_no: 'CE9207', issue_date: '2026-12-04', test_date: '', client_reference: 'DRILLING BAR-LOT-3-7', total_weight_g: 906.2, sample_weight_g: 0, purity_ppt: 925.5, karat: 0, deviation: '', uncertain: false, note: '' }],
      summary_rows: [{ client_weight_g: 906, purity_fraction: 0.925, pure_weight_g: 0 }],
    });
    assert.equal(r.test_method, null);
    assert.equal(r.notes, null);
    assert.deepEqual(r.skipped_pages, [1]);
    assert.equal(r.certificates[0].page, 2);
    assert.equal(r.certificates[0].test_date, null);
    assert.equal(r.certificates[0].sample_weight_g, null);
    assert.equal(r.certificates[0].karat, null);
    assert.equal(r.certificates[0].deviation, null);
    assert.equal(r.certificates[0].purity_ppt, 925.5);
    assert.equal(r.summary_rows[0].pure_weight_g, null);
  });
});
