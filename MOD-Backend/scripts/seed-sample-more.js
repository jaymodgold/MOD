// Tops the sample data (seed-sample.js) up to three records of every process. Signs in as the demo
// users, so give their shared password: SEED_PASSWORD=... npm run seed:sample-more
// Adds beside existing data; never deletes. Safe to run once; a step that fails is reported and skipped.
import request from 'supertest';
import { createApp } from '../src/app.js';
import { prisma } from '../src/config/prisma.js';

const app = createApp();
const password = process.env.SEED_PASSWORD;
if (!password) {
  console.error('Set SEED_PASSWORD to the demo users’ password (printed by seed:sample).');
  process.exit(1);
}

const TODAY = new Date();
const daysAgo = (n, h = 10) => new Date(Date.UTC(TODAY.getUTCFullYear(), TODAY.getUTCMonth(), TODAY.getUTCDate() - n, h)).toISOString();
const dayOnly = (n) => daysAgo(n).slice(0, 10);

async function call(agent, method, url, body, ok = [200, 201, 202]) {
  const res = await agent[method](`/api${url}`).send(body);
  if (!ok.includes(res.status)) throw new Error(`${method.toUpperCase()} ${url} → ${res.status} ${JSON.stringify(res.body?.error ?? res.body)}`);
  return res.body?.data ?? res.body;
}
async function login(username) {
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/login').send({ username, password });
  if (res.status !== 200) throw new Error(`login ${username} failed: ${res.status}`);
  return agent;
}

const results = [];
async function step(name, fn) {
  try {
    await fn();
    results.push([name, 'ok']);
    console.log(`✓ ${name}`);
  } catch (e) {
    results.push([name, `skipped: ${e.message.split('\n')[0].slice(0, 160)}`]);
    console.log(`✗ ${name}: ${e.message.split('\n')[0].slice(0, 200)}`);
  }
}

async function main() {
  const admin = await login('demo.admin');
  const accounts = await login('demo.accounts');
  const finance = await login('demo.finance');
  const inventory = await login('demo.inventory');
  const kayes = await login('demo.kayes');
  const sales = await login('demo.sales');
  const keep = new Set((await prisma.approval_request.findMany({ where: { status: 'pending' }, select: { id: true } })).map((r) => r.id));
  const approvePending = async () => {
    for (;;) {
      const open = await prisma.approval_request.findMany({ where: { status: 'pending', id: { notIn: [...keep] } }, select: { id: true } });
      if (!open.length) return;
      for (const r of open) await call(admin, 'post', `/approvals/${r.id}/decision`, { decision: 'approve', note: 'Sample data' });
    }
  };
  const BKO = (await prisma.location.findFirstOrThrow({ where: { code: 'BKO' } })).id;
  const KYS = (await prisma.location.findFirstOrThrow({ where: { code: 'KYS' } })).id;
  const party = async (name) => prisma.party.findFirstOrThrow({ where: { name } });
  const cat = Object.fromEntries((await prisma.jewellery_category.findMany()).map((c) => [c.code, c]));

  await step('Agent, lab and carrier (3 each)', async () => {
    await call(admin, 'post', '/agents', { name: 'Seydou Maïga (agent)', phone: '+223 75 33 22 11', commission_per_gram: '1', commission_currency: 'AED' });
    await call(admin, 'post', '/labs', { code: 'ASSAYCO', name: 'Assay Co Dubai' });
  });

  await step('Price fixings (2 more on the unfixed invoice)', async () => {
    const inv = await prisma.bullion_invoice.findFirstOrThrow({ where: { pricing_type: 'unfixed' } });
    const full = await call(accounts, 'get', `/bullion/invoices/${inv.id}`);
    for (const [g, rate, d] of [['100', '334', 1], ['80', '336', 0]]) {
      await call(finance, 'post', '/bullion/fixings', { location_id: BKO, metal: 'gold', fixing_type: 'buy', party_id: full.party.id, fixed_at: daysAgo(d, 11), weight_g: g, rate_per_g: rate, allocations: [{ invoice_id: inv.id, weight_g: g }] });
    }
    await approvePending();
  });

  await step('Deliveries (2 more)', async () => {
    const carrier = await prisma.delivery_party.findFirstOrThrow({ where: { kind: 'carrier' } });
    const recipient = await prisma.delivery_party.findFirstOrThrow({ where: { kind: 'recipient' } });
    const stock = await prisma.bullion_inventory.findMany({ where: { location_id: BKO, owner_party_id: null, status: 'in_stock' }, orderBy: { id: 'asc' }, take: 2 });
    for (const [i, s] of stock.entries()) {
      await call(inventory, 'post', '/bullion/deliveries', { location_id: BKO, metal: 'gold', delivered_at: daysAgo(1, 9 + i), delivered_by_id: carrier.id, delivered_to_id: recipient.id, remarks: `Vol EK ${800 + i}`, inventory_ids: [s.id] });
    }
    await approvePending();
  });

  await step('Stock transfers to Kayes (2 more, received)', async () => {
    const stock = await prisma.bullion_inventory.findMany({ where: { location_id: BKO, owner_party_id: null, status: 'in_stock' }, orderBy: { id: 'asc' }, take: 2 });
    if (stock.length < 2) throw new Error('not enough stock at Bamako');
    const carrier = await prisma.delivery_party.findFirstOrThrow({ where: { kind: 'carrier' } });
    for (const s of stock) await call(inventory, 'post', '/bullion/stock/transfers', { inventory_ids: [s.id], to_location_id: KYS, carrier_id: carrier.id, remarks: 'Pour le comptoir de Kayes' });
    await approvePending();
    for (const s of stock) {
      const tr = await prisma.bullion_inventory_movement.findFirst({ where: { inventory_id: s.id, movement_type: 'transfer' }, orderBy: { id: 'desc' } });
      if (tr) await call(kayes, 'post', `/bullion/stock/transfers/${tr.id}/receive`, { received_weight_g: String(tr.weight_g), remarks: 'Reçu' });
    }
  });

  await step('Melting jobs (2 more)', async () => {
    // Only bought (invoiced) stock can be melted, so each job gets its own small purchase first.
    const sup = await party('Kone Or SARL');
    for (let k = 0; k < 2; k += 1) {
      const before = (await prisma.bullion_inventory.aggregate({ _max: { id: true } }))._max.id ?? 0;
      const rec = await call(inventory, 'post', '/bullion/receptions', { location_id: BKO, metal: 'gold', entry_type: 'purchase', party_id: sup.id, received_at: daysAgo(2), agreed_karat: '22', items: [1, 2].map((n) => ({ item_type: 'bar', description: `Barre ${n}`, declared_gross_weight_g: '150.00', declared_net_weight_g: '150.00', declared_karat: '22' })) });
      await approvePending();
      const full = await call(inventory, 'get', `/bullion/receptions/${rec.id}`);
      await call(accounts, 'post', '/bullion/invoices', { location_id: BKO, invoice_type: 'purchase', metal: 'gold', pricing_type: 'fixed', invoice_date: daysAgo(1), party_id: sup.id, lines: full.items.map((it) => ({ line_type: 'gold', reception_item_id: it.id, value_source: 'declared', rate_per_g: '331' })) });
      await approvePending();
      const stock = await prisma.bullion_inventory.findMany({ where: { id: { gt: before }, location_id: BKO, owner_party_id: null, status: 'in_stock' }, orderBy: { id: 'asc' } });
      if (stock.length < 2) throw new Error('the new bars are not in stock');
      await call(inventory, 'post', '/bullion/processes', { process_type: 'melting', inventory_ids: stock.map((x) => x.id), remarks: `Refonte ${k + 2}` });
      await approvePending();
    }
  });

  await step('Purity report (1 more)', async () => {
    const cust = await party('Sahel Bullion Trading');
    const rec = await call(inventory, 'post', '/bullion/receptions', { location_id: BKO, metal: 'gold', entry_type: 'purchase', party_id: cust.id, received_at: daysAgo(1), items: [{ item_type: 'bar', description: 'Barre 1', declared_gross_weight_g: '210.40', declared_net_weight_g: '210.40', declared_karat: '22' }] });
    await approvePending();
    const full = await call(inventory, 'get', `/bullion/receptions/${rec.id}`);
    await call(inventory, 'post', '/bullion/lab/purity-reports', { location_id: BKO, metal: 'gold', party_id: cust.id, report_date: daysAgo(0), agreed_purity_pct: '91.6', items: [{ reception_item_id: full.items[0].id, buyer_weight_g: '210.00' }] });
    await approvePending();
  });

  await step('Jewellery purchases (2 more)', async () => {
    const sup = await party('Atelier Bijoux Dakar');
    await call(accounts, 'post', '/jewellery/purchases', { location_id: BKO, party_id: sup.id, metal: 'gold', settlement_type: 'money', purchase_date: daysAgo(3), items: ['2.95', '3.40'].map((w) => ({ category_id: cat.EAR.id, purity_name: '18K', purity_pct: '75', net_weight_g: w, rate_per_g: '330', making_charge_type: 'per_gram', making_charge_value: '9' })) });
    await call(accounts, 'post', '/jewellery/purchases', { location_id: BKO, party_id: sup.id, metal: 'gold', settlement_type: 'money', purchase_date: daysAgo(2), items: ['11.20', '9.85'].map((w) => ({ category_id: cat.NECK.id, purity_name: '21K', purity_pct: '87.5', net_weight_g: w, rate_per_g: '330', making_charge_type: 'per_gram', making_charge_value: '9' })) });
    await approvePending();
  });

  await step('Custom orders (2 more)', async () => {
    const c = await prisma.party.findMany({ where: { party_type: 'customer' }, orderBy: { id: 'asc' }, take: 3 });
    for (const [i, d] of ['Alliance en or, gravure intérieure', 'Pendentif prénom en or 18K'].entries()) {
      await call(sales, 'post', '/jewellery/orders', { party_id: c[i + 1].id, rate_type: 'locked', expected_date: dayOnly(-7 - i * 3), items: [{ category_id: cat.RING.id, metal: 'gold', purity_name: '18K', estimated_weight_g: String(5 + i), description: d }] });
    }
  });

  await step('Repair (1 more)', async () => {
    const c = await prisma.party.findMany({ where: { party_type: 'customer' }, orderBy: { id: 'asc' }, take: 3 });
    await call(sales, 'post', '/jewellery/repairs', { party_id: c[0].id, item_description: 'Collier à ressouder', metal: 'gold', purity_name: '21K', problem: 'Maillon cassé', weight_before_g: '14.8' });
  });

  await step('Old gold buys (2 more)', async () => {
    const c = await prisma.party.findMany({ where: { party_type: 'customer' }, orderBy: { id: 'asc' }, take: 3 });
    await call(sales, 'post', '/jewellery/old-gold', { transaction_type: 'buy', party_id: c[1].id, items: [{ metal: 'gold', purity_name: '22K', net_weight_g: '12.3', deduction_pct: '6' }] });
    await call(sales, 'post', '/jewellery/old-gold', { transaction_type: 'buy', party_id: c[2].id, items: [{ metal: 'gold', purity_name: '21K', net_weight_g: '5.4', deduction_pct: '7' }] });
    await approvePending();
  });

  await step('Stock counts (2 more)', async () => {
    for (const [codes, remarks] of [[['BANGLE', 'EAR'], 'Inventaire bracelets et boucles'], [['NECK'], 'Inventaire colliers']]) {
      const count = await call(inventory, 'post', '/jewellery/stock-counts', { location_id: BKO, category_ids: codes.map((k) => cat[k].id), remarks });
      for (const l of count.lines.filter((x) => x.jewellery_stock.tag_no).slice(0, 2)) await call(inventory, 'post', `/jewellery/stock-counts/${count.id}/scan`, { tag_no: l.jewellery_stock.tag_no });
    }
    await approvePending();
  });

  console.log('\nTop-up done:');
  console.table(results.map(([s, r]) => ({ step: s, result: r })));
  const n = (m) => prisma[m].count();
  console.table({
    fixings: await n('bullion_fixing'), deliveries: await n('bullion_delivery'), processes: await n('bullion_process'), purity_reports: await n('bullion_purity_report'),
    jewellery_purchases: await n('jewellery_purchase'), orders: await n('jewellery_order'), repairs: await n('jewellery_repair'), old_gold: await n('jewellery_old_gold'), stock_counts: await n('jewellery_stock_count'), agents: await n('agent'), labs: await n('lab'),
  });
}

main()
  .catch((e) => {
    console.error('\nTop-up stopped:', e.message);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
