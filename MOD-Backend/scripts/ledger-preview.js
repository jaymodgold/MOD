// Previews a Gold Settlement Ledger backup (B17) against a throwaway in-memory database: one
// office BKO (XOF) with cash, bank and mobile-money accounts. Nothing touches the dev database.
// Usage: node scripts/ledger-preview.js <backup.json> [--import]   (--import also runs the import)
import { readFileSync } from 'node:fs';
import { setup } from '../tests/helpers.js';

const [file, flag] = process.argv.slice(2);
if (!file) {
  console.error('Usage: node scripts/ledger-preview.js <backup.json> [--import]');
  process.exit(1);
}
const backup = JSON.parse(readFileSync(file, 'utf8'));
const t = await setup();
try {
  const bko = await t.office('BKO');
  const admin = await t.login(await t.user({ roles: [['ADMIN', 'all']] }));
  const acc = async (account_type) => (await admin.post('/api/bullion/accounts').send({ location_id: bko.id, account_type, name: `BKO ${account_type}`, opening_balance: '0' })).body.data.id;
  const body = { location_id: bko.id, accounts: { cash: await acc('cash'), bank: await acc('bank'), mobile_money: await acc('mobile_money') }, backup };
  const started = Date.now();
  const res = await admin.post(flag === '--import' ? '/api/ledger-import' : '/api/ledger-import/preview').send(body);
  if (res.status !== 200) throw new Error(`${res.status} ${JSON.stringify(res.body)}`);
  const r = res.body.data;
  console.log(`File made ${r.file.made_at ?? '?'} · ${((Date.now() - started) / 1000).toFixed(1)} s · imported: ${r.imported}`);
  console.table(r.counts);
  console.log('Created:', JSON.stringify(r.created));
  if (r.changed.length) console.log('Changed:', r.changed.join('; '));
  console.log(`Problems (${r.problems.length}):`);
  const byMsg = new Map();
  for (const p of r.problems) {
    const k = `${p.area} · ${p.message}`;
    byMsg.set(k, [...(byMsg.get(k) ?? []), p.ref]);
  }
  for (const [k, refs] of byMsg) console.log(`- ${k}  [${refs.length}] ${refs.slice(0, 8).join(', ')}${refs.length > 8 ? ', …' : ''}`);
} finally {
  await t.stop();
}
