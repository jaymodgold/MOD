// Reports: JSON by default, or a CSV download with ?format=csv (A14).
const cell = (v) => {
  if (v == null) return '';
  const t = v instanceof Date ? v.toISOString() : String(v);
  return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
};

/** columns: [key, header] pairs, read from each row. */
export function toCsv(rows, columns) {
  const lines = [columns.map(([, h]) => cell(h)).join(',')];
  for (const r of rows) lines.push(columns.map(([k]) => cell(r[k])).join(','));
  return `${lines.join('\r\n')}\r\n`;
}

/** Sends a report: { data: report } as JSON, or its rows as `<name>.csv`. */
export function sendReport(req, res, report, columns, name) {
  if (req.query.format !== 'csv') return res.json({ data: report });
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${name}.csv"`);
  return res.send(`﻿${toCsv(report.rows, columns)}`); // BOM: Excel reads UTF-8
}
