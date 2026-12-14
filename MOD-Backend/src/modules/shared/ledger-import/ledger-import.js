// Ledger import (B17, decided 2026-12-12): an Admin uploads the Gold Settlement Ledger's backup
// file (gold-ledger-backup-*.json, made by its "Download backup"). Everything goes through the
// normal services inside ONE database transaction:
// - preview: the whole import runs, then rolls back; it reports what would be created and every
//   problem, record by record (each record runs in its own savepoint so one failure does not hide
//   the next);
// - import: the same run; it commits only when there is no problem (all or nothing).
// Imported records get new ERP numbers; the ledger number is kept in ledger_ref. A record whose
// ledger_ref is already in the ERP is skipped, so importing a newer backup adds only what is new.
// Suppliers, labs and delivery parties are matched by name (case ignored) or created.
// Not imported: pictures and certificate files (not in the backup), WhatsApp groups and ledger
// locations (kept as text in remarks), company settings, the ledger's file log.
import { Router } from 'express';
import { z } from 'zod';
import { oneTransaction } from '../../../config/prisma.js';
import { signedIn } from '../../../middlewares/auth.js';
import { validate } from '../../../middlewares/validate.js';
import { isAdmin } from '../../../permissions/permissions.js';
import { writeAudit } from '../../../utils/audit.js';
import { forbidden } from '../../../utils/errors.js';
import * as receptions from '../../bullion/receptions/receptions.service.js';
import * as rv from '../../bullion/receptions/receptions.validation.js';
import * as lots from '../../bullion/lab/lots.js';
import * as labReports from '../../bullion/lab/lab.service.js';
import * as lv from '../../bullion/lab/lab.validation.js';
import * as purity from '../../bullion/lab/purity.js';
import * as invoices from '../../bullion/invoices/invoices.service.js';
import * as iv from '../../bullion/invoices/invoices.validation.js';
import * as payments from '../../bullion/payments/payments.service.js';
import * as pv from '../../bullion/payments/payments.validation.js';
import * as deliveries from '../../bullion/stock/deliveries.js';
import * as parties from '../parties/parties.service.js';
import * as partyV from '../parties/parties.validation.js';
import * as labs from '../labs/labs.js';
import * as deliveryParties from '../delivery-parties/delivery-parties.js';

const id = z.coerce.number().int().positive();
export const runBody = z.object({
  location_id: id,
  accounts: z.object({ cash: id.nullish(), bank: id.nullish(), mobile_money: id.nullish() }).default({}),
  backup: z.object({ app: z.string().optional(), at: z.string().optional(), data: z.record(z.string(), z.unknown()) }),
});

const AREAS = ['suppliers', 'receptions', 'lots', 'invoices', 'payments', 'purity_reports', 'deliveries'];

// ---- small helpers --------------------------------------------------------------------------

const num = (v) => {
  if (v == null || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/\s/g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : null;
};
const dec = (v, places) => {
  const n = num(v);
  if (n == null) return null;
  const f = 10 ** places;
  return String(Math.round(n * f) / f);
};
// trunc to 3 decimals, as the ledger does for purity
const trunc3 = (x) => Math.trunc(x * 1000 + 1e-9) / 1000;
const day = (d) => (d && /^\d{4}-\d{2}-\d{2}/.test(String(d)) ? new Date(`${String(d).slice(0, 10)}T12:00:00Z`) : undefined);
const key = (s) => String(s ?? '').trim().toLowerCase();
const arr = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);
const hasResult = (b) => b && (num(b.labCarat) != null || num(b.labPpt) != null);
const note = (...parts) => parts.filter(Boolean).join(' · ').slice(0, 1000) || null;

function message(e) {
  if (e?.issues) return e.issues.map((i) => `${i.path.join('.') || 'value'}: ${i.message}`).join('; ');
  return e?.message || String(e);
}

class Rollback extends Error {
  constructor(result) {
    super('rollback');
    this.result = result;
  }
}

/** Runs one record in a savepoint: a failure is listed and undone, the run goes on. */
async function step(ctx, area, ref, fn) {
  const sp = `sp${++ctx.sp}`;
  await ctx.tx.$executeRawUnsafe(`SAVEPOINT ${sp}`);
  try {
    const out = await fn();
    await ctx.tx.$executeRawUnsafe(`RELEASE SAVEPOINT ${sp}`);
    return out;
  } catch (e) {
    await ctx.tx.$executeRawUnsafe(`ROLLBACK TO SAVEPOINT ${sp}`);
    problem(ctx, area, ref, message(e));
    ctx.count[area].failed++;
    return undefined;
  }
}
const problem = (ctx, area, ref, msg) => ctx.problems.push({ area, ref: ref ?? null, message: msg });

// ---- reading the backup ---------------------------------------------------------------------

/** The backup's lists, with old invoices that still hold their own bars turned into receptions. */
export function normalize(data) {
  const d = Object.fromEntries(['suppliers', 'receptions', 'invoices', 'payments', 'lots', 'deliveries', 'labs', 'locations', 'parties', 'groups'].map((c) => [c, arr(data[c])]));
  d.receptions = d.receptions.map((r) => ({ ...r, bars: arr(r.bars) }));
  d.invoices = d.invoices.map((inv) => {
    const items = arr(inv.items);
    const old = arr(inv.bars);
    if (items.length || !old.length) return { ...inv, items };
    const rid = `legacy-${inv.id}`;
    d.receptions.push({
      id: rid,
      no: `${inv.no}/bars`,
      date: inv.date,
      supplierId: inv.supplierId,
      notes: `Bars kept on ledger invoice ${inv.no}`,
      bars: old.map((b, k) => ({ ...b, id: `b${k + 1}`, labDoc: b.labDoc ?? inv.labRef, labDate: b.labDate ?? inv.labDate })),
    });
    return { ...inv, items: old.map((b, k) => ({ rid, bid: `b${k + 1}`, carat: b.carat })) };
  });
  return d;
}

/** paid = an invoice paid in FCFA (base × carat); report = purity report only. */
export const kindOf = (inv) => (inv.kind === 'paid' || inv.kind === 'report' ? inv.kind : inv.paid === false || num(inv.base) == null ? 'report' : 'paid');

// ---- the run --------------------------------------------------------------------------------

async function run(user, body) {
  const d = normalize(body.backup.data);
  const L = body.location_id;
  const ctx = {
    tx: null,
    sp: 0,
    problems: [],
    created: { suppliers: [], labs: [], delivery_parties: [] },
    changed: [],
    count: Object.fromEntries(AREAS.map((a) => [a, { in_file: 0, imported: 0, already: 0, failed: 0 }])),
  };
  ctx.count.suppliers.in_file = d.suppliers.length;
  ctx.count.receptions.in_file = d.receptions.length;
  ctx.count.lots.in_file = d.lots.length;
  ctx.count.invoices.in_file = d.invoices.filter((i) => kindOf(i) === 'paid').length;
  ctx.count.purity_reports.in_file = d.invoices.filter((i) => kindOf(i) === 'report').length;
  ctx.count.payments.in_file = d.payments.length;
  ctx.count.deliveries.in_file = d.deliveries.length;

  return oneTransaction(async (tx) => {
    ctx.tx = tx;
    const office = await tx.location.findUnique({ where: { id: L } });
    if (!office) throw forbidden('Office not found.', 'BAD_REFERENCE');
    const groups = new Map(d.groups.map((g) => [g.id, g.name]));
    const recById = new Map(d.receptions.map((r) => [r.id, r]));
    const barOf = (rid, bid) => recById.get(rid)?.bars.find((b) => b.id === bid);
    const barRef = (rid, bid) => `${recById.get(rid)?.no}#${bid}`;

    // ---- suppliers / customers (matched by name)
    const needs = new Map(); // supplierId → Set('supplier' | 'customer')
    const need = (sid, role) => sid && (needs.get(sid) ?? needs.set(sid, new Set()).get(sid)).add(role);
    d.receptions.forEach((r) => need(r.supplierId, 'supplier'));
    d.invoices.forEach((i) => need(i.supplierId, kindOf(i) === 'report' ? 'customer' : 'supplier'));
    const partyOf = new Map();
    for (const sup of d.suppliers) {
      const roles = needs.get(sup.id) ?? new Set(['supplier']);
      const want = roles.size > 1 ? 'both' : [...roles][0];
      await step(ctx, 'suppliers', sup.name, async () => {
        if (!sup.name) throw new Error('Supplier without a name.');
        const found = await tx.party.findFirst({ where: { name: { equals: String(sup.name).trim(), mode: 'insensitive' } } });
        if (found) {
          const covers = found.party_type === 'both' || found.party_type === want;
          if (!covers) {
            await tx.party.update({ where: { id: found.id }, data: { party_type: 'both', updated_by: user.id, updated_at: new Date() } });
            await writeAudit(tx, { userId: user.id, action: 'update', tableName: 'party', recordId: found.id, changes: { party_type: [found.party_type, 'both'], source: 'ledger import' } });
            ctx.changed.push(`${found.name}: ${found.party_type} → both`);
          }
          ctx.count.suppliers.already++;
          partyOf.set(sup.id, found.id);
          return;
        }
        const p = await parties.create(user, partyV.createBody.parse({ party_type: want, entity_type: 'individual', name: String(sup.name).trim(), phone: sup.phone || null, city: sup.city || null }));
        ctx.created.suppliers.push(p.name);
        ctx.count.suppliers.imported++;
        partyOf.set(sup.id, p.id);
      });
    }
    const party = (sid, area, ref) => {
      const pid = partyOf.get(sid);
      if (!pid) problem(ctx, area, ref, 'Its supplier is missing from the file or could not be imported.');
      return pid;
    };

    // ---- labs (matched by name)
    const labOf = new Map(); // lower name → id
    const labNames = [...new Set([...d.labs.map((l) => l.name), ...d.lots.map((l) => l.lab)].filter(Boolean).map((n) => String(n).trim()))];
    for (const name of labNames) {
      const found = await tx.lab.findFirst({ where: { name: { equals: name, mode: 'insensitive' } } });
      if (found) {
        labOf.set(key(name), found.id);
        continue;
      }
      await step(ctx, 'lots', name, async () => {
        const stem = name.toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 16) || 'LAB';
        let code = stem;
        for (let n = 2; await tx.lab.findFirst({ where: { code } }); n++) code = `${stem.slice(0, 14)}-${n}`;
        const info = d.labs.find((l) => key(l.name) === key(name)) ?? {};
        const row = await labs.create(user, labs.createBody.parse({ code, name, phone: info.contact || null, address: info.city || null }));
        labOf.set(key(name), row.id);
        ctx.created.labs.push(name);
      });
    }

    // ---- receptions and their bars
    const itemOf = new Map(); // `${rid}/${bid}` → reception_item_id
    // the agreed carat of a bar on a paid invoice is its declared carat
    const agreed = new Map();
    d.invoices.filter((i) => kindOf(i) === 'paid').forEach((i) => i.items.forEach((it) => num(it.carat) != null && agreed.set(`${it.rid}/${it.bid}`, num(it.carat))));
    for (const r of d.receptions) {
      const done = await tx.bullion_reception.findFirst({ where: { ledger_ref: r.no } });
      if (done) {
        ctx.count.receptions.already++;
        const items = await tx.bullion_reception_item.findMany({ where: { reception_id: done.id }, select: { id: true, ledger_ref: true } });
        items.forEach((i) => i.ledger_ref && itemOf.set(`${r.id}/${i.ledger_ref.split('#').pop()}`, i.id));
        continue;
      }
      const pid = party(r.supplierId, 'receptions', r.no);
      if (!pid) {
        ctx.count.receptions.failed++;
        continue;
      }
      const bars = r.bars.filter((b) => {
        if (num(b.weight) > 0) return true;
        problem(ctx, 'receptions', `${r.no} ${b.ref ?? b.id}`, 'A bar without a weight is left out.');
        return false;
      });
      if (!bars.length) {
        problem(ctx, 'receptions', r.no, 'No bar with a weight.');
        ctx.count.receptions.failed++;
        continue;
      }
      await step(ctx, 'receptions', r.no, async () => {
        const ap = num(r.agreedPurity);
        const made = await receptions.create(
          user,
          rv.createBody.parse({
            location_id: L,
            metal: 'gold',
            entry_type: 'purchase',
            party_id: pid,
            received_at: day(r.date),
            agreed_karat: ap ? dec((ap > 1 ? ap / 1000 : ap) * 24, 3) : null,
            remarks: note(r.location && `Ledger location: ${r.location}`, r.notes),
            items: bars.map((b) => ({
              item_type: 'bar',
              description: b.ref || null,
              declared_gross_weight_g: dec(b.weight, 3),
              declared_net_weight_g: dec(b.weight, 3),
              declared_karat: dec(agreed.get(`${r.id}/${b.id}`) ?? b.carat, 3),
              declared_water_weight_g: num(b.water) > 0 ? dec(b.water, 3) : null,
            })),
          }),
        );
        await tx.bullion_reception.update({ where: { id: made.id }, data: { ledger_ref: r.no } });
        const items = await tx.bullion_reception_item.findMany({ where: { reception_id: made.id }, orderBy: { line_no: 'asc' }, select: { id: true } });
        for (let k = 0; k < items.length; k++) {
          await tx.bullion_reception_item.update({ where: { id: items[k].id }, data: { ledger_ref: barRef(r.id, bars[k].id) } });
          itemOf.set(`${r.id}/${bars[k].id}`, items[k].id);
        }
        ctx.count.receptions.imported++;
      });
    }
    const pieceOf = (rid, bid, area, ref) => {
      const pid = itemOf.get(`${rid}/${bid}`);
      if (!pid) problem(ctx, area, ref, `Bar ${barOf(rid, bid)?.ref ?? bid} of ${recById.get(rid)?.no ?? 'an unknown reception'} is not imported.`);
      return pid;
    };

    // ---- lab lots, retests and results
    const reportOf = new Map(); // `${rid}/${bid}/${lotId|direct}` → lab report id
    const resultRow = (b) => ({
      lab_ref: b.labRef || null,
      purity_ppt: num(b.labPpt) != null ? dec(b.labPpt, 2) : null,
      karat: num(b.labCarat) != null ? dec(b.labCarat, 3) : null,
      gross_weight_g: num(b.labWeight) != null ? dec(b.labWeight, 3) : null,
      remarks: b.labDoc ? `Lab report ${b.labDoc}` : null,
    });
    const ordered = [...d.lots].sort((a, b) => Number(!!a.retest) - Number(!!b.retest) || String(a.date ?? '').localeCompare(String(b.date ?? '')));
    for (const l of ordered) {
      if (await tx.bullion_lab_lot.findFirst({ where: { ledger_ref: l.no } })) {
        ctx.count.lots.already++;
        continue;
      }
      const labId = l.lab && labOf.get(key(l.lab));
      if (!labId) {
        problem(ctx, 'lots', l.no, 'Its lab is missing.');
        ctx.count.lots.failed++;
        continue;
      }
      const pieces = arr(l.items).map((it) => ({ it, pid: pieceOf(it.rid, it.bid, 'lots', l.no) })).filter((x) => x.pid);
      if (!pieces.length) {
        ctx.count.lots.failed++;
        continue;
      }
      await step(ctx, 'lots', l.no, async () => {
        const lot = await lots.create(user, lv.lotCreateBody.parse({ lot_type: l.retest ? 'retest' : 'lot', lab_id: labId, location_id: L, metal: 'gold', remarks: note(l.notes), items: pieces.map((x) => ({ reception_item_id: x.pid })) }));
        await tx.bullion_lab_lot.update({ where: { id: lot.id }, data: { ledger_ref: l.no, ...(day(l.date) && { created_at: day(l.date) }) } });
        await lots.send(user, lot.id);
        const lotItems = await tx.bullion_lab_lot_item.findMany({ where: { lot_id: lot.id }, select: { id: true, reception_item_id: true } });
        const results = [];
        for (const x of pieces) {
          const bar = barOf(x.it.rid, x.it.bid);
          const res = l.retest ? arr(bar?.retests).find((t) => t.lotId === l.id) : bar?.lotId === l.id ? bar : null;
          if (!hasResult(res)) continue;
          results.push({ item_id: lotItems.find((i) => i.reception_item_id === x.pid).id, ...resultRow(res), _k: `${x.it.rid}/${x.it.bid}` });
        }
        if (results.length) {
          await lots.recordResults(user, lot.id, lv.lotResultsBody.parse({ test_method: 'fire_assay', tested_at: day(l.reportDate) ?? day(l.date), external_lab_name: l.reportRef || null, results: results.map(({ _k, ...r }) => r) }));
          const after = await tx.bullion_lab_lot_item.findMany({ where: { lot_id: lot.id }, select: { id: true, lab_report_id: true } });
          results.forEach((r) => reportOf.set(`${r._k}/${l.id}`, after.find((a) => a.id === r.item_id).lab_report_id));
        }
        ctx.count.lots.imported++;
      });
    }
    // results entered without a lab lot (on the invoice, or old invoices' own bars)
    for (const r of d.receptions) {
      for (const b of r.bars) {
        if (!hasResult(b) || (b.lotId && d.lots.some((l) => l.id === b.lotId))) continue;
        const pid = itemOf.get(`${r.id}/${b.id}`);
        if (!pid || (await tx.bullion_lab_report.count({ where: { reception_item_id: pid } }))) continue;
        await step(ctx, 'lots', `${r.no} ${b.ref ?? b.id}`, async () => {
          const rep = await labReports.create(user, lv.createBody.parse({ reception_item_id: pid, test_method: 'fire_assay', tested_at: day(b.labDate), ...resultRow(b) }));
          reportOf.set(`${r.id}/${b.id}/direct`, rep.id);
        });
      }
    }
    // which report counts: the ledger counts the first report unless a retest is chosen
    for (const r of d.receptions) {
      for (const b of r.bars) {
        const pid = itemOf.get(`${r.id}/${b.id}`);
        if (!pid || !arr(b.retests).some(hasResult)) continue;
        const counts = b.useRetest ? reportOf.get(`${r.id}/${b.id}/${b.useRetest}`) : (reportOf.get(`${r.id}/${b.id}/${b.lotId}`) ?? reportOf.get(`${r.id}/${b.id}/direct`));
        if (!counts) continue;
        const rec = await tx.bullion_reception_item.findUnique({ where: { id: pid }, select: { reception_id: true } });
        await step(ctx, 'lots', `${r.no} ${b.ref ?? b.id}`, () => receptions.setCountingReport(user, rec.reception_id, pid, { lab_report_id: counts }));
      }
    }

    // ---- paid invoices (fixed-price purchases) and their payments
    const accountFor = { cash: body.accounts.cash, bank_transfer: body.accounts.bank, mobile_money: body.accounts.mobile_money };
    const METHOD = { cash: 'cash', 'bank transfer': 'bank_transfer', 'mobile money': 'mobile_money' };
    const invoiceOf = new Map();
    const paid = d.invoices.filter((i) => kindOf(i) === 'paid').sort((a, b) => String(a.date ?? '').localeCompare(String(b.date ?? '')));
    for (const inv of paid) {
      const done = await tx.bullion_invoice.findFirst({ where: { ledger_ref: inv.no } });
      if (done) {
        ctx.count.invoices.already++;
        invoiceOf.set(inv.id, done.id);
        continue;
      }
      const pid = party(inv.supplierId, 'invoices', inv.no);
      const lines = inv.items.map((it) => ({ it, piece: pieceOf(it.rid, it.bid, 'invoices', inv.no) }));
      if (!pid || !lines.length || lines.some((x) => !x.piece)) {
        if (pid && !lines.length) problem(ctx, 'invoices', inv.no, 'The invoice has no bars.');
        ctx.count.invoices.failed++;
        continue;
      }
      const made = await step(ctx, 'invoices', inv.no, async () => {
        const row = await invoices.create(
          user,
          iv.createBody.parse({
            location_id: L,
            invoice_type: 'purchase',
            metal: 'gold',
            pricing_type: 'fixed',
            invoice_date: day(inv.date),
            party_id: pid,
            lab_engagement: inv.engagement !== false,
            remarks: note(groups.get(inv.group) && `WhatsApp group: ${groups.get(inv.group)}`, inv.supplierRef && `Supplier ref ${inv.supplierRef}`, inv.notes),
            lines: lines.map((x) => ({ line_type: 'gold', description: barOf(x.it.rid, x.it.bid)?.ref || null, reception_item_id: x.piece, value_source: 'declared', rate_per_g: dec(inv.base, 4) })),
          }),
        );
        await tx.bullion_invoice.update({ where: { id: row.id }, data: { ledger_ref: inv.no } });
        if (inv.reportSent) {
          await invoices.markReportSent(user, row.id, true);
          await tx.bullion_invoice.update({ where: { id: row.id }, data: { report_sent_at: day(inv.reportSent) ?? new Date() } });
          // settled on the lab results once every bar has one (else it stays provisional)
          const st = await invoices.settlement(user, row.id);
          if (st.applies && st.ready && !st.settled) await invoices.settle(user, row.id);
        }
        ctx.count.invoices.imported++;
        return row.id;
      });
      if (made) invoiceOf.set(inv.id, made);
    }
    const pays = [...d.payments].sort((a, b) => String(a.date ?? '').localeCompare(String(b.date ?? '')) || (a.type === 'provisional' ? -1 : 1));
    for (const p of pays) {
      const ref = `PAY-${p.id}`;
      const inv = d.invoices.find((i) => i.id === p.invoiceId);
      const label = `${inv?.no ?? '?'} ${p.type ?? ''} ${p.amount ?? ''}`.trim();
      if (await tx.bullion_payment.findFirst({ where: { ledger_ref: ref } })) {
        ctx.count.payments.already++;
        continue;
      }
      const invId = invoiceOf.get(p.invoiceId);
      if (!invId) {
        problem(ctx, 'payments', label, inv ? `Invoice ${inv.no} is not imported.` : 'Its invoice is missing from the file.');
        ctx.count.payments.failed++;
        continue;
      }
      const method = METHOD[key(p.method)] ?? 'cash';
      const account = accountFor[method];
      if (!account) {
        problem(ctx, 'payments', label, `Choose the ${method.replace('_', ' ')} account for imported payments.`);
        ctx.count.payments.failed++;
        continue;
      }
      await step(ctx, 'payments', label, async () => {
        const amount = dec(Math.abs(num(p.amount) ?? 0), 2);
        const row = await payments.create(
          user,
          pv.createBody.parse({
            location_id: L,
            direction: p.type === 'relicat_received' ? 'in' : 'out',
            method,
            party_id: partyOf.get(inv.supplierId),
            account_id: account,
            amount,
            paid_at: day(p.date),
            reference_no: p.ref || null,
            remarks: note(`Ledger ${p.type ?? 'payment'}`, !METHOD[key(p.method)] && p.method && `Paid in ledger by ${p.method}`, p.notes),
            auto_allocate: false,
            allocations: [{ invoice_id: invId, amount }],
          }),
        );
        await tx.bullion_payment.update({ where: { id: row.id }, data: { ledger_ref: ref } });
        ctx.count.payments.imported++;
      });
    }

    // ---- purity reports (the ledger's "purity report only" invoices)
    for (const inv of d.invoices.filter((i) => kindOf(i) === 'report')) {
      if (await tx.bullion_purity_report.findFirst({ where: { ledger_ref: inv.no } })) {
        ctx.count.purity_reports.already++;
        continue;
      }
      const pid = party(inv.supplierId, 'purity_reports', inv.no);
      const items = inv.items.map((it) => ({ it, piece: pieceOf(it.rid, it.bid, 'purity_reports', inv.no) }));
      if (!pid || !items.length || items.some((x) => !x.piece)) {
        if (pid && !items.length) problem(ctx, 'purity_reports', inv.no, 'The report has no bars.');
        ctx.count.purity_reports.failed++;
        continue;
      }
      await step(ctx, 'purity_reports', inv.no, async () => {
        const ap = num(inv.agreedPurity);
        const row = await purity.create(
          user,
          purity.createBody.parse({
            location_id: L,
            metal: 'gold',
            party_id: pid,
            report_date: day(inv.date),
            agreed_purity_pct: ap ? dec(trunc3(ap > 1 ? ap / 1000 : ap) * 100, 3) : null,
            remarks: note(groups.get(inv.group) && `WhatsApp group: ${groups.get(inv.group)}`, inv.notes),
            items: items.map((x) => {
              const w = num(barOf(x.it.rid, x.it.bid)?.finalWeight);
              return { reception_item_id: x.piece, buyer_weight_g: w > 0 ? dec(w, 3) : null };
            }),
          }),
        );
        await tx.bullion_purity_report.update({ where: { id: row.id }, data: { ledger_ref: inv.no } });
        if (inv.reportSent) {
          await purity.markSent(user, row.id, true);
          await tx.bullion_purity_report.update({ where: { id: row.id }, data: { report_sent_at: day(inv.reportSent) ?? new Date() } });
        }
        ctx.count.purity_reports.imported++;
      });
    }

    // ---- deliveries and the "delivered by / to" list
    const dpOf = new Map();
    const usage = new Map();
    d.deliveries.forEach((x) => {
      [[x.by, 'carrier'], [x.to, 'recipient']].forEach(([n, k]) => n && (usage.get(key(n)) ?? usage.set(key(n), { name: String(n).trim(), kinds: new Set() }).get(key(n))).kinds.add(k));
    });
    d.parties.forEach((p) => p.name && (usage.get(key(p.name)) ?? usage.set(key(p.name), { name: String(p.name).trim(), kinds: new Set() }).get(key(p.name))).kinds.add(p.kind === 'to' ? 'recipient' : 'carrier'));
    for (const [k, u] of usage) {
      const want = u.kinds.size > 1 ? 'both' : [...u.kinds][0];
      const found = await tx.delivery_party.findFirst({ where: { name: { equals: u.name, mode: 'insensitive' } } });
      if (found) {
        if (found.kind !== 'both' && found.kind !== want) {
          await tx.delivery_party.update({ where: { id: found.id }, data: { kind: 'both', updated_by: user.id, updated_at: new Date() } });
          ctx.changed.push(`${found.name}: ${found.kind} → both`);
        }
        dpOf.set(k, found.id);
        continue;
      }
      await step(ctx, 'deliveries', u.name, async () => {
        const row = await deliveryParties.create(user, { name: u.name, kind: want });
        dpOf.set(k, row.id);
        ctx.created.delivery_parties.push(u.name);
      });
    }
    for (const x of d.deliveries) {
      if (await tx.bullion_delivery.findFirst({ where: { ledger_ref: x.no } })) {
        ctx.count.deliveries.already++;
        continue;
      }
      const pieces = arr(x.items).map((it) => pieceOf(it.rid, it.bid, 'deliveries', x.no));
      if (!pieces.length || pieces.some((p) => !p) || !dpOf.get(key(x.by)) || !dpOf.get(key(x.to))) {
        if (!pieces.length) problem(ctx, 'deliveries', x.no, 'The delivery has no bars.');
        if (!dpOf.get(key(x.by)) || !dpOf.get(key(x.to))) problem(ctx, 'deliveries', x.no, '"Delivered by" or "Delivered to" is missing.');
        ctx.count.deliveries.failed++;
        continue;
      }
      await step(ctx, 'deliveries', x.no, async () => {
        const stock = [];
        for (const p of pieces) {
          const st = await tx.bullion_inventory.findFirst({ where: { reception_item_id: p }, orderBy: { id: 'desc' }, select: { id: true } });
          if (!st) throw new Error('A bar has no stock record.');
          stock.push(st.id);
        }
        const row = await deliveries.create(
          user,
          deliveries.createBody.parse({
            location_id: L,
            metal: 'gold',
            delivered_at: day(x.date),
            delivered_by_id: dpOf.get(key(x.by)),
            delivered_to_id: dpOf.get(key(x.to)),
            remarks: note(x.from && `From ${x.from}`, x.receiver && `Received by ${x.receiver}`, x.notes),
            inventory_ids: stock,
          }),
        );
        await tx.bullion_delivery.update({ where: { id: row.id }, data: { ledger_ref: x.no } });
        ctx.count.deliveries.imported++;
      });
    }

    const result = {
      file: { app: body.backup.app ?? null, made_at: body.backup.at ?? null },
      office: { id: office.id, code: office.code, name: office.name },
      counts: ctx.count,
      created: ctx.created,
      changed: ctx.changed,
      problems: ctx.problems,
      not_imported: ['pictures and certificate files (not in the backup)', 'company settings', 'file log'],
      groups: d.groups.map((g) => g.name).filter(Boolean),
      locations: d.locations.map((g) => g.name).filter(Boolean),
    };
    if (body.commit && !ctx.problems.length) {
      await writeAudit(tx, { userId: user.id, action: 'ledger_import', tableName: 'ledger_import', recordId: null, changes: { counts: ctx.count, file_made_at: body.backup.at ?? null } });
      return { ...result, imported: true };
    }
    throw new Rollback({ ...result, imported: false });
  }).catch((e) => {
    if (e instanceof Rollback) return e.result;
    throw e;
  });
}

export const preview = (user, body) => run(user, { ...body, commit: false });
export const importAll = (user, body) => run(user, { ...body, commit: true });

// ---- routes ---------------------------------------------------------------------------------

const adminOnly = (req, _res, next) => next(isAdmin(req.user) ? undefined : forbidden('Only an Admin imports the ledger.'));
const router = Router();
router.use(signedIn, adminOnly);
router.post('/preview', validate({ body: runBody }), async (req, res) => res.json({ data: await preview(req.user, req.valid.body) }));
router.post('/', validate({ body: runBody }), async (req, res) => res.json({ data: await importAll(req.user, req.valid.body) }));

export default router;
