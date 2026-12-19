// Day/month/year text ⇄ the ISO form of <input type="date"> / "datetime-local" (used by DateInput).

const pad = (n) => String(n).padStart(2, '0');

/** ISO ("2026-12-19" or "2026-12-19T14:30") → "19/12/2026" or "19/12/2026 14:30". */
export function isoToText(iso, time) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(iso ?? '');
  if (!m) return '';
  const date = `${m[3]}/${m[2]}/${m[1]}`;
  return time ? `${date} ${m[4] ?? '00'}:${m[5] ?? '00'}` : date;
}

/** "19/12/2026" (or with " 14:30") → ISO, or null when incomplete or not a real date/time. */
export function textToIso(text, time) {
  const m = (time ? /^(\d{2})\/(\d{2})\/(\d{4}) (\d{2}):(\d{2})$/ : /^(\d{2})\/(\d{2})\/(\d{4})$/).exec(text ?? '');
  if (!m) return null;
  const [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const real = new Date(y, mo - 1, d);
  if (real.getFullYear() !== y || real.getMonth() !== mo - 1 || real.getDate() !== d) return null;
  if (time && (Number(m[4]) > 23 || Number(m[5]) > 59)) return null;
  return `${y}-${pad(mo)}-${pad(d)}${time ? `T${m[4]}:${m[5]}` : ''}`;
}
