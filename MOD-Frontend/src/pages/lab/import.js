// Lab results import (B14): rows copied from the lab's certificate or Excel → results matched to
// the bars of a sent lot.
//
// With bar refs (default), each line is: bar, lab ref, purity ‰, certificate page (optional).
// The bar is the lot line number, the reception number and bar ("BKO-RC-2026-00001/2", "-2",
// " 2", "#2"), or a stock code. In lot order, each line is: lab ref, purity ‰, page; lines fill
// the bars still without a result, top to bottom.

const PPT = /^\d+(\.\d{1,2})?$/;
const PAGE = /^\d+$/;

// Tabs (Excel) or semicolons keep refs with spaces whole; otherwise cells split on spaces.
const cells = (line) => (line.includes('\t') ? line.split('\t') : line.includes(';') ? line.split(';') : line.trim().split(/\s+/));
const dec = (s) => (s ?? '').trim().replace(/\s/g, '').replace(',', '.');
const norm = (s) => String(s ?? '').toLowerCase().replace(/[\s#/–-]+/g, '');

/** The refs a lot item answers to. */
export function refsOf(item) {
  const out = [String(item.line_no)];
  if (item.reception && item.piece) for (const sep of ['/', '-', ' ', '#', '']) out.push(`${item.reception.reception_no}${sep}${item.piece.line_no}`);
  if (item.stock) out.push(item.stock.stock_code);
  return new Set(out.map(norm));
}

/**
 * text → rows [{ line, ref?, lab_ref, purity_ppt, certificate_page, item?, error? }].
 * error: 'unmatched' | 'duplicate' | 'hasResult' | 'ppt' | 'page' | 'tooMany'.
 */
export function parseResults(text, items, { byOrder = false } = {}) {
  const rows = [];
  const lines = text.split(/\r?\n/).map((l, i) => [i + 1, l]).filter(([, l]) => l.trim());
  const waiting = items.filter((i) => !i.report);
  const used = new Set();
  let next = 0;
  for (const [line, raw] of lines) {
    const c = cells(raw).map((x) => x.trim());
    const [ref, labRef, ppt, page] = byOrder ? [null, ...c] : c;
    const purity = dec(ppt);
    // A header line (no purity number at all) is skipped.
    if (!/\d/.test(purity)) continue;
    const row = { line, ref, lab_ref: labRef || null, purity_ppt: purity, certificate_page: page ? dec(page) : null };
    let item;
    if (byOrder) {
      item = waiting[next];
      next += 1;
      if (!item) row.error = 'tooMany';
    } else {
      item = items.find((i) => refsOf(i).has(norm(ref)));
      if (!item) row.error = 'unmatched';
      else if (item.report) row.error = 'hasResult';
      else if (used.has(item.id)) row.error = 'duplicate';
    }
    if (!row.error && (!PPT.test(purity) || Number(purity) > 1000)) row.error = 'ppt';
    if (!row.error && row.certificate_page && !PAGE.test(row.certificate_page)) row.error = 'page';
    if (item && !row.error) {
      used.add(item.id);
      row.item = item;
    }
    rows.push(row);
  }
  return rows;
}

/** Good rows → API results. */
export const toResults = (rows) =>
  rows.filter((r) => r.item && !r.error).map((r) => ({ item_id: r.item.id, lab_ref: r.lab_ref, purity_ppt: r.purity_ppt, certificate_page: r.certificate_page ? Number(r.certificate_page) : null }));
