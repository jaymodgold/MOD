// Party balances as CSV (opens in Excel): one row per party/agent, money per currency and grams.

const cell = (v) => {
  const s = v == null ? '' : String(v);
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** Rows like the balances endpoint returns → CSV text. Currencies become their own columns. */
export function balancesCsv(rows, { metal = true } = {}) {
  const currencies = [...new Set(rows.flatMap((r) => Object.keys(r.money ?? {})))].sort();
  const head = ['Code', 'Name', ...currencies.map((c) => `Money ${c} (+ they owe)`), ...(metal ? ['Gold g (+ they owe)', 'Silver g (+ they owe)'] : [])];
  const lines = rows.map((r) => [r.party_code ?? r.agent_code, r.name, ...currencies.map((c) => r.money?.[c] ?? '0'), ...(metal ? [r.metal?.gold ?? '0', r.metal?.silver ?? '0'] : [])]);
  return [head, ...lines].map((l) => l.map(cell).join(',')).join('\r\n');
}

/** Starts a browser download of `text`. */
export function download(name, text) {
  const url = URL.createObjectURL(new Blob([`﻿${text}`], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}
