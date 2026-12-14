// Writes one audit_log row. Pass the transaction client so the log commits with the change.
export function writeAudit(db, { userId, action, tableName, recordId = null, changes = null }) {
  return db.audit_log.create({
    data: {
      user_id: userId ?? null,
      action,
      table_name: tableName,
      record_id: recordId,
      changes: changes ?? undefined,
    },
  });
}

// Returns { field: { from, to } } for fields whose value changes. Secrets are never logged.
export function diff(before, after, hidden = ['password_hash']) {
  const out = {};
  for (const [key, to] of Object.entries(after)) {
    if (to === undefined) continue;
    const from = before?.[key];
    if (String(from ?? '') !== String(to ?? '')) {
      out[key] = hidden.includes(key) ? { changed: true } : { from: from ?? null, to: to ?? null };
    }
  }
  return out;
}
