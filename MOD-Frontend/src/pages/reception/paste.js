// Weigh-slip paste (B14): lines copied from Excel or the scale printout → bar rows.
// One bar per line: weight, then carat if given. Cells split on tabs, semicolons or spaces;
// a comma decimal ("1000,5") is read as a dot. Lines that hold no number (headers) are skipped.

const NUM = /^\d+(\.\d{1,3})?$/;

/** A number written with a comma or dot decimal and maybe thousands spaces, as text (or null). */
function number(cell) {
  const s = cell.trim().replace(/\s/g, '').replace(/[gk]$/i, '');
  if (!s) return null;
  // "1.000,50" or "1,000.50": the last separator is the decimal one.
  const last = Math.max(s.lastIndexOf(','), s.lastIndexOf('.'));
  const whole = last < 0 ? s : s.slice(0, last).replace(/[.,]/g, '');
  const dec = last < 0 ? '' : s.slice(last + 1);
  const out = dec ? `${whole}.${dec}` : whole;
  return /^\d+(\.\d+)?$/.test(out) ? out : null;
}

const cells = (line) => (line.includes('\t') ? line.split('\t') : line.includes(';') ? line.split(';') : line.trim().split(/\s+/));

/**
 * Text → { rows: [{ line, weight, karat, error? }] }. `defaultKarat` fills a missing carat.
 * error: 'weight' (not a weight in grams, up to 3 decimals) or 'karat' (not 0–24).
 */
export function parseSlip(text, defaultKarat = '', fixed = false) {
  const rows = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    if (!raw.trim()) return;
    const parts = cells(raw).map(number);
    const nums = parts.filter((x) => x != null);
    if (!nums.length) return; // header or note
    const [weight, typed] = nums;
    // With one purity for the reception, a second number on the line is ignored.
    const karat = fixed && defaultKarat ? String(defaultKarat) : (typed ?? (defaultKarat ? String(defaultKarat) : ''));
    let error;
    if (!NUM.test(weight) || Number(weight) <= 0) error = 'weight';
    else if (!karat || !NUM.test(karat) || Number(karat) <= 0 || Number(karat) > 24) error = 'karat';
    rows.push({ line: i + 1, weight, karat, ...(error && { error }) });
  });
  return { rows };
}
