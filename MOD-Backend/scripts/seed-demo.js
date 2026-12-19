// Demo data for the whole ERP (decided 2026-12-12): about a month of activity in offices BKO and
// KYS (FCFA), through the same API and services as the screens, so stock, ledger, approvals and
// numbers stay consistent. Adds beside existing data; never deletes. Run once per database:
//   npm run seed:demo        (MOD-Backend; uses DATABASE_URL from ../.env)
// Demo logins (one per role) share one generated password, printed once at the end.
import { randomBytes } from 'node:crypto';
import request from 'supertest';
import bcrypt from 'bcrypt';
import { createApp } from '../src/app.js';
import { prisma } from '../src/config/prisma.js';

const app = createApp();

// ---- helpers --------------------------------------------------------------------------------

let seed = 20261212;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const pick = (a) => a[Math.floor(rnd() * a.length)];
const between = (a, b, dp = 1) => Number((a + rnd() * (b - a)).toFixed(dp));
const TODAY = new Date('2026-12-12T10:00:00Z');
const daysAgo = (n, h = 10) => new Date(Date.UTC(TODAY.getUTCFullYear(), TODAY.getUTCMonth(), TODAY.getUTCDate() - n, h)).toISOString();
const dayOnly = (n) => daysAgo(n).slice(0, 10);
const step = (title) => console.log(`\n• ${title}`);

async function call(agent, method, url, body, ok = [200, 201, 202]) {
  const res = await agent[method](`/api${url}`).send(body);
  if (!ok.includes(res.status)) throw new Error(`${method.toUpperCase()} ${url} → ${res.status} ${JSON.stringify(res.body?.error ?? res.body)}\nbody: ${JSON.stringify(body)?.slice(0, 600)}`);
  return res.body?.data ?? res.body;
}

async function login(username, password) {
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/login').send({ username, password });
  if (res.status !== 200) throw new Error(`login ${username} failed: ${res.status} ${JSON.stringify(res.body)}`);
  return agent;
}

let admin;
/** Approves every request waiting (Admin may approve anything), except those kept for the demo. */
async function approvePending(keep = new Set()) {
  for (;;) {
    const open = await prisma.approval_request.findMany({ where: { status: 'pending', id: { notIn: [...keep] } }, select: { id: true } });
    if (!open.length) return;
    for (const r of open) await call(admin, 'post', `/approvals/${r.id}/decision`, { decision: 'approve', note: 'Demo data' });
  }
}

// ---- run ------------------------------------------------------------------------------------

async function main() {
  if (await prisma.user.findUnique({ where: { username: 'demo.admin' } })) {
    console.log('Demo data is already loaded in this database (user demo.admin exists). Nothing done.');
    return;
  }
  const password = `Demo-${randomBytes(4).toString('hex')}!`;
  const hash = await bcrypt.hash(password, 10);
  const role = async (code) => (await prisma.role.findUniqueOrThrow({ where: { code } })).id;

  step('Currencies, offices and exchange rate');
  if (!(await prisma.currency.count({ where: { is_base: true } }))) await prisma.currency.create({ data: { code: 'AED', name: 'UAE dirham', is_base: true } });
  if (!(await prisma.currency.findFirst({ where: { code: 'XOF' } }))) await prisma.currency.create({ data: { code: 'XOF', name: 'West African CFA franc' } });
  const offices = {};
  for (const [code, name, address] of [['BKO', 'Bamako', 'Avenue de la Nation, Bamako'], ['KYS', 'Kayes', 'Rue du Marché, Kayes']]) {
    offices[code] = (await prisma.location.findFirst({ where: { code } })) ?? (await prisma.location.create({ data: { code, name, address, city: name, country: 'Mali', currency_code: 'XOF' } }));
  }
  const BKO = offices.BKO.id;
  const KYS = offices.KYS.id;

  step('Demo users (one per role)');
  const users = [
    ['demo.admin', 'Demo', 'Admin', null, [['ADMIN', 'all']]],
    ['demo.accounts', 'Awa', 'Accounts', null, [['ACCOUNTS', 'all']]],
    ['demo.finance', 'Fanta', 'Finance', null, [['FINANCE_MANAGER', 'all']]],
    ['demo.inventory', 'Issa', 'Inventory', BKO, [['INVENTORY_MANAGER', 'all']]],
    ['demo.assistant', 'Aly', 'Assistant', BKO, [['INVENTORY_ASSISTANT', 'all']]],
    ['demo.kayes', 'Kadi', 'Kayes', KYS, [['INVENTORY_MANAGER', 'all']]],
    ['demo.sales', 'Sira', 'Sales', BKO, [['SALES', 'jewellery']]],
    ['demo.salesmanager', 'Sekou', 'SalesManager', BKO, [['SALES_MANAGER', 'jewellery']]],
  ];
  for (const [username, first_name, last_name, location_id, roles] of users) {
    const u = await prisma.user.create({ data: { username, first_name, last_name, password_hash: hash, location_id, must_change_password: false } });
    for (const [code, module] of roles) await prisma.user_role.create({ data: { user_id: u.id, role_id: await role(code), module } });
  }
  admin = await login('demo.admin', password);
  const accounts = await login('demo.accounts', password);
  const finance = await login('demo.finance', password);
  const inventory = await login('demo.inventory', password);
  const kayes = await login('demo.kayes', password);
  const sales = await login('demo.sales', password);

  await call(admin, 'post', '/exchange-rates', { currency_code: 'XOF', rate_to_base: '0.0061', effective_at: daysAgo(31) }).catch(() => {});

  step('Suppliers, customers, agents, labs, delivery parties');
  const agentA = await call(admin, 'post', '/agents', { name: 'Moussa Traoré (agent)', phone: '+223 70 11 22 33', commission_per_gram: '150', commission_currency: 'XOF' });
  await call(admin, 'post', '/agents', { name: 'Ibrahim Diallo (agent)', phone: '+223 76 44 55 66', commission_per_gram: '100', commission_currency: 'XOF' });
  const mk = (party_type, entity_type, name, city, phone, extra = {}) => call(admin, 'post', '/parties', { party_type, entity_type, name, city, phone, country: 'Mali', ...extra });
  const suppliers = [];
  for (const [n, c] of [['Comptoir Kéniéba', 'Kéniéba'], ['Orpailleurs de Sadiola', 'Sadiola'], ['Kone Or SARL', 'Bamako'], ['Diallo & Fils', 'Kayes'], ['Coulibaly Mining', 'Kangaba'], ['Sissoko Gold', 'Narena']]) {
    suppliers.push(await mk('supplier', 'company', n, c, `+223 7${Math.floor(rnd() * 9)} ${Math.floor(10 + rnd() * 89)} ${Math.floor(10 + rnd() * 89)} ${Math.floor(10 + rnd() * 89)}`, n === 'Kone Or SARL' ? { agent_id: agentA.id } : {}));
  }
  const both = [];
  for (const [n, c] of [['Dubai Gold Refinery LLC', 'Dubai'], ['Sahel Bullion Trading', 'Bamako']]) both.push(await mk('both', 'company', n, c, '+971 4 555 0101'));
  const customers = [];
  for (const n of ['Aminata Keita', 'Oumou Sangaré', 'Fatoumata Diarra', 'Mariam Touré', 'Hawa Cissé']) customers.push(await mk('customer', 'individual', n, 'Bamako', `+223 66 ${Math.floor(10 + rnd() * 89)} ${Math.floor(10 + rnd() * 89)} ${Math.floor(10 + rnd() * 89)}`));
  const jewelSupplier = await mk('supplier', 'company', 'Atelier Bijoux Dakar', 'Dakar', '+221 33 800 1122');
  const labs = [];
  for (const [code, name] of [['MOTIWALA', 'Motiwala Lab Dubai'], ['BAFLAH', 'Baflah Assay Dubai']]) labs.push(await call(admin, 'post', '/labs', { code, name }));
  const carrier = await call(admin, 'post', '/delivery-parties', { name: 'Moussa (convoyeur)', kind: 'carrier', phone: '+223 70 00 00 01' });
  const carrier2 = await call(admin, 'post', '/delivery-parties', { name: 'Brink’s Bamako', kind: 'carrier' });
  const recipient = await call(admin, 'post', '/delivery-parties', { name: 'Dubai Gold Refinery', kind: 'recipient' });

  step('Bullion metal rates (AM/PM, 31 days) and swap rate');
  for (let d = 31; d >= 0; d -= 1) {
    const base = 52000 + Math.round((31 - d) * 35 + between(-400, 400, 0));
    const rates = [];
    for (const [session, h] of [['am', 8], ['pm', 15]]) {
      const g = base + (session === 'pm' ? Math.round(between(-150, 150, 0)) : 0);
      rates.push({ metal: 'gold', currency_code: 'XOF', rate_unit: 'gram', rate_session: session, buy_rate: String(g), sell_rate: String(g + 500), effective_at: daysAgo(d, h) });
      rates.push({ metal: 'silver', currency_code: 'XOF', rate_unit: 'gram', rate_session: session, buy_rate: String(640 + Math.round(between(-10, 10, 0))), sell_rate: String(660 + Math.round(between(-10, 10, 0))), effective_at: daysAgo(d, h) });
    }
    await call(admin, 'post', '/bullion/metal-rates/batch', { rates });
  }
  await call(admin, 'post', '/bullion/swap/rates', { metal: 'gold', long_pct: '12', short_pct: '6', effective_at: daysAgo(31) });

  step('Bullion cash, bank and mobile-money accounts');
  const acc = {};
  for (const [k, location_id, account_type, name, extra] of [
    ['bkoCash', BKO, 'cash', 'Caisse Bamako', {}],
    ['bkoBank', BKO, 'bank', 'BDM Bamako', { bank_name: 'Banque de Développement du Mali', account_no: 'ML 0012 3456' }],
    ['bkoMobile', BKO, 'mobile_money', 'Orange Money Bamako', { bank_name: 'Orange Money' }],
    ['kysCash', KYS, 'cash', 'Caisse Kayes', {}],
  ]) acc[k] = await call(accounts, 'post', '/bullion/accounts', { location_id, account_type, name, opening_balance: k === 'bkoCash' ? '250000000' : k === 'bkoBank' ? '400000000' : '20000000', ...extra });
  await approvePending();

  step('Bullion receptions (bars from suppliers)');
  const receptions = [];
  for (let i = 0; i < 16; i += 1) {
    const office = i < 12 ? BKO : KYS;
    const who = office === BKO ? inventory : kayes;
    const party = pick(suppliers);
    const karat = pick([20, 21, 21.5, 22, 22.5, 23]);
    const n = 2 + Math.floor(rnd() * 4);
    const r = await call(who, 'post', '/bullion/receptions', {
      location_id: office, metal: 'gold', entry_type: 'purchase', party_id: party.id, received_at: daysAgo(30 - i * 1.6), agreed_karat: String(karat),
      delivered_by_name: pick(['Seydou', 'Bakary', 'Mamadou', 'Adama']), remarks: i % 5 === 0 ? 'Sacs scellés' : null,
      items: Array.from({ length: n }, (_, k) => {
        const w = between(180, 1450, 2);
        return { item_type: 'bar', description: `Barre ${k + 1}`, declared_gross_weight_g: String(w), declared_net_weight_g: String(w), declared_karat: String(karat) };
      }),
    });
    receptions.push({ ...r, party });
  }
  await approvePending();
  const bkoRecs = receptions.filter((r) => r.location.id === BKO || r.location_id === BKO);

  step('Lab lots, results and a retest');
  const lots = [];
  const recFull = async (r) => call(inventory, 'get', `/bullion/receptions/${r.id}`);
  const chunks = [bkoRecs.slice(0, 4), bkoRecs.slice(4, 8), bkoRecs.slice(8, 11)];
  for (const [li, group] of chunks.entries()) {
    const items = [];
    for (const r of group) for (const it of (await recFull(r)).items) items.push({ reception_item_id: it.id });
    const lot = await call(inventory, 'post', '/bullion/lab/lots', { lot_type: 'lot', lab_id: labs[0].id, location_id: BKO, metal: 'gold', items });
    await call(inventory, 'post', `/bullion/lab/lots/${lot.id}/send`);
    const full = await call(inventory, 'get', `/bullion/lab/lots/${lot.id}`);
    const resultItems = li === 2 ? full.items.slice(0, Math.ceil(full.items.length / 2)) : full.items; // last lot still partly at the lab
    let code = 2300 + li * 100;
    await call(inventory, 'post', `/bullion/lab/lots/${lot.id}/results`, {
      test_method: 'fire_assay', tested_at: daysAgo(18 - li * 6), external_lab_name: 'Motiwala Lab Dubai',
      results: resultItems.map((it) => {
        const declared = Number(it.piece?.declared_karat ?? it.declared_karat ?? 22);
        const k = Math.min(23.9, Math.max(18, declared + between(-0.6, 0.4, 2)));
        return { item_id: it.id, lab_ref: `KKKK${code++}`, purity_ppt: String((Math.trunc((k / 24) * 100000) / 100).toFixed(2)), karat: k.toFixed(2) };
      }),
    });
    lots.push(full);
  }
  // a retest at the other lab for the first bar of lot 1
  const firstItem = lots[0].items[0];
  const rt = await call(inventory, 'post', '/bullion/lab/lots', { lot_type: 'retest', lab_id: labs[1].id, location_id: BKO, metal: 'gold', items: [{ reception_item_id: firstItem.reception_item_id ?? firstItem.piece?.id }] });
  await call(inventory, 'post', `/bullion/lab/lots/${rt.id}/send`);
  await approvePending();

  step('Purchase invoices (fixed with lab engagement, one unfixed), report sent, settlement');
  const invoices = [];
  for (const [i, r] of bkoRecs.slice(0, 9).entries()) {
    const full = await recFull(r);
    const unfixed = i === 8;
    const inv = await call(accounts, 'post', '/bullion/invoices', {
      location_id: BKO, invoice_type: 'purchase', metal: 'gold', pricing_type: unfixed ? 'unfixed' : 'fixed', invoice_date: daysAgo(29 - i * 2), party_id: r.party.id,
      ...(unfixed ? { margin_pct: '10' } : { lab_engagement: true }),
      lines: full.items.map((it) => ({ line_type: 'gold', reception_item_id: it.id, value_source: 'declared', ...(unfixed ? {} : { rate_per_g: String(52000 + i * 120) }) })),
    });
    invoices.push(inv);
  }
  await approvePending();
  for (const inv of invoices.slice(0, 6)) await call(accounts, 'post', `/bullion/invoices/${inv.id}/report-sent`);
  for (const inv of invoices.slice(0, 5)) {
    const st = await call(accounts, 'get', `/bullion/invoices/${inv.id}/settlement`);
    if (st.applies && st.ready && !st.settled) await call(accounts, 'post', `/bullion/invoices/${inv.id}/settle`);
  }
  await approvePending();

  step('Payments (provisional, relicat; one left waiting for Finance)');
  const keep = new Set();
  for (const [i, inv] of invoices.slice(0, 8).entries()) {
    const fresh = await call(accounts, 'get', `/bullion/invoices/${inv.id}`);
    const total = Number(fresh.total_amount ?? fresh.payment_limit_amount ?? 0);
    if (!total) continue;
    const share = i < 5 ? 1 : 0.8;
    const amount = String(Math.floor(total * share));
    await call(finance, 'post', '/bullion/payments', {
      location_id: BKO, direction: 'out', method: i % 3 === 0 ? 'bank_transfer' : 'cash', party_id: fresh.party.id, account_id: i % 3 === 0 ? acc.bkoBank.id : acc.bkoCash.id,
      amount, paid_at: daysAgo(27 - i * 2, 14), reference_no: i % 3 === 0 ? `VIR-${1000 + i}` : null, auto_allocate: false, allocations: [{ invoice_id: inv.id, amount }],
    });
  }
  // one waiting payment by Accounts for the Approvals screen
  const waitInv = await call(accounts, 'get', `/bullion/invoices/${invoices[7].id}`);
  await call(accounts, 'post', '/bullion/payments', { location_id: BKO, direction: 'out', method: 'cash', party_id: waitInv.party.id, account_id: acc.bkoCash.id, amount: '1500000', paid_at: daysAgo(1, 11), auto_allocate: false, allocations: [{ invoice_id: waitInv.id, amount: '1500000' }] });
  for (const r of await prisma.approval_request.findMany({ where: { status: 'pending' } })) keep.add(r.id);

  step('Price fixing on the unfixed invoice');
  const unfixedInv = await call(accounts, 'get', `/bullion/invoices/${invoices[8].id}`);
  const fine = Number(unfixedInv.total_fine_weight_g ?? 0);
  if (fine > 0) await call(finance, 'post', '/bullion/fixings', { location_id: BKO, metal: 'gold', fixing_type: 'buy', party_id: unfixedInv.party.id, fixed_at: daysAgo(6, 11), weight_g: String(Math.floor(fine * 0.6)), rate_per_g: '53000', allocations: [{ invoice_id: unfixedInv.id, weight_g: String(Math.floor(fine * 0.6)) }] });
  await approvePending(keep);

  step('Purity report for a customer (sent) and one to send');
  const customerRec = await call(inventory, 'post', '/bullion/receptions', {
    location_id: BKO, metal: 'gold', entry_type: 'purchase', party_id: both[1].id, received_at: daysAgo(14),
    items: [1, 2, 3].map((k) => {
      const w = String(between(400, 900, 2));
      return { item_type: 'bar', description: `Barre ${k}`, declared_gross_weight_g: w, declared_net_weight_g: w, declared_karat: '22' };
    }),
  });
  await approvePending(keep);
  const crFull = await recFull(customerRec);
  const cLot = await call(inventory, 'post', '/bullion/lab/lots', { lot_type: 'lot', lab_id: labs[0].id, location_id: BKO, metal: 'gold', items: crFull.items.map((it) => ({ reception_item_id: it.id })) });
  await call(inventory, 'post', `/bullion/lab/lots/${cLot.id}/send`);
  const cLotFull = await call(inventory, 'get', `/bullion/lab/lots/${cLot.id}`);
  await call(inventory, 'post', `/bullion/lab/lots/${cLot.id}/results`, { test_method: 'fire_assay', tested_at: daysAgo(9), results: cLotFull.items.map((it, k) => ({ item_id: it.id, lab_ref: `H${5600 + k}`, purity_ppt: String(between(905, 935, 2)), karat: '22.00' })) });
  const pr = await call(inventory, 'post', '/bullion/lab/purity-reports', {
    location_id: BKO, metal: 'gold', party_id: both[1].id, report_date: daysAgo(8), agreed_purity_pct: '92',
    items: crFull.items.slice(0, 2).map((it) => ({ reception_item_id: it.id, buyer_weight_g: (Number(it.declared_net_weight_g) - 0.4).toFixed(2) })),
  });
  await call(inventory, 'post', `/bullion/lab/purity-reports/${pr.id}/sent`);
  await call(inventory, 'post', '/bullion/lab/purity-reports', { location_id: BKO, metal: 'gold', party_id: both[1].id, report_date: daysAgo(2), items: [{ reception_item_id: crFull.items[2].id }] });
  await approvePending(keep);

  step('Sale to the refinery, delivery, transfer to Kayes, melting job');
  const company = await prisma.bullion_inventory.findMany({ where: { location_id: BKO, owner_party_id: null, status: 'in_stock' }, orderBy: { id: 'asc' }, take: 8 });
  if (company.length >= 6) {
    const dl = await call(inventory, 'post', '/bullion/deliveries', { location_id: BKO, metal: 'gold', delivered_at: daysAgo(4, 9), delivered_by_id: carrier.id, delivered_to_id: recipient.id, remarks: 'Vol EK 794', inventory_ids: company.slice(0, 3).map((s) => s.id) });
    await call(finance, 'post', '/bullion/invoices', { location_id: BKO, invoice_type: 'sale', metal: 'gold', pricing_type: 'fixed', invoice_date: daysAgo(3), party_id: both[0].id, lines: dl.items.slice(0, 2).map((i) => ({ line_type: 'gold', inventory_id: i.stock.id, rate_per_g: '53800' })) });
    await call(inventory, 'post', '/bullion/stock/transfers', { inventory_ids: [company[3].id], to_location_id: KYS, carrier_id: carrier.id, remarks: 'Pour le comptoir de Kayes' });
    await approvePending(keep);
    const tr = await prisma.bullion_inventory_movement.findFirst({ where: { inventory_id: company[3].id, movement_type: 'transfer' }, orderBy: { id: 'desc' } });
    if (tr) await call(kayes, 'post', `/bullion/stock/transfers/${tr.id}/receive`, { received_weight_g: String(tr.weight_g), remarks: 'Reçu' }).catch((e) => console.log('  (transfer left in transit)', e.message.split('\n')[0]));
    await call(inventory, 'post', '/bullion/processes', { process_type: 'melting', inventory_ids: [company[4].id, company[5].id], remarks: 'Refonte en lingot' });
  }
  await call(admin, 'post', '/delivery-parties', { name: 'Air Mali Cargo', kind: 'carrier' }).catch(() => {});
  void carrier2;
  await approvePending(keep);

  step('Jewellery: categories, rates, accounts');
  const cat = {};
  for (const [k, code, name, tracking_type, making] of [
    ['ring', 'RING', 'Bagues', 'tagged', '2500'], ['bangle', 'BANGLE', 'Bracelets joncs', 'tagged', '2000'], ['ear', 'EAR', "Boucles d'oreilles", 'tagged', '3000'],
    ['neck', 'NECK', 'Colliers', 'tagged', '2200'], ['chain', 'CHAIN', 'Chaînes au poids', 'weight', '1500'],
  ]) cat[k] = await call(admin, 'post', '/jewellery/categories', { code, name, tracking_type, making_charge_type: 'per_gram', making_charge_value: making, min_making_charge_value: String(Number(making) - 500), currency_code: 'XOF' });
  for (const d of [30, 21, 14, 7, 0]) {
    const g = 52000 + (30 - d) * 40;
    await call(admin, 'post', '/jewellery/rates', {
      rates: [['24K', '99.9'], ['22K', '91.6'], ['21K', '87.5'], ['18K', '75']].map(([purity_name, purity_pct]) => ({
        metal: 'gold', currency_code: 'XOF', purity_name, purity_pct, sell_rate_per_g: String(Math.round(g * (Number(purity_pct) / 99.9) + 2000)), wholesale_rate_per_g: String(Math.round(g * (Number(purity_pct) / 99.9) + 800)),
        old_gold_buy_rate_per_g: String(Math.round(g * (Number(purity_pct) / 99.9) - 1500)), exchange_value_per_g: String(Math.round(g * (Number(purity_pct) / 99.9) - 800)), effective_at: daysAgo(d, 7),
      })).concat([{ metal: 'silver', currency_code: 'XOF', purity_name: '925', purity_pct: '92.5', sell_rate_per_g: '900', old_gold_buy_rate_per_g: '450', effective_at: daysAgo(d, 7) }]),
    });
  }
  const jCash = await call(accounts, 'post', '/jewellery/accounts', { location_id: BKO, account_type: 'cash', name: 'Caisse bijouterie Bamako' });
  await call(accounts, 'post', '/jewellery/accounts', { location_id: BKO, account_type: 'mobile_money', name: 'Wave bijouterie' });
  await approvePending(keep);

  step('Jewellery opening stock (tagged pieces and chain lots)');
  const pieces = [];
  for (const [k, karats, w] of [['ring', ['18K', '22K'], [3, 9]], ['bangle', ['22K', '21K'], [18, 38]], ['ear', ['18K', '22K'], [3, 10]], ['neck', ['21K', '22K'], [12, 45]]]) {
    for (let i = 0; i < 8; i += 1) {
      const pn = pick(karats);
      const net = between(w[0], w[1], 2);
      pieces.push({ category_id: cat[k].id, metal: 'gold', purity_name: pn, purity_pct: { '18K': '75', '21K': '87.5', '22K': '91.6' }[pn], net_weight_g: String(net), gross_weight_g: String(Number((net + between(0, 0.4, 2)).toFixed(2))), design_no: `${cat[k].code}-${100 + i}`, cost_amount: String(Math.round(net * 47000)) });
    }
  }
  pieces.push({ category_id: cat.chain.id, metal: 'gold', purity_name: '22K', purity_pct: '91.6', net_weight_g: '420.5', quantity: 35, cost_amount: String(Math.round(420.5 * 49000)) });
  pieces.push({ category_id: cat.chain.id, metal: 'gold', purity_name: '18K', purity_pct: '75', net_weight_g: '180.25', quantity: 20, cost_amount: String(Math.round(180.25 * 40000)) });
  const opened = await call(inventory, 'post', '/jewellery/stock/opening', { location_id: BKO, items: pieces, remarks: 'Stock d’ouverture (démo)' });
  await approvePending(keep);
  const tagged = (opened.stock ?? []).filter((s) => s.tag_no);
  const lotChain = (opened.stock ?? []).find((s) => !s.tag_no && s.purity_name === '22K');

  step('Jewellery purchase from a supplier (approved by Finance)');
  await call(accounts, 'post', '/jewellery/purchases', {
    location_id: BKO, party_id: jewelSupplier.id, metal: 'gold', settlement_type: 'money', purchase_date: daysAgo(10),
    items: [
      ...['4.12', '3.85', '5.06'].map((w) => ({ category_id: cat.ring.id, purity_name: '18K', purity_pct: '75', net_weight_g: w, rate_per_g: '52000', making_charge_type: 'per_gram', making_charge_value: '1800' })),
      { category_id: cat.chain.id, purity_name: '22K', purity_pct: '91.6', net_weight_g: '150', quantity: 12, rate_per_g: '52000' },
    ],
  });
  await approvePending(keep);

  step('Jewellery sales, payments, an order, repairs, old gold');
  for (let i = 0; i < 7 && i < tagged.length; i += 1) {
    const cust = i % 3 === 2 ? null : customers[i % customers.length];
    const items = [{ stock_id: tagged[i * 2].id }];
    if (i === 3 && lotChain) items.push({ stock_id: lotChain.id, weight_g: '12.5' });
    const inv = await call(sales, 'post', '/jewellery/invoices', { ...(cust ? { party_id: cust.id } : { walk_in_name: pick(['Client comptoir', 'Mme Ba', 'M. Sow']) }), invoice_date: daysAgo(12 - i), items });
    await approvePending(keep);
    const total = Number(inv.total_amount ?? 0);
    if (total > 0 && cust) await call(sales, 'post', '/jewellery/payments', { method: 'cash', account_id: jCash.id, party_id: cust.id, amount: String(i % 2 ? Math.round(total / 2) : total), paid_at: daysAgo(12 - i, 16), allocations: [{ invoice_id: inv.id, amount: String(i % 2 ? Math.round(total / 2) : total) }] });
    else if (total > 0) await call(sales, 'post', '/jewellery/payments', { method: 'cash', account_id: jCash.id, walk_in_name: 'Client comptoir', amount: String(total), allocations: [{ invoice_id: inv.id, amount: String(total) }] }).catch(() => {});
  }
  await approvePending(keep);
  await call(sales, 'post', '/jewellery/orders', { party_id: customers[0].id, rate_type: 'locked', expected_date: dayOnly(-10), items: [{ category_id: cat.ring.id, metal: 'gold', purity_name: '18K', estimated_weight_g: '6', description: 'Bague de fiançailles gravée' }] }).catch((e) => console.log('  (order skipped)', e.message.split('\n')[0]));
  await call(sales, 'post', '/jewellery/repairs', { party_id: customers[1].id, item_description: 'Bracelet cassé', metal: 'gold', purity_name: '22K', problem: 'Soudure du fermoir', weight_before_g: '21.4' });
  await call(sales, 'post', '/jewellery/repairs', { party_id: customers[2].id, item_description: 'Bague trop petite', metal: 'gold', purity_name: '18K', problem: 'resize', weight_before_g: '4.2' });
  await call(sales, 'post', '/jewellery/old-gold', { transaction_type: 'buy', party_id: customers[3].id, items: [{ metal: 'gold', purity_name: '18K', net_weight_g: '8.6', deduction_pct: '8' }] });
  await approvePending(keep);

  step('A stock count in progress');
  const count = await call(inventory, 'post', '/jewellery/stock-counts', { location_id: BKO, category_ids: [cat.ring.id, cat.chain.id], remarks: 'Inventaire de fin de mois' });
  const tags = count.lines.filter((l) => l.jewellery_stock.tag_no).slice(0, 5);
  for (const l of tags) await call(inventory, 'post', `/jewellery/stock-counts/${count.id}/scan`, { tag_no: l.jewellery_stock.tag_no });
  await approvePending(keep);

  // ---- done
  const n = async (m) => prisma[m].count();
  console.log('\nDemo data loaded:');
  console.table({
    receptions: await n('bullion_reception'), lab_lots: await n('bullion_lab_lot'), invoices: await n('bullion_invoice'), payments: await n('bullion_payment'), deliveries: await n('bullion_delivery'),
    jewellery_stock: await n('jewellery_stock'), jewellery_sales: await n('jewellery_invoice'), approvals_waiting: await prisma.approval_request.count({ where: { status: 'pending' } }),
  });
  console.log(`\nDemo logins (password for all, shown once): ${password}`);
  for (const [u, , , , roles] of users) console.log(`  ${u.padEnd(18)} ${roles.map((r) => r.join(' ')).join(', ')}`);
}

main()
  .catch((e) => {
    console.error('\nDemo seed stopped:', e.message);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
