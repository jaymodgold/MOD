// "Read a lab certificate" (B25, 2026-12-18). On a SENT lab lot the user uploads the lab's certificate (a PDF
// with one certificate per page, or pictures). Claude reads each certificate; this file then matches every
// certificate to a bar of the lot and checks the figures. The result is a DRAFT of the rows of "Import results"
// (lab ref, purity ‰, certificate page): nothing is saved here, the user checks the rows and saves them
// through the normal results import. Built from the ARY Gold Laboratory samples (one page per bar, a client
// reference such as "DRILLING BAR-LOT-3-7", the lab's total weight about 0.2 g above ours, some results flagged
// "non-homogeneous") plus a summary page ("Purity Analysis Report") that is only used to cross-check.
import { z } from 'zod';
import { contentOf, readStructured } from '../../../utils/ai.js';

// ---- what Claude must return ----------------------------------------------------------------------

// Claude accepts at most 16 "optional" (nullable) fields in a format, so nothing is nullable here: "not shown" is an
// empty text or a 0, and test_method has "unknown". normalizeCertificateReading turns them back into null.
const certificate = z.object({
  page: z.number(), // the position of the page in the file, the first page being 1
  report_no: z.string(),
  issue_date: z.string(),
  test_date: z.string(),
  client_reference: z.string(),
  total_weight_g: z.number(),
  sample_weight_g: z.number(),
  purity_ppt: z.number(),
  karat: z.number(),
  deviation: z.string(),
  uncertain: z.boolean(),
  note: z.string(),
});
export const certificateSchema = z.object({
  lab_name: z.string(),
  test_method: z.enum(['fire_assay', 'xrf', 'density', 'unknown']),
  certificates: z.array(certificate),
  summary_rows: z.array(z.object({ client_weight_g: z.number(), purity_fraction: z.number(), pure_weight_g: z.number() })),
  skipped_pages: z.array(z.number()),
  notes: z.string(),
});

const none = (v) => (v === '' || v === 0 || v === 'unknown' || v === undefined ? null : v);
const noneIn = (o, keep = []) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, keep.includes(k) ? v : none(v)]));
/** The reading with "not shown" as null ('' and 0 and 'unknown' become null; page numbers and flags stay). */
export function normalizeCertificateReading(r) {
  return {
    ...noneIn(r, ['certificates', 'summary_rows', 'skipped_pages']),
    certificates: (r.certificates ?? []).map((c) => ({ ...noneIn(c, ['page', 'uncertain']), uncertain: Boolean(c.uncertain) })),
    summary_rows: (r.summary_rows ?? []).map((x) => noneIn(x)),
    skipped_pages: r.skipped_pages ?? [],
  };
}

const SYSTEM = `You read gold assay laboratory certificates for a bullion trading company and return a structured reading. The papers are usually PDF pages or phone photos, in English (sometimes with Arabic headings).

Rules:
- Read only what is printed. Never invent a value. When something is not shown or you cannot read it, use an empty string for text, 0 for a number, and "unknown" for the test method.
- One entry in "certificates" per certificate (normally one per page, one bar each). "page" is the position of that page in the file, the first page being 1. A page that is not a certificate (a cover page, a summary table such as a "Purity Analysis Report", a terms page) is NOT a certificate: list its page number in skipped_pages. If a page is a summary table of bars with client weight, purity and pure weight, copy its rows into summary_rows (purity_fraction as printed, for example 0.925) and still list the page in skipped_pages.
- report_no is the lab's report number as printed (for example "CE9207"), without the long reference code above it.
- issue_date is the "Date of Issue" and test_date the "Date of Test", both as YYYY-MM-DD (day first on these papers: 04-Dec-2026 is 2026-12-04). If only one date is printed, use it for both.
- client_reference is the "Client Reference" exactly as printed (for example "DRILLING BAR-LOT-3-7").
- total_weight_g is the "Total Weight" (the weight of the whole bar as the lab weighed it). sample_weight_g is the "Sample Weight" (the small piece drilled out for testing). Do not mix them up.
- purity_ppt is the gold purity in parts per thousand (‰) exactly as printed (925.5). If the paper prints a percentage or a fraction instead, convert it (92.55% is 925.5, 0.9255 is 925.5). If only a karat value is printed, leave purity_ppt 0. karat is the karat value printed (22.213), or 0.
- deviation is the text under "Deviations" or any warning printed on the certificate, such as "THIS ITEM IS NON HOMOGENEOUS". Use an empty string when it says NONE or is absent.
- test_method is "fire_assay" for fire assay or cupellation (ISO 11426), "xrf" for X-ray fluorescence, "density" for density, or "unknown" if not stated.
- lab_name is the laboratory's name from the letterhead.
- When you are not sure of a digit, still give your best reading but set uncertain to true and say why in note.
- Several files belong to the same lot: number the pages across the files in the order given.`;

export async function readCertificateFiles(files) {
  const content = [...contentOf(files), { type: 'text', text: 'Read the certificates in these files.' }];
  const { parsed, usage, model } = await readStructured({ system: SYSTEM, content, schema: certificateSchema });
  return { reading: normalizeCertificateReading(parsed), usage, model };
}

// ---- matching a certificate to a bar of the lot ---------------------------------------------------

const norm = (s) => String(s ?? '').toLowerCase().replace(/[\s#/–-]+/g, '');
const num = (v) => (v == null ? null : Number(v));
const lastInt = (s) => {
  const m = String(s ?? '').match(/(\d+)\s*$/);
  return m ? Number(m[1]) : null;
};
/** How far the lab's weight may differ from ours: the lab weighs about 0.2 g above (observed), so 0.35 g or 0.05%. */
export const weightTolerance = (w) => Math.max(0.35, Number(w) * 0.0005);

/** The weight we hold for a lot bar. */
export function weightOf(item) {
  return num(item.piece?.office_gross_weight_g) ?? num(item.piece?.declared_gross_weight_g) ?? num(item.stock?.gross_weight_g);
}
/** A short name for a bar in messages. */
export const labelOf = (item) => (item.reception ? `${item.reception.reception_no} · bar ${item.piece?.line_no}` : item.stock?.stock_code ?? `line ${item.line_no}`);

/**
 * certs → { index → { item, how } } with how = 'reference' | 'weight' | 'order'. A bar is used once. A
 * reference counts when it names the stock code, the reception and bar, or ends with a number that is the
 * lot line or the reception bar; a weight when exactly one waiting bar is within the tolerance; the order
 * only when what is left is the same number of certificates and bars.
 */
export function matchCertificates(certs, waiting) {
  const taken = new Set();
  const out = new Map();
  const free = () => waiting.filter((it) => !taken.has(it.id));
  const take = (i, item, how) => (taken.add(item.id), out.set(i, { item, how }));

  certs.forEach((c, i) => {
    if (!c.client_reference) return;
    const ref = norm(c.client_reference);
    const exact = free().filter(
      (it) => (it.stock && ref.includes(norm(it.stock.stock_code))) || (it.reception && it.piece && ref.includes(norm(`${it.reception.reception_no}/${it.piece.line_no}`)))
    );
    const n = lastInt(c.client_reference);
    const byNo = n == null ? [] : free().filter((it) => it.line_no === n || it.piece?.line_no === n);
    const pool = exact.length ? exact : byNo;
    if (pool.length === 1) take(i, pool[0], 'reference');
  });
  certs.forEach((c, i) => {
    if (out.has(i) || c.total_weight_g == null) return;
    const near = free().filter((it) => weightOf(it) != null && Math.abs(weightOf(it) - c.total_weight_g) <= weightTolerance(c.total_weight_g));
    // two bars that close in weight cannot be told apart by weight alone
    if (near.length === 1) take(i, near[0], 'weight');
  });
  const left = certs.map((_, i) => i).filter((i) => !out.has(i));
  const bars = free().sort((a, b) => a.line_no - b.line_no);
  if (left.length && left.length === bars.length) left.forEach((i, k) => take(i, bars[k], 'order'));
  return out;
}

// ---- the draft ------------------------------------------------------------------------------------

const w = (code, message, extra = {}) => ({ code, message, ...extra });
const r2 = (n) => (n == null ? null : String(Number(n.toFixed(2))));
const isoDate = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(d ?? '') && !Number.isNaN(Date.parse(d)) ? d : null);
const cut3 = (x) => Math.floor(x * 1000 + 1e-9) / 1000; // 925.5 ‰ → 0.9255 → 0.925 (cut, never rounded)

export function buildCertificateDraft(reading, lot) {
  const waiting = lot.items.filter((i) => !i.report);
  const certs = reading.certificates;
  const matches = matchCertificates(certs, waiting);
  const warnings = [];
  const seen = new Map();
  const rows = certs.map((c, i) => {
    const ws = [];
    let ppt = c.purity_ppt;
    if (ppt == null && c.karat != null) {
      ppt = Number(((c.karat * 1000) / 24).toFixed(1));
      ws.push(w('FROM_KARAT', 'No purity in ‰ was printed: it was worked out from the karat. Check it.'));
    }
    if (ppt == null) ws.push(w('NO_PURITY', 'No purity could be read on this certificate.'));
    else if (ppt <= 0 || ppt > 1000) ws.push(w('PURITY_RANGE', `A purity of ${ppt} ‰ is not possible.`));
    if (ppt != null && c.karat != null && Math.abs(c.karat - (ppt * 24) / 1000) > 0.01) {
      ws.push(w('KARAT_MISMATCH', `${ppt} ‰ should be ${((ppt * 24) / 1000).toFixed(3)} karat, but the certificate shows ${c.karat}.`));
    }
    if (c.deviation && !/^\s*none\s*$/i.test(c.deviation)) ws.push(w('DEVIATION', `The lab notes: ${c.deviation}. The result may not represent the whole bar.`));
    if (c.uncertain) ws.push(w('UNSURE', c.note ?? 'Part of this certificate was hard to read.'));
    if (c.report_no) {
      if (seen.has(c.report_no)) ws.push(w('DUPLICATE_REPORT', `Report ${c.report_no} appears on pages ${seen.get(c.report_no)} and ${c.page}.`));
      else seen.set(c.report_no, c.page);
    }
    const m = matches.get(i);
    if (!m) ws.push(w('NO_MATCH', 'No bar of this lot could be matched to this certificate. Pick one.'));
    else {
      const have = weightOf(m.item);
      if (c.total_weight_g != null && have != null && Math.abs(have - c.total_weight_g) > weightTolerance(c.total_weight_g)) {
        ws.push(w('WEIGHT_MISMATCH', `The lab weighed ${c.total_weight_g} g, our bar is ${have} g.`));
      }
      if (m.how === 'order') ws.push(w('BY_ORDER', 'Matched only by the order of the pages. Check the bar.'));
    }
    return {
      page: c.page,
      report_no: c.report_no,
      client_reference: c.client_reference,
      total_weight_g: r2(c.total_weight_g),
      sample_weight_g: r2(c.sample_weight_g),
      purity_ppt: ppt == null ? null : r2(ppt),
      karat: c.karat == null ? null : String(c.karat),
      deviation: c.deviation && !/^\s*none\s*$/i.test(c.deviation) ? c.deviation : null,
      item_id: m?.item.id ?? null,
      match: m?.how ?? null,
      uncertain: c.uncertain,
      note: c.note,
      warnings: ws,
    };
  });

  if (!certs.length) warnings.push(w('NO_CERTIFICATES', 'No certificate was found in the file.'));
  if (certs.length && certs.length !== waiting.length) warnings.push(w('COUNT_MISMATCH', `The file has ${certs.length} certificates but the lot is waiting for ${waiting.length} results.`));
  const used = new Set([...matches.values()].map((m) => m.item.id));
  const unmatched = waiting.filter((it) => !used.has(it.id)).map((it) => ({ id: it.id, label: labelOf(it) }));

  // the summary page (our own Purity Analysis Report) is a second source: purity cut to 3 decimals, pure weight
  const summary = { present: reading.summary_rows.length > 0, rows: reading.summary_rows.length };
  for (const s of reading.summary_rows) {
    if (s.client_weight_g == null) continue;
    const cert = certs.find((c) => c.total_weight_g != null && Math.abs(c.total_weight_g - s.client_weight_g) <= weightTolerance(s.client_weight_g));
    if (!cert || cert.purity_ppt == null) {
      warnings.push(w('SUMMARY_NO_CERT', `The summary lists ${s.client_weight_g} g but no certificate has that weight.`));
      continue;
    }
    if (s.purity_fraction != null && Math.abs(cut3(cert.purity_ppt / 1000) - s.purity_fraction) > 0.0006) {
      warnings.push(w('SUMMARY_MISMATCH', `The summary shows ${s.purity_fraction} for the ${s.client_weight_g} g bar, but its certificate gives ${cert.purity_ppt} ‰.`));
    }
    if (s.purity_fraction != null && s.pure_weight_g != null && Math.abs(s.client_weight_g * s.purity_fraction - s.pure_weight_g) > 0.02) {
      warnings.push(w('SUMMARY_PURE', `In the summary, ${s.client_weight_g} g × ${s.purity_fraction} is not ${s.pure_weight_g} g.`));
    }
  }

  const dates = certs.map((c) => isoDate(c.test_date) ?? isoDate(c.issue_date)).filter(Boolean);
  return {
    lab_name: reading.lab_name,
    test_method: reading.test_method,
    tested_at: dates[0] ?? null,
    certificate_count: certs.length,
    waiting_count: waiting.length,
    rows,
    unmatched_items: unmatched,
    skipped_pages: reading.skipped_pages,
    summary,
    notes: reading.notes,
    warnings,
  };
}
