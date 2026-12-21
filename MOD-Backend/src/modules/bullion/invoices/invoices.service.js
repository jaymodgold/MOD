import { prisma } from '../../../config/prisma.js';
import { AREAS, can, PERMISSIONS } from '../../../permissions/permissions.js';
import { assertOfficeAccess, officeForNew, officeWhere } from '../../../permissions/scope.js';
import { diff, writeAudit } from '../../../utils/audit.js';
import { nextDocNo } from '../../../utils/docNumbers.js';
import { badRequest, conflict, notFound } from '../../../utils/errors.js';
import { D, fineWeight } from '../../../utils/weights.js';
import { registerApprovalHandler, requestApproval } from '../../shared/approvals/approvals.service.js';
import { registerAttachable } from '../../shared/attachments/attachments.service.js';
import { assertCurrency } from '../../shared/currencies/currencies.service.js';
import { hasExtraDecimals, placesOf } from '../../../utils/places.js';
import { postSource } from '../ledger/posting.js';
import { lookup as lookupMetalRate } from '../rates/rates.service.js';
import { createForInvoice, latestLab, refreshStatus, syncStock } from '../receptions/receptions.service.js';
import { cancelInvoiceSwap, swapTerms } from '../swap/swap.service.js';
import { releasedStatus } from '../stock/deliveries.js';
import { updateBody } from './invoices.validation.js';
import {
  autoAllocateInvoice,
  recomputeInvoice,
  refreshInvoicePayment,
  releaseInvoice,
  releaseInvoicePayments,
  saveValuation,
  spreadHeaderCost,
} from './valuation.js';

export { valuationOf } from './valuation.js';

/*
 * Bullion invoices (A5.1).
 * - Purchase lines take received pieces; sale lines take company stock. Fee (service) lines are
 *   deducted on a purchase and added on a sale; a fee-only invoice (no metal) is just its fees.
 * - Fixed price: final at save, amount = fine x (rate + premium) + other charges.
 *   Unfixed: provisional until fully fixed (A6); metal lines carry no rate and no amount yet.
 * - Editing replaces header and lines. A paid invoice's edit, and any cancel, go to Finance
 *   approval unless Finance/Admin does it. Ledger posting comes in A7.
 */
const MODULE = 'bullion';
const TABLE = 'bullion_invoice';
const s = (v) => (v == null ? null : v.toString());
const money = (v, places = 2) => D(v).toDecimalPlaces(places);

// ---------------------------------------------------------------------------------------------
// Checks

async function checkParty(db, partyId, invoiceType) {
  const p = await db.party.findUnique({ where: { id: partyId }, select: { is_active: true, approval_status: true, party_type: true } });
  if (!p) throw badRequest('BAD_REFERENCE', 'Supplier/customer not found.');
  if (!p.is_active || p.approval_status === 'rejected') throw badRequest('PARTY_INACTIVE', 'This supplier/customer is not active.');
  const needs = invoiceType === 'purchase' ? 'supplier' : 'customer';
  if (p.party_type !== 'both' && p.party_type !== needs) {
    throw badRequest('PARTY_TYPE', `A ${invoiceType} invoice needs a ${needs}.`);
  }
}

/** The agent of an invoice is the supplier/customer's own agent (decided 2026-12-19), not a choice on the form. */
async function agentOfParty(db, partyId) {
  const p = await db.party.findUnique({ where: { id: partyId }, select: { agent_id: true } });
  return p?.agent_id ?? null;
}

async function loadAgent(db, agentId, changed) {
  if (!agentId) return null;
  const a = await db.agent.findUnique({ where: { id: agentId } });
  if (!a) throw badRequest('BAD_REFERENCE', 'Agent not found.');
  if (changed && !a.is_active) throw badRequest('AGENT_INACTIVE', 'This agent is not active.');
  return a;
}

async function openApproval(db, id) {
  return db.approval_request.findFirst({
    where: { table_name: TABLE, record_id: id, status: { in: ['pending', 'returned'] } },
    select: { id: true, action: true, status: true },
  });
}

// ---------------------------------------------------------------------------------------------
// Lines

/** Weights of a received piece from the chosen source; empty source → best known. */
function pieceWeights(item, lab, source, typed) {
  const pick = (p) => ({ gross: item[`${p}_gross_weight_g`], net: item[`${p}_net_weight_g`], purity: item[`${p}_purity_pct`], fine: item[`${p}_fine_weight_g`] });
  const hasOffice = item.office_net_weight_g != null || item.office_purity_pct != null;
  const src = source ?? (lab ? 'lab' : hasOffice ? 'office' : 'declared');
  let w;
  if (src === 'manual') {
    w = { gross: typed.gross_weight_g, net: typed.net_weight_g ?? typed.gross_weight_g, purity: typed.purity_pct, fine: null };
  } else if (src === 'lab') {
    if (!lab) throw badRequest('NO_LAB_REPORT', `Piece ${item.line_no} has no lab report.`);
    const fallback = item.office_net_weight_g != null ? pick('office') : pick('declared');
    w = { gross: lab.gross_weight_g ?? fallback.gross, net: lab.net_weight_g ?? fallback.net, purity: lab.purity_pct, fine: lab.fine_weight_g };
  } else if (src === 'office') {
    // The office test may give only purity: weights come from the declared values.
    const o = pick('office');
    const d = pick('declared');
    w = o.net == null ? { gross: o.gross ?? d.gross, net: d.net, purity: o.purity ?? d.purity, fine: null } : o;
  } else {
    w = pick(src);
  }
  const fine = w.net != null && w.purity != null ? fineWeight(w.net, w.purity) : w.fine;
  if (fine == null) throw badRequest('WEIGHTS_MISSING', `Piece ${item.line_no} has no ${src} weight and purity.`);
  return { value_source: src, lab_report_id: src === 'lab' ? lab.id : null, gross_weight_g: s(w.gross), net_weight_g: s(w.net), purity_pct: s(w.purity), fine_weight_g: s(fine) };
}

function stockLineWeights(stock, l) {
  if (l.value_source === 'manual') {
    const net = l.net_weight_g ?? l.gross_weight_g;
    const fine = fineWeight(net, l.purity_pct);
    if (fine == null) throw badRequest('WEIGHTS_MISSING', 'Enter the net weight and purity.');
    return { value_source: 'manual', gross_weight_g: s(l.gross_weight_g), net_weight_g: s(net), purity_pct: s(l.purity_pct), fine_weight_g: s(fine) };
  }
  if (stock.fine_weight_g == null) throw badRequest('WEIGHTS_MISSING', `Stock ${stock.stock_code} has no fine weight.`);
  return { value_source: null, gross_weight_g: s(stock.gross_weight_g), net_weight_g: s(stock.net_weight_g), purity_pct: s(stock.purity_pct), fine_weight_g: s(stock.fine_weight_g) };
}

async function purchasePiece(tx, ctx, l) {
  if (!l.reception_item_id) throw badRequest('PIECE_REQUIRED', 'A purchase metal line needs a received piece.');
  const item = await tx.bullion_reception_item.findUnique({ where: { id: l.reception_item_id }, include: { bullion_reception: true } });
  const r = item?.bullion_reception;
  if (!item || r.location_id !== ctx.location_id) throw badRequest('BAD_REFERENCE', 'Piece not found in this office.');
  if (r.metal !== ctx.metal) throw badRequest('METAL_MISMATCH', `Reception ${r.reception_no} is ${r.metal}.`);
  if (r.party_id !== ctx.party_id) throw badRequest('PARTY_MISMATCH', `Reception ${r.reception_no} is from another supplier/customer.`);
  if (r.entry_type !== 'purchase') throw badRequest('INVENTORY_ONLY', `Reception ${r.reception_no} is inventory only; it is not bought.`);
  if (r.status === 'cancelled' || item.status === 'returned') throw badRequest('PIECE_RETURNED', `Piece ${item.line_no} was returned.`);
  const other = await tx.bullion_invoice_item.findFirst({
    where: { reception_item_id: item.id, bullion_invoice: { status: { not: 'cancelled' }, ...(ctx.invoiceId && { id: { not: ctx.invoiceId } }) } },
    select: { bullion_invoice: { select: { invoice_no: true } } },
  });
  if (other) throw badRequest('PIECE_INVOICED', `Piece ${item.line_no} of ${r.reception_no} is on invoice ${other.bullion_invoice.invoice_no}.`);
  return { item, reception: r, weights: pieceWeights(item, await latestLab(tx, item.id), l.value_source, l) };
}

async function saleStock(tx, ctx, l) {
  if (!l.inventory_id) throw badRequest('STOCK_REQUIRED', 'A sale metal line needs a stock record.');
  const stock = await tx.bullion_inventory.findUnique({ where: { id: l.inventory_id } });
  if (!stock || stock.location_id !== ctx.location_id) throw badRequest('BAD_REFERENCE', 'Stock not found in this office.');
  if (stock.metal !== ctx.metal) throw badRequest('METAL_MISMATCH', `Stock ${stock.stock_code} is ${stock.metal}.`);
  if (stock.owner_party_id) throw badRequest('NOT_COMPANY_STOCK', `Stock ${stock.stock_code} belongs to a supplier/customer.`);
  // Delivered pieces (B16) are still company stock and are sold from the delivery.
  if (!['in_stock', 'delivered'].includes(stock.status)) throw badRequest('STOCK_STATUS', `Stock ${stock.stock_code} is ${stock.status}.`);
  if (await tx.bullion_inventory_movement.count({ where: { inventory_id: stock.id, status: 'pending' } })) {
    throw badRequest('STOCK_NOT_COUNTED', `Stock ${stock.stock_code} is waiting for approval.`);
  }
  return { stock, weights: stockLineWeights(stock, l) };
}

/** The default rate per gram for the invoice: buy for a purchase, sell for a sale. */
async function defaultRate(tx, ctx) {
  if (ctx.rateCache !== undefined) return ctx.rateCache;
  ctx.rateCache = null;
  if (ctx.currency_code === ctx.officeCurrency) {
    const { rate } = await lookupMetalRate({ metal: ctx.metal, location_id: ctx.location_id, at: ctx.invoice_date, rate_session: ctx.rate_session }, tx);
    if (rate) {
      const perGram = ctx.invoice_type === 'purchase' ? rate.buy_per_gram : rate.sell_per_gram;
      ctx.rateCache = { metal_rate_id: rate.id, rate_per_g: s(D(perGram).toDecimalPlaces(8)) };
    }
  }
  return ctx.rateCache;
}

/** Turns the lines sent into rows to save, plus what each touches (piece or stock). */
async function buildLines(tx, ctx, lines, oldById = new Map()) {
  const rows = [];
  const seen = new Set();
  for (const l of lines) {
    const old = l.id ? oldById.get(l.id) : null;
    if (l.id && !old) throw badRequest('BAD_REFERENCE', `Line ${l.id} is not on this invoice.`);
    if (l.line_type === 'service') {
      rows.push({ data: { line_type: 'service', description: l.description, amount: s(money(l.amount, ctx.places)), value_source: null } });
      continue;
    }
    if (!ctx.metal) throw badRequest('NO_METAL', 'A fee-only invoice has only fee lines.');
    if (l.line_type !== ctx.metal) throw badRequest('METAL_MISMATCH', `This is a ${ctx.metal} invoice.`);
    const key = l.reception_item_id ? `p${l.reception_item_id}` : `s${l.inventory_id}`;
    if (seen.has(key)) throw badRequest('DUPLICATE_LINE', 'The same piece or stock is on two lines.');
    seen.add(key);

    const src = ctx.invoice_type === 'purchase' ? await purchasePiece(tx, ctx, l) : await saleStock(tx, ctx, l);
    let rate = { metal_rate_id: null, rate_per_g: null };
    if (ctx.pricing_type === 'unfixed') {
      if (l.rate_per_g != null) throw badRequest('RATE_ON_UNFIXED', 'An unfixed invoice gets its rate from fixing.');
    } else if (l.rate_per_g != null) {
      // A typed rate; it keeps the rate-table link only when it is the same as before.
      rate = { metal_rate_id: old && D(old.rate_per_g ?? -1).eq(l.rate_per_g) ? old.metal_rate_id : null, rate_per_g: l.rate_per_g };
    } else if (old?.rate_per_g != null) {
      rate = { metal_rate_id: old.metal_rate_id, rate_per_g: s(old.rate_per_g) }; // the rate stays when weights change
    } else {
      rate = await defaultRate(tx, ctx);
      if (!rate) throw badRequest('RATE_REQUIRED', `No ${ctx.metal} rate for this office and day in ${ctx.currency_code}; enter the rate.`);
    }
    const premium = l.premium_per_g ?? '0';
    const amount =
      ctx.pricing_type === 'fixed'
        ? s(money(D(src.weights.fine_weight_g).mul(D(rate.rate_per_g).plus(premium)).plus(l.other_charges ?? 0), ctx.places))
        : null;
    rows.push({
      data: {
        line_type: l.line_type,
        description: l.description ?? null,
        reception_item_id: l.reception_item_id ?? null,
        inventory_id: l.inventory_id ?? null,
        lab_report_id: null,
        ...src.weights,
        ...rate,
        premium_per_g: l.premium_per_g ?? null,
        other_charges: l.other_charges ?? null,
        amount,
      },
      item: src.item,
      reception: src.reception,
      stock: src.stock,
    });
  }
  return rows;
}

/** Header totals, commission and status from the lines. */
function totals(ctx, rows, header, agent) {
  const metal = rows.filter((r) => r.data.line_type !== 'service').map((r) => r.data);
  const fees = rows.filter((r) => r.data.line_type === 'service').reduce((t, r) => t.plus(r.data.amount), D(0));
  const fine = metal.reduce((t, r) => t.plus(r.fine_weight_g), D(0));
  const net = metal.reduce((t, r) => t.plus(r.net_weight_g ?? 0), D(0));
  const discount = money(header.discount_amount ?? 0, ctx.places);
  const other = money(header.other_charges ?? 0, ctx.places);

  let sub_total = null;
  let total_amount = null;
  if (ctx.pricing_type === 'fixed') {
    const metalValue = metal.reduce((t, r) => t.plus(r.amount), D(0));
    const sub = metal.length ? metalValue.plus(ctx.invoice_type === 'purchase' ? fees.neg() : fees) : fees;
    const total = sub.minus(discount).plus(other);
    if (total.lt(0)) throw badRequest('TOTAL_NEGATIVE', 'The invoice total cannot be below zero.');
    sub_total = s(money(sub, ctx.places));
    total_amount = s(money(total, ctx.places));
  }

  // Commission: per gram x net weight, plus the agent's per-invoice amount (same currency only).
  let commission_per_gram = header.commission_per_gram ?? null;
  let commission_amount = null;
  if (!agent && commission_per_gram != null) throw badRequest('NO_AGENT', 'This supplier/customer has no agent: link one in Suppliers & customers, or leave the commission empty.');
  if (agent) {
    const same = agent.commission_currency === ctx.currency_code;
    if (commission_per_gram == null && agent.commission_per_gram != null) {
      if (!same) throw badRequest('COMMISSION_RATE_REQUIRED', `The agent's commission is in ${agent.commission_currency}; enter the per-gram rate in ${ctx.currency_code}.`);
      commission_per_gram = s(agent.commission_per_gram);
    }
    const perInvoice = same && agent.commission_per_invoice != null ? D(agent.commission_per_invoice) : null;
    if (commission_per_gram != null || perInvoice) {
      commission_amount = s(money(D(commission_per_gram ?? 0).mul(net).plus(perInvoice ?? 0), ctx.places));
    }
  }

  const fixed = ctx.pricing_type === 'fixed';
  return {
    total_fine_weight_g: metal.length ? s(fine) : null,
    sub_total,
    discount_amount: s(discount),
    other_charges: s(other),
    total_amount,
    commission_per_gram,
    commission_amount,
    status: fixed ? 'final' : 'provisional',
    fixing_status: fixed || !metal.length ? null : 'unfixed',
    fixed_weight_g: fixed ? null : '0',
    metal_settled_weight_g: fixed ? null : '0',
  };
}

// ---------------------------------------------------------------------------------------------
// Valuation (see valuation.js)

/** The provisional rate to use: typed, else the default rate at `ctx.invoice_date`. */
async function provisionalRate(tx, ctx, typed) {
  if (typed != null) return { rate: typed, metal_rate_id: null };
  const d = await defaultRate(tx, ctx);
  if (!d) throw badRequest('RATE_REQUIRED', `No ${ctx.metal} rate for this office and day in ${ctx.currency_code}; enter the provisional rate.`);
  return { rate: d.rate_per_g, metal_rate_id: d.metal_rate_id };
}

// ---------------------------------------------------------------------------------------------
// Effects on pieces, receptions and stock

/** Gives the pieces of a purchase their stock cost again after a rule change (npm run recost). */
export async function recostPieces(tx, user, invoiceId) {
  const inv = await tx.bullion_invoice.findUnique({ where: { id: invoiceId } });
  if (!inv || inv.invoice_type !== 'purchase' || inv.status === 'cancelled' || !inv.metal) return;
  if (inv.pricing_type === 'unfixed') return recomputeInvoice(tx, user, invoiceId, 'recost', { check: false });
  const lines = await tx.bullion_invoice_item.findMany({ where: { invoice_id: invoiceId, reception_item_id: { not: null } }, orderBy: { line_no: 'asc' } });
  if (!lines.length || lines.some((l) => l.amount == null)) return;
  const costs = spreadHeaderCost(lines.map((l) => D(l.amount)), inv, await placesOf(tx, inv.currency_code));
  for (const [i, l] of lines.entries()) {
    await tx.bullion_inventory.updateMany({ where: { reception_item_id: l.reception_item_id, item_type: { not: 'sample' } }, data: { cost_amount: s(costs[i]), cost_currency_code: inv.currency_code } });
  }
}

const MONEY_FIELDS = ['sub_total', 'discount_amount', 'other_charges', 'total_amount', 'commission_amount', 'provisional_amount', 'margin_amount', 'payment_limit_amount'];

/** True when an invoice holds an amount with more decimals than its currency keeps (saved before money followed the Decimals). */
export async function invoiceHasExtraDecimals(tx, invoiceId) {
  const inv = await tx.bullion_invoice.findUnique({ where: { id: invoiceId } });
  if (!inv) return false;
  const places = await placesOf(tx, inv.currency_code);
  const extra = (v) => v != null && hasExtraDecimals(v, places);
  if (MONEY_FIELDS.some((f) => extra(inv[f]))) return true;
  // A bar's own "other charges" are kept as typed (the line amount is rounded after adding them), so they are not looked at.
  const items = await tx.bullion_invoice_item.findMany({ where: { invoice_id: invoiceId }, select: { amount: true } });
  if (items.some((l) => extra(l.amount))) return true;
  const allocs = await tx.bullion_fixing_allocation.findMany({ where: { invoice_id: invoiceId }, select: { amount: true } });
  return allocs.some((a) => extra(a.amount));
}

/**
 * Rounds the money of an invoice saved before money followed its currency's Decimals (npm run recost): fees, line
 * amounts (a bar's own charges are used as typed, like a new invoice does), discount, other charges, commission, totals; an unfixed invoice is recalculated from its
 * fixings (fix those first). Stock costs, the amount paid and the ledger follow. Payments and swap charges are not
 * touched. Returns false when nothing needed rounding.
 */
export async function roundInvoiceMoney(tx, user, invoiceId) {
  if (!(await invoiceHasExtraDecimals(tx, invoiceId))) return false;
  const inv = await tx.bullion_invoice.findUnique({ where: { id: invoiceId } });
  if (inv.status === 'cancelled') return false;
  const places = await placesOf(tx, inv.currency_code);
  const r = (v) => (v == null ? null : s(money(v, places)));
  const fixed = inv.pricing_type === 'fixed';
  const before = await tx.bullion_invoice_item.findMany({ where: { invoice_id: invoiceId }, orderBy: { line_no: 'asc' } });
  for (const l of before) {
    const amount = l.line_type === 'service' ? r(l.amount) : fixed ? r(D(l.fine_weight_g).mul(D(l.rate_per_g ?? 0).plus(l.premium_per_g ?? 0)).plus(l.other_charges ?? 0)) : null;
    if (amount !== s(l.amount)) await tx.bullion_invoice_item.update({ where: { id: l.id }, data: { amount, updated_at: new Date() } });
  }
  const lines = await tx.bullion_invoice_item.findMany({ where: { invoice_id: invoiceId } });
  const metal = lines.filter((l) => l.line_type !== 'service');
  const fees = lines.filter((l) => l.line_type === 'service').reduce((t, l) => t.plus(l.amount ?? 0), D(0));
  const discount = money(inv.discount_amount ?? 0, places);
  const other = money(inv.other_charges ?? 0, places);
  const data = { discount_amount: s(discount), other_charges: s(other), updated_at: new Date(), updated_by: user.id };
  if (inv.commission_amount != null) {
    const agent = inv.agent_id ? await tx.agent.findUnique({ where: { id: inv.agent_id } }) : null;
    const net = metal.reduce((t, l) => t.plus(l.net_weight_g ?? 0), D(0));
    const perInvoice = agent && agent.commission_currency === inv.currency_code && agent.commission_per_invoice != null ? D(agent.commission_per_invoice) : D(0);
    data.commission_amount = s(money(D(inv.commission_per_gram ?? 0).mul(net).plus(perInvoice), places));
  }
  if (fixed) {
    const value = metal.reduce((t, l) => t.plus(l.amount ?? 0), D(0));
    const sub = metal.length ? value.plus(inv.invoice_type === 'purchase' ? fees.neg() : fees) : fees;
    data.sub_total = s(money(sub, places));
    data.total_amount = s(money(sub.minus(discount).plus(other), places));
  }
  await tx.bullion_invoice.update({ where: { id: invoiceId }, data });
  if (fixed) {
    await recostPieces(tx, user, invoiceId);
    await refreshInvoicePayment(tx, invoiceId);
    await postSource(tx, user, 'invoice', invoiceId);
  } else {
    await recomputeInvoice(tx, user, invoiceId, 'rounded to the currency decimals', { check: false });
  }
  await writeAudit(tx, { userId: user.id, action: 'round_money', tableName: TABLE, recordId: invoiceId, changes: { total_amount: { from: s(inv.total_amount), to: fixed ? data.total_amount : null } } });
  return true;
}

async function applyEffects(tx, invoice, saved, user) {
  const now = new Date();
  const receptions = new Set();
  // Stock cost of a purchase: the line amounts plus the header's other charges less its discount (spread over the pieces).
  const costOf = new Map();
  const pieces = saved.filter(({ row }) => row.item);
  if (invoice.invoice_type === 'purchase' && pieces.length && pieces.every(({ line }) => line.amount != null)) {
    const adjusted = spreadHeaderCost(pieces.map(({ line }) => D(line.amount)), invoice, await placesOf(tx, invoice.currency_code));
    pieces.forEach(({ line }, i) => costOf.set(line.id, s(adjusted[i])));
  }
  for (const { row, line } of saved) {
    if (row.item) {
      await tx.bullion_reception_item.update({ where: { id: row.item.id }, data: { status: 'invoiced', updated_at: now, updated_by: user.id } });
      // Stock cost comes from the purchase invoice (unfixed: from fixing, A6).
      await tx.bullion_inventory.updateMany({
        where: { reception_item_id: row.item.id, item_type: { not: 'sample' } },
        data: { cost_amount: costOf.get(line.id) ?? line.amount, cost_currency_code: line.amount ? invoice.currency_code : null, updated_at: now, updated_by: user.id },
      });
      receptions.add(row.reception.id);
    }
    if (row.stock) {
      await tx.bullion_inventory.update({ where: { id: row.stock.id }, data: { status: 'sold', updated_at: now, updated_by: user.id } });
      await tx.bullion_inventory_movement.create({
        data: {
          inventory_id: row.stock.id,
          movement_type: 'sale_out',
          from_location_id: invoice.location_id,
          invoice_item_id: line.id,
          weight_g: row.stock.net_weight_g,
          moved_at: invoice.invoice_date,
          status: 'completed',
          approved_by: user.id,
          approved_at: now,
          created_by: user.id,
          updated_by: user.id,
        },
      });
    }
  }
  for (const id of receptions) {
    const open = await tx.bullion_reception_item.count({ where: { reception_id: id, status: { notIn: ['invoiced', 'returned'] } } });
    if (!open) await tx.bullion_reception.update({ where: { id }, data: { status: 'invoiced', updated_at: now, updated_by: user.id } });
  }
}

/**
 * Undoes the lines' effects. Editing (history false) removes the sale movements; cancelling
 * (history true) adds a sale_return so the stock history stays complete.
 */
async function revertEffects(tx, invoice, lines, user, { history }) {
  const now = new Date();
  const receptions = new Set();
  for (const line of lines) {
    if (line.reception_item_id) {
      const item = await tx.bullion_reception_item.findUnique({ where: { id: line.reception_item_id }, include: { bullion_reception: true } });
      if (item.status !== 'invoiced') continue;
      const lab = await latestLab(tx, item.id);
      const back = await tx.bullion_reception_item.update({ where: { id: item.id }, data: { status: lab ? 'tested' : 'received', updated_at: now, updated_by: user.id } });
      await tx.bullion_inventory.updateMany({ where: { reception_item_id: item.id }, data: { cost_amount: null, cost_currency_code: null } });
      await syncStock(tx, item.bullion_reception, back, user);
      receptions.add(item.bullion_reception);
    }
    if (line.inventory_id && invoice.invoice_type === 'sale') {
      const stock = await tx.bullion_inventory.findUnique({ where: { id: line.inventory_id } });
      if (stock.status !== 'sold') continue;
      if (history) {
        await tx.bullion_inventory_movement.create({
          data: {
            inventory_id: stock.id,
            movement_type: 'sale_return',
            to_location_id: invoice.location_id,
            invoice_item_id: line.id,
            weight_g: stock.net_weight_g,
            moved_at: now,
            status: 'completed',
            approved_by: user.id,
            approved_at: now,
            created_by: user.id,
            updated_by: user.id,
          },
        });
      } else {
        await tx.bullion_inventory_movement.deleteMany({ where: { invoice_item_id: line.id, movement_type: 'sale_out' } });
      }
      await tx.bullion_inventory.update({ where: { id: stock.id }, data: { status: await releasedStatus(tx, stock.id), updated_at: now, updated_by: user.id } });
    }
  }
  for (const r of receptions) {
    if (r.status === 'invoiced') await tx.bullion_reception.update({ where: { id: r.id }, data: { status: 'received' } });
    await refreshStatus(tx, r.id, user);
  }
}

// ---------------------------------------------------------------------------------------------
// Saving

async function context(tx, base, header) {
  const office = await tx.location.findUnique({ where: { id: base.location_id }, select: { currency_code: true, is_active: true } });
  const currency_code = header.currency_code ?? base.currency_code ?? office.currency_code;
  await assertCurrency(tx, currency_code);
  const invoice_date = header.invoice_date ?? base.invoice_date ?? new Date();
  if (header.due_date && header.due_date < invoice_date) throw badRequest('DUE_BEFORE_INVOICE', 'The due date cannot be before the invoice date.');
  return { ...base, currency_code, places: await placesOf(tx, currency_code), invoice_date, officeCurrency: office.currency_code, party_id: header.party_id, rate_session: header.rate_session };
}

async function saveLines(tx, invoice, rows, user) {
  const saved = [];
  let n = 0;
  for (const row of rows) {
    const line = await tx.bullion_invoice_item.create({
      data: { ...row.data, invoice_id: invoice.id, line_no: ++n, created_by: user.id, updated_by: user.id },
    });
    saved.push({ row, line });
  }
  await applyEffects(tx, invoice, saved, user);
}

/** The invoice's reception when all its pieces come from one; null when they come from several (B3.1). */
function receptionOf(rows) {
  const ids = [...new Set(rows.filter((r) => r.reception).map((r) => r.reception.id))];
  return ids.length === 1 ? ids[0] : null;
}

const SWAP_FIELDS = ['swap_basis', 'swap_pct', 'swap_free_days', 'swap_rate_session'];
/** Swap terms typed on the request (undefined = not sent; swap_pct null = no swap). */
const swapTyped = (h) => Object.fromEntries(SWAP_FIELDS.filter((f) => h[f] !== undefined).map((f) => [f, h[f]]));
function noSwapTerms(h) {
  if (Object.keys(swapTyped(h)).length) throw badRequest('FIXED_NO_SWAP', 'Swap terms are for unfixed invoices.');
}

const headerData = ({ invoice_date, due_date, party_id, agent_id, remarks, lab_engagement }) => ({
  invoice_date,
  ...(lab_engagement !== undefined && { lab_engagement }),
  due_date: due_date ?? null,
  party_id,
  agent_id: agent_id ?? null,
  remarks: remarks ?? null,
});

/**
 * The weight type a rate was typed for (the base of a fixed invoice, the provisional rate of an unfixed one), like a
 * price fixing: the grams and the typed rate are copied, so a later change to the weight type changes nothing. The
 * typed rate over the grams must be a rate per gram that is on the invoice. No weight type → all three empty.
 */
async function rateQuote(tx, header, lines, pricing, before = null) {
  // An unfixed invoice saved without a rate keeps the rate it has, so it keeps the weight type of that rate.
  if (before && pricing === 'unfixed' && header.weight_type_id === undefined && header.provisional_rate_per_g == null) {
    return { weight_type_id: before.weight_type_id, rate_weight_g: s(before.rate_weight_g), rate_typed: s(before.rate_typed) };
  }
  if (!header.weight_type_id) return { weight_type_id: null, rate_weight_g: null, rate_typed: null };
  if (header.rate_typed == null) throw badRequest('RATE_TYPED_REQUIRED', 'Enter the rate for the weight type.');
  const w = await tx.weight_type.findUnique({ where: { id: header.weight_type_id } });
  if (!w) throw badRequest('BAD_REFERENCE', 'Weight type not found.');
  const same = before?.weight_type_id === w.id && before.rate_typed != null && D(before.rate_typed).eq(header.rate_typed);
  if (!w.is_active && !same) throw badRequest('WEIGHT_TYPE_INACTIVE', `Weight type ${w.name} is not active.`);
  const grams = same ? before.rate_weight_g : w.weight_g;
  const perGram = D(header.rate_typed).div(grams).toDecimalPlaces(8);
  const rates = (pricing === 'unfixed' ? [header.provisional_rate_per_g] : (lines ?? []).filter((l) => l.line_type !== 'service').map((l) => l.rate_per_g)).filter((r) => r != null);
  if (rates.length && !rates.some((r) => D(r).eq(perGram))) {
    throw badRequest('RATE_MISMATCH', `${header.rate_typed} for ${w.name} is ${perGram} per gram, which is not the rate on the invoice.`);
  }
  return { weight_type_id: w.id, rate_weight_g: s(grams), rate_typed: s(D(header.rate_typed)) };
}

/** A reception for bars read from files on the purchase invoice screen: counted at once, files come after. */
export async function createReception(user, { location_id: requested, metal, party_id, bars }) {
  const id = await prisma.$transaction(async (tx) => {
    const location_id = officeForNew(user, MODULE, requested);
    const office = await tx.location.findUnique({ where: { id: location_id }, select: { is_active: true } });
    if (!office?.is_active) throw badRequest('OFFICE_INACTIVE', 'This office is not active.');
    await checkParty(tx, party_id, 'purchase');
    return createForInvoice(tx, user, {
      location_id,
      metal,
      entry_type: 'purchase',
      party_id,
      remarks: 'Created from the purchase invoice screen.',
      items: bars.map((b) => ({ item_type: 'bar', declared_gross_weight_g: b.weight_g, declared_karat: b.karat })),
    });
  });
  return prisma.bullion_reception.findUnique({ where: { id }, select: { id: true, reception_no: true } });
}

export async function create(user, body) {
  const { lines: typedLines, new_bars: newBars, location_id: requested, ...header } = body;
  let created = null;
  const id = await prisma.$transaction(async (tx) => {
    let lines = typedLines;
    const location_id = officeForNew(user, MODULE, requested);
    const office = await tx.location.findUnique({ where: { id: location_id }, select: { is_active: true } });
    if (!office?.is_active) throw badRequest('OFFICE_INACTIVE', 'This office is not active.');
    if (!header.metal && header.pricing_type === 'unfixed') throw badRequest('NO_METAL', 'A fee-only invoice is fixed price.');
    if (header.pricing_type === 'fixed' && (header.margin_pct != null || header.provisional_rate_per_g != null)) {
      throw badRequest('FIXED_NO_MARGIN', 'Margin and provisional rate are for unfixed invoices.');
    }
    if (header.pricing_type === 'fixed') noSwapTerms(header);
    await checkParty(tx, header.party_id, header.invoice_type);
    header.agent_id = await agentOfParty(tx, header.party_id); // a sent agent_id is ignored
    const agent = await loadAgent(tx, header.agent_id, true);
    const ctx = await context(tx, { location_id, invoice_type: header.invoice_type, metal: header.metal ?? null, pricing_type: header.pricing_type }, header);

    if (newBars?.length) {
      if (header.invoice_type !== 'purchase' || !ctx.metal) throw badRequest('NEW_BARS_PURCHASE_ONLY', 'New bars are for a purchase of gold or silver.');
      // The reception of these bars is made now, in the same transaction, and counted at once.
      const receptionId = await createForInvoice(tx, user, {
        location_id,
        metal: ctx.metal,
        entry_type: 'purchase',
        party_id: header.party_id,
        received_at: ctx.invoice_date,
        remarks: 'Created with the purchase invoice.',
        items: newBars.map((b) => ({ item_type: 'bar', declared_gross_weight_g: b.weight_g, declared_karat: b.karat })),
      });
      const items = await tx.bullion_reception_item.findMany({ where: { reception_id: receptionId }, orderBy: { line_no: 'asc' }, select: { id: true } });
      created = await tx.bullion_reception.findUnique({ where: { id: receptionId }, select: { id: true, reception_no: true } });
      lines = [
        ...lines,
        ...newBars.map((b, i) => ({
          line_type: ctx.metal,
          reception_item_id: items[i].id,
          value_source: b.value_source ?? 'declared',
          rate_per_g: b.rate_per_g ?? null,
          premium_per_g: b.premium_per_g ?? null,
          other_charges: b.other_charges ?? null,
        })),
      ];
    }

    const rows = await buildLines(tx, ctx, lines);
    const quote = await rateQuote(tx, header, lines, header.pricing_type);
    const invoice = await tx.bullion_invoice.create({
      data: {
        invoice_no: await nextDocNo(tx, { docType: header.invoice_type === 'purchase' ? 'PI' : 'SI', locationId: location_id, at: ctx.invoice_date }),
        invoice_type: header.invoice_type,
        metal: ctx.metal,
        pricing_type: header.pricing_type,
        location_id,
        currency_code: ctx.currency_code,
        reception_id: receptionOf(rows),
        ...headerData({ ...header, invoice_date: ctx.invoice_date }),
        ...totals(ctx, rows, header, agent),
        ...quote,
        ...(header.pricing_type === 'unfixed' &&
          (await swapTerms(tx, { party_id: header.party_id, metal: ctx.metal, location_id, invoice_type: header.invoice_type, at: ctx.invoice_date }, swapTyped(header)))),
        created_by: user.id,
        updated_by: user.id,
      },
    });
    await saveLines(tx, invoice, rows, user);
    if (header.pricing_type === 'unfixed') {
      const p = await provisionalRate(tx, ctx, header.provisional_rate_per_g);
      await saveValuation(tx, user, invoice.id, { rate: p.rate, metal_rate_id: p.metal_rate_id, marginPct: header.margin_pct });
      await autoAllocateInvoice(tx, user, invoice.id); // open fixings of the party, oldest first
    }
    await postSource(tx, user, 'invoice', invoice.id);
    await writeAudit(tx, {
      userId: user.id,
      action: 'create',
      tableName: TABLE,
      recordId: invoice.id,
      changes: { invoice_no: invoice.invoice_no, total_amount: invoice.total_amount, lines: rows.length, ...(created && { new_reception: created.reception_no }) },
    });
    return invoice.id;
  });
  const invoice = await get(user, id);
  return created ? { ...invoice, created_reception: created } : invoice;
}

/** Replaces header and lines. Used directly and when a paid invoice's edit is approved. */
async function applyUpdate(tx, user, id, header) {
  const before = await tx.bullion_invoice.findUnique({ where: { id } });
  if (before.status === 'cancelled') throw badRequest('INVOICE_CANCELLED', 'This invoice is cancelled.');
  if (header.party_id !== before.party_id) await checkParty(tx, header.party_id, before.invoice_type);
  const fixedGrams = D(before.fixed_weight_g ?? 0);
  const newCurrency = header.currency_code ?? before.currency_code;
  if (fixedGrams.gt(0) && (header.party_id !== before.party_id || newCurrency !== before.currency_code)) {
    throw badRequest('INVOICE_FIXED', 'Fixings are allocated to this invoice; remove them before changing the supplier/customer or currency.');
  }
  // A new supplier/customer brings its own agent; otherwise the invoice keeps the agent it has.
  header.agent_id = header.party_id !== before.party_id ? await agentOfParty(tx, header.party_id) : before.agent_id;
  const agent = await loadAgent(tx, header.agent_id, header.agent_id !== before.agent_id);
  const ctx = await context(tx, { ...before, invoiceId: id }, header);

  const old = await tx.bullion_invoice_item.findMany({ where: { invoice_id: id } });
  await revertEffects(tx, before, old, user, { history: false });
  await tx.bullion_invoice_item.deleteMany({ where: { invoice_id: id } });
  const rows = await buildLines(tx, ctx, header.lines, new Map(old.map((l) => [l.id, l])));
  const next = {
    currency_code: ctx.currency_code,
    reception_id: receptionOf(rows),
    ...headerData({ ...header, invoice_date: ctx.invoice_date }),
    ...totals(ctx, rows, header, agent),
    ...(await rateQuote(tx, header, header.lines, before.pricing_type, before)),
  };
  if (before.pricing_type === 'unfixed') {
    // Fixing (A6) owns these; an edit keeps them.
    next.fixed_weight_g = s(before.fixed_weight_g);
    next.metal_settled_weight_g = s(before.metal_settled_weight_g);
    next.fixing_status = before.fixing_status ?? next.fixing_status;
    next.status = before.status;
    Object.assign(next, swapTyped(header)); // changed swap terms count from the next charge
  }
  if (before.pricing_type === 'fixed' && (header.margin_pct != null || header.provisional_rate_per_g != null)) {
    throw badRequest('FIXED_NO_MARGIN', 'Margin and provisional rate are for unfixed invoices.');
  }
  if (before.pricing_type === 'fixed') noSwapTerms(header);
  const invoice = await tx.bullion_invoice.update({ where: { id }, data: { ...next, updated_at: new Date(), updated_by: user.id } });
  await saveLines(tx, invoice, rows, user);
  if (before.pricing_type === 'unfixed') {
    // Weights and premium may have changed: fixed money and valuation follow.
    await tx.bullion_invoice.update({
      where: { id },
      data: {
        provisional_rate_per_g: header.provisional_rate_per_g ?? s(before.provisional_rate_per_g),
        margin_pct: header.margin_pct ?? s(before.margin_pct),
      },
    });
    await recomputeInvoice(tx, user, id, 'invoice edited');
  } else {
    await refreshInvoicePayment(tx, id); // the total may have changed
  }
  await postSource(tx, user, 'invoice', id);
  await writeAudit(tx, { userId: user.id, action: 'update', tableName: TABLE, recordId: id, changes: { ...diff(before, next), lines: rows.length } });
}

class DryRun extends Error {}

async function editable(db, user, id) {
  const inv = await db.bullion_invoice.findUnique({ where: { id } });
  if (!inv) throw notFound('Invoice not found.');
  assertOfficeAccess(user, MODULE, inv.location_id, 'Invoice');
  if (inv.status === 'cancelled') throw badRequest('INVOICE_CANCELLED', 'This invoice is cancelled.');
  if (await openApproval(db, id)) throw conflict('APPROVAL_OPEN', 'This invoice is waiting for approval.');
  return inv;
}

/** Returns { invoice, pending }: pending when the edit waits for Finance approval. */
export async function update(user, id, header) {
  const inv = await editable(prisma, user, id);
  if (D(inv.paid_amount).gt(0)) {
    // Check the edit fully first (then roll it back), so the approver gets a valid change.
    await prisma
      .$transaction(async (tx) => {
        await applyUpdate(tx, user, id, header);
        throw new DryRun();
      })
      .catch((e) => {
        if (!(e instanceof DryRun)) throw e;
      });
    const request = await prisma.$transaction(async (tx) => {
      await editable(tx, user, id);
      return requestApproval(tx, user, {
        module: MODULE,
        tableName: TABLE,
        recordId: id,
        action: 'update',
        proposedChanges: JSON.parse(JSON.stringify(header)),
        locationId: inv.location_id,
        area: AREAS.MONEY,
      });
    });
    if (request) return { invoice: await get(user, id), pending: true };
  }
  await prisma.$transaction(async (tx) => {
    await editable(tx, user, id);
    await applyUpdate(tx, user, id, header);
  });
  return { invoice: await get(user, id), pending: false };
}

async function cancelEffects(tx, id, user, reason) {
  const inv = await tx.bullion_invoice.findUnique({ where: { id } });
  if (inv.status === 'cancelled') return;
  const lines = await tx.bullion_invoice_item.findMany({ where: { invoice_id: id } });
  await revertEffects(tx, inv, lines, user, { history: true });
  await releaseInvoice(tx, user, id);
  await releaseInvoicePayments(tx, user, id);
  await tx.bullion_invoice.update({ where: { id }, data: { status: 'cancelled', updated_at: new Date(), updated_by: user.id } });
  await cancelInvoiceSwap(tx, user, id);
  await postSource(tx, user, 'invoice', id); // removes its rows
  await writeAudit(tx, { userId: user.id, action: 'cancel', tableName: TABLE, recordId: id, changes: { reason } });
}

/** Cancelling needs Finance approval unless Finance or Admin cancels. */
export async function cancel(user, id, { reason }) {
  const pending = await prisma.$transaction(async (tx) => {
    const inv = await editable(tx, user, id);
    const request = await requestApproval(tx, user, {
      module: MODULE,
      tableName: TABLE,
      recordId: id,
      action: 'cancel',
      proposedChanges: { reason },
      locationId: inv.location_id,
      area: AREAS.MONEY,
    });
    if (!request) await cancelEffects(tx, id, user, reason);
    return Boolean(request);
  });
  return { invoice: await get(user, id), pending };
}

/** A new provisional rate and/or margin % for an unfixed invoice. No approval. */
export async function revalue(user, id, { provisional_rate_per_g, margin_pct, rate_session, remarks, weight_type_id, rate_typed }) {
  await prisma.$transaction(async (tx) => {
    const inv = await editable(tx, user, id);
    if (inv.pricing_type !== 'unfixed') throw badRequest('NOT_UNFIXED', 'Only an unfixed invoice is valued.');
    if (inv.fixing_status === 'fixed') throw badRequest('FULLY_FIXED', 'This invoice is fully fixed.');
    const office = await tx.location.findUnique({ where: { id: inv.location_id }, select: { currency_code: true } });
    const ctx = { ...inv, invoice_date: new Date(), officeCurrency: office.currency_code, rate_session };
    const p = await provisionalRate(tx, ctx, provisional_rate_per_g);
    const marginPct = margin_pct ?? s(inv.margin_pct);
    await saveValuation(tx, user, id, { rate: p.rate, metal_rate_id: p.metal_rate_id, marginPct, remarks });
    // The new rate was typed for this weight type, or for a gram: the old weight type no longer describes it.
    await tx.bullion_invoice.update({ where: { id }, data: await rateQuote(tx, { weight_type_id, rate_typed, provisional_rate_per_g: s(p.rate) }, [], 'unfixed', inv) });
    await writeAudit(tx, {
      userId: user.id,
      action: 'revalue',
      tableName: TABLE,
      recordId: id,
      changes: diff({ provisional_rate_per_g: s(inv.provisional_rate_per_g), margin_pct: s(inv.margin_pct) }, { provisional_rate_per_g: s(p.rate), margin_pct: marginPct }),
    });
  });
  return get(user, id);
}

/**
 * Daily automatic revaluation (job): every open unfixed invoice gets the latest rate of its
 * office (same rule as a new invoice, latest earlier rate when the day has none) and keeps its
 * margin. Invoices in another currency than the office keep their typed rate.
 */
export async function autoRevalue(actor, at = new Date()) {
  const invoices = await prisma.bullion_invoice.findMany({
    where: { pricing_type: 'unfixed', status: { not: 'cancelled' }, fixing_status: { in: ['unfixed', 'partly_fixed'] } },
    select: { id: true },
    orderBy: { id: 'asc' },
  });
  let revalued = 0;
  for (const { id } of invoices) {
    await prisma.$transaction(async (tx) => {
      const inv = await tx.bullion_invoice.findUnique({ where: { id } });
      const office = await tx.location.findUnique({ where: { id: inv.location_id }, select: { currency_code: true } });
      if (office.currency_code !== inv.currency_code) return;
      const { rate } = await lookupMetalRate({ metal: inv.metal, location_id: inv.location_id, at, fallbackToLatest: true }, tx);
      if (!rate) return;
      const perGram = s(D(inv.invoice_type === 'purchase' ? rate.buy_per_gram : rate.sell_per_gram).toDecimalPlaces(8));
      const before = await tx.bullion_invoice_valuation.count({ where: { invoice_id: id } });
      await saveValuation(tx, actor, id, { rate: perGram, metal_rate_id: rate.id, marginPct: s(inv.margin_pct), remarks: 'daily revaluation' });
      if ((await tx.bullion_invoice_valuation.count({ where: { invoice_id: id } })) > before) {
        revalued += 1;
        if (inv.weight_type_id) await tx.bullion_invoice.update({ where: { id }, data: { weight_type_id: null, rate_weight_g: null, rate_typed: null } }); // a new day's rate, no longer typed for it
      }
    });
  }
  return { revalued };
}

/** Valuation history, newest first. */
export async function valuations(user, id) {
  const inv = await prisma.bullion_invoice.findUnique({ where: { id }, select: { location_id: true } });
  if (!inv) throw notFound('Invoice not found.');
  assertOfficeAccess(user, MODULE, inv.location_id, 'Invoice');
  return prisma.bullion_invoice_valuation.findMany({
    where: { invoice_id: id },
    orderBy: [{ valued_at: 'desc' }, { id: 'desc' }],
    select: {
      id: true,
      valued_at: true,
      metal_rate_id: true,
      provisional_rate_per_g: true,
      unfixed_weight_g: true,
      margin_pct: true,
      provisional_amount: true,
      margin_amount: true,
      payment_limit_amount: true,
      remarks: true,
      user_bullion_invoice_valuation_created_byTouser: { select: { id: true, first_name: true, last_name: true } },
    },
  }).then((rows) => rows.map(({ user_bullion_invoice_valuation_created_byTouser: by, ...r }) => ({ ...r, valued_by: by })));
}

registerApprovalHandler(TABLE, {
  approve: async (tx, request, actor) => {
    if (request.action === 'cancel') return cancelEffects(tx, request.record_id, actor, request.proposed_changes?.reason);
    if (request.action === 'update') return applyUpdate(tx, actor, request.record_id, updateBody.parse(request.proposed_changes));
  },
  // reject / return / cancel: the invoice stays as it is, so re-opening the decision changes nothing on it.
  reopen: async () => {},
});

registerAttachable(TABLE, async (db, recordId, user) => {
  const inv = await db.bullion_invoice.findUnique({ where: { id: recordId }, select: { location_id: true, status: true } });
  const scope = officeWhere(user, MODULE);
  const visible = inv && can(user, PERMISSIONS.BULLION_INVOICE_VIEW, MODULE) && (!('location_id' in scope) || scope.location_id === inv.location_id);
  if (!visible) return { canView: false };
  return { canView: true, canEdit: can(user, PERMISSIONS.BULLION_INVOICE_MANAGE, MODULE) && inv.status !== 'cancelled' };
});

// ---------------------------------------------------------------------------------------------
// Reading

const lineSelect = {
  id: true,
  line_no: true,
  line_type: true,
  description: true,
  value_source: true,
  gross_weight_g: true,
  net_weight_g: true,
  fine_weight_g: true,
  purity_pct: true,
  metal_rate_id: true,
  rate_per_g: true,
  premium_per_g: true,
  other_charges: true,
  amount: true,
  reception_item_id: true,
  inventory_id: true,
  bullion_reception_item: { select: { line_no: true, item_type: true, bullion_reception: { select: { reception_no: true } } } },
  bullion_lab_report: { select: { id: true, report_no: true } },
  bullion_inventory: { select: { stock_code: true, item_type: true } },
};

const select = {
  id: true,
  invoice_no: true,
  ledger_ref: true,
  invoice_type: true,
  metal: true,
  pricing_type: true,
  lab_engagement: true,
  report_sent_at: true,
  user_bullion_invoice_report_sent_byTouser: { select: { id: true, first_name: true, last_name: true } },
  invoice_date: true,
  due_date: true,
  currency_code: true,
  total_fine_weight_g: true,
  fixed_weight_g: true,
  metal_settled_weight_g: true,
  fixing_status: true,
  sub_total: true,
  discount_amount: true,
  other_charges: true,
  total_amount: true,
  commission_per_gram: true,
  commission_amount: true,
  provisional_rate_per_g: true,
  weight_type_id: true,
  rate_weight_g: true,
  rate_typed: true,
  weight_type: { select: { id: true, name: true } },
  margin_pct: true,
  provisional_amount: true,
  margin_amount: true,
  payment_limit_amount: true,
  swap_amount: true,
  swap_basis: true,
  swap_pct: true,
  swap_free_days: true,
  swap_rate_session: true,
  status: true,
  paid_amount: true,
  payment_status: true,
  remarks: true,
  created_at: true,
  updated_at: true,
  location: { select: { id: true, code: true, name: true } },
  party: { select: { id: true, party_code: true, name: true } },
  agent: { select: { id: true, agent_code: true, name: true } },
  bullion_reception: { select: { id: true, reception_no: true } },
};

function presentLine({ bullion_reception_item: piece, bullion_lab_report: lab, bullion_inventory: stock, ...l }) {
  return {
    ...l,
    piece: piece ? { reception_no: piece.bullion_reception.reception_no, line_no: piece.line_no, item_type: piece.item_type } : null,
    lab_report: lab,
    stock,
  };
}

function present({ bullion_reception: reception, bullion_invoice_item: lines, user_bullion_invoice_report_sent_byTouser: report_sent_by, ...row }) {
  return { ...row, reception, report_sent_by: report_sent_by ?? null, ...(lines && { lines: lines.map(presentLine) }) };
}

export async function get(user, id) {
  const row = await prisma.bullion_invoice.findUnique({
    where: { id },
    select: { ...select, bullion_invoice_item: { select: lineSelect, orderBy: { line_no: 'asc' } } },
  });
  if (!row) throw notFound('Invoice not found.');
  assertOfficeAccess(user, MODULE, row.location.id, 'Invoice');
  return { ...present(row), approval_request: await openApproval(prisma, id) };
}

export async function list(user, q) {
  const { search, from, to, page, page_size, ...filters } = q;
  const where = {
    AND: [
      officeWhere(user, MODULE),
      ...Object.entries(filters)
        .filter(([k, v]) => v != null && k !== 'reception_id')
        .map(([k, v]) => ({ [k]: v })),
      // An invoice can take pieces from several receptions: match through its lines too.
      filters.reception_id
        ? { OR: [{ reception_id: filters.reception_id }, { bullion_invoice_item: { some: { bullion_reception_item: { reception_id: filters.reception_id } } } }] }
        : {},
      from || to ? { invoice_date: { ...(from && { gte: from }), ...(to && { lte: to }) } } : {},
      search
        ? { OR: [{ invoice_no: { contains: search, mode: 'insensitive' } }, { ledger_ref: { contains: search, mode: 'insensitive' } }, { party: { name: { contains: search, mode: 'insensitive' } } }] }
        : {},
    ],
  };
  const [total, rows] = await prisma.$transaction([
    prisma.bullion_invoice.count({ where }),
    prisma.bullion_invoice.findMany({ where, select, orderBy: [{ invoice_date: 'desc' }, { id: 'desc' }], skip: (page - 1) * page_size, take: page_size }),
  ]);
  return { total, page, page_size, data: rows.map(present) };
}

// ---------------------------------------------------------------------------------------------
// Settlement on the lab result (B3.1, from the Gold Settlement Ledger)
//
// A fixed-price purchase with engagement is paid provisionally on the agreed carat. Once the lab
// has tested the bars, each line is valued again on the report that counts: lab fine weight x
// (rate + premium) + other charges. Relicat = lab amount - provisional amount: positive, we owe
// the supplier; negative, the supplier owes us. Settling switches the lines to the lab values
// through the normal edit (so a paid invoice's edit waits for Finance approval).

async function settlementOf(db, inv, lines) {
  const places = await placesOf(db, inv.currency_code);
  const applies = inv.invoice_type === 'purchase' && inv.pricing_type === 'fixed' && !!inv.metal && inv.lab_engagement && inv.status !== 'cancelled';
  const out = [];
  let relicat = D(0);
  let ready = true;
  let settled = true;
  for (const l of lines.filter((x) => x.reception_item_id)) {
    const item = await db.bullion_reception_item.findUnique({ where: { id: l.reception_item_id } });
    const lab = await latestLab(db, item.id);
    const price = D(l.rate_per_g ?? 0).plus(l.premium_per_g ?? 0);
    const row = {
      line_id: l.id,
      line_no: l.line_no,
      reception_item_id: item.id,
      piece_line_no: item.line_no,
      value_source: l.value_source,
      provisional: { net_weight_g: s(l.net_weight_g), purity_pct: s(l.purity_pct), fine_weight_g: s(l.fine_weight_g), amount: s(l.amount) },
      lab: null,
      difference: null,
    };
    if (!lab) {
      ready = false;
      settled = false;
    } else {
      const w = pieceWeights(item, lab, 'lab');
      const amount = money(D(w.fine_weight_g).mul(price).plus(l.other_charges ?? 0), places);
      const diff = amount.minus(l.amount ?? 0);
      row.lab = { report_id: lab.id, report_no: lab.report_no, lab_ref: lab.lab_ref ?? null, net_weight_g: w.net_weight_g, purity_pct: w.purity_pct, fine_weight_g: w.fine_weight_g, amount: s(amount) };
      row.difference = s(diff);
      relicat = relicat.plus(diff);
      if (!(l.value_source === 'lab' && l.lab_report_id === lab.id)) settled = false;
    }
    out.push(row);
  }
  if (!out.length) ready = settled = false;
  return { applies, ready, settled, relicat: s(money(relicat, places)), lines: out };
}

export async function settlement(user, id) {
  const inv = await prisma.bullion_invoice.findUnique({ where: { id }, include: { bullion_invoice_item: { orderBy: { line_no: 'asc' } } } });
  if (!inv) throw notFound('Invoice not found.');
  assertOfficeAccess(user, MODULE, inv.location_id, 'Invoice');
  return settlementOf(prisma, inv, inv.bullion_invoice_item);
}

/** Switches every bar line to its lab values (rates kept). Returns { invoice, pending }. */
export async function settle(user, id) {
  const inv = await prisma.bullion_invoice.findUnique({ where: { id }, include: { bullion_invoice_item: { orderBy: { line_no: 'asc' } } } });
  if (!inv) throw notFound('Invoice not found.');
  assertOfficeAccess(user, MODULE, inv.location_id, 'Invoice');
  const st = await settlementOf(prisma, inv, inv.bullion_invoice_item);
  if (!st.applies) {
    throw badRequest('NO_SETTLEMENT', inv.lab_engagement ? 'Only fixed-price purchases of metal are settled on the lab result.' : 'This invoice has no lab engagement: the agreed carat is final.');
  }
  if (!inv.report_sent_at) throw badRequest('REPORT_NOT_SENT', 'Send the report first: mark it sent, then settle.');
  if (!st.ready) throw badRequest('LAB_PENDING', 'Every bar needs its lab result before settling.');
  if (st.settled) throw badRequest('ALREADY_SETTLED', 'This invoice already uses the lab results.');
  const keep = (v) => (v == null ? null : s(v));
  const header = {
    invoice_date: inv.invoice_date,
    due_date: inv.due_date,
    party_id: inv.party_id,
    agent_id: inv.agent_id,
    currency_code: inv.currency_code,
    discount_amount: keep(inv.discount_amount),
    other_charges: keep(inv.other_charges),
    commission_per_gram: keep(inv.commission_per_gram),
    remarks: inv.remarks,
    lines: inv.bullion_invoice_item.map((l) =>
      l.line_type === 'service'
        ? { id: l.id, line_type: 'service', description: l.description, amount: s(l.amount) }
        : {
            id: l.id,
            line_type: l.line_type,
            description: l.description,
            reception_item_id: l.reception_item_id,
            value_source: 'lab',
            rate_per_g: keep(l.rate_per_g),
            premium_per_g: keep(l.premium_per_g),
            other_charges: keep(l.other_charges),
          },
    ),
  };
  return update(user, id, header);
}

/**
 * Bars a purchase can take (B3.2 picker): pieces of the supplier's purchase receptions in this
 * office and metal, not returned and not on another active invoice; grouped by reception, oldest
 * first. `invoice_id` keeps that invoice's own bars in the list when editing.
 */
export async function openBars(user, { party_id, metal, location_id, invoice_id }) {
  const office = officeForNew(user, MODULE, location_id);
  const items = await prisma.bullion_reception_item.findMany({
    where: {
      status: { not: 'returned' },
      bullion_reception: { party_id, metal, location_id: office, entry_type: 'purchase', status: { not: 'cancelled' } },
      NOT: { bullion_invoice_item: { some: { bullion_invoice: { status: { not: 'cancelled' }, ...(invoice_id && { id: { not: invoice_id } }) } } } },
    },
    select: {
      id: true, line_no: true, item_type: true, status: true, declared_gross_weight_g: true, declared_net_weight_g: true, declared_karat: true, declared_purity_pct: true, declared_fine_weight_g: true,
      bullion_reception: { select: { id: true, reception_no: true, received_at: true, agreed_karat: true } },
    },
    orderBy: [{ bullion_reception: { received_at: 'asc' } }, { reception_id: 'asc' }, { line_no: 'asc' }],
  });
  const groups = new Map();
  for (const { bullion_reception: r, ...i } of items) {
    if (!groups.has(r.id)) groups.set(r.id, { ...r, bars: [] });
    const lab = await latestLab(prisma, i.id);
    groups.get(r.id).bars.push({ ...i, lab: lab ? { id: lab.id, report_no: lab.report_no, purity_pct: s(lab.purity_pct), fine_weight_g: s(lab.fine_weight_g) } : null });
  }
  return [...groups.values()];
}

/**
 * Stock a sale can take (B3.3 picker): company stock of this office and metal, in stock and
 * counted (no movement waiting for approval). `invoice_id` adds that invoice's own stock when
 * editing (it is sold by then).
 */
export async function openStock(user, { metal, location_id, invoice_id }) {
  const office = officeForNew(user, MODULE, location_id);
  const rows = await prisma.bullion_inventory.findMany({
    where: {
      location_id: office,
      metal,
      owner_party_id: null,
      OR: [
        { status: { in: ['in_stock', 'delivered'] }, bullion_inventory_movement: { none: { status: 'pending' } } },
        ...(invoice_id ? [{ bullion_invoice_item: { some: { invoice_id } } }] : []),
      ],
    },
    select: { id: true, stock_code: true, item_type: true, serial_no: true, gross_weight_g: true, net_weight_g: true, purity_pct: true, fine_weight_g: true, status: true },
    orderBy: [{ stock_code: 'asc' }],
    take: 500,
  });
  return rows.map((r) => ({ ...r, gross_weight_g: s(r.gross_weight_g), net_weight_g: s(r.net_weight_g), purity_pct: s(r.purity_pct), fine_weight_g: s(r.fine_weight_g) }));
}

// ---------------------------------------------------------------------------------------------
// Report sent (B15, from the ledger): every purchase of metal needs its report sent to the
// supplier; the relicat is settled only after that. Undo is allowed until the invoice is settled.

export async function markReportSent(user, id, sent) {
  const inv = await prisma.bullion_invoice.findUnique({ where: { id }, include: { bullion_invoice_item: { orderBy: { line_no: 'asc' } } } });
  if (!inv) throw notFound('Invoice not found.');
  assertOfficeAccess(user, MODULE, inv.location_id, 'Invoice');
  if (inv.invoice_type !== 'purchase' || !inv.metal) throw badRequest('NO_REPORT', 'Only purchases of metal have a report to send.');
  if (inv.status === 'cancelled') throw badRequest('INVOICE_CANCELLED', 'This invoice is cancelled.');
  if (sent && inv.report_sent_at) throw badRequest('REPORT_SENT', 'The report is already marked sent.');
  if (!sent) {
    if (!inv.report_sent_at) throw badRequest('NOT_SENT', 'The report is not marked sent.');
    const st = await settlementOf(prisma, inv, inv.bullion_invoice_item);
    if (st.applies && st.settled) throw badRequest('ALREADY_SETTLED', 'This invoice is settled: the report stays sent.');
  }
  await prisma.$transaction(async (tx) => {
    await tx.bullion_invoice.update({ where: { id }, data: { report_sent_at: sent ? new Date() : null, report_sent_by: sent ? user.id : null } });
    await writeAudit(tx, { userId: user.id, action: sent ? 'report_sent' : 'report_unsent', tableName: 'bullion_invoice', recordId: id, changes: {} });
  });
  return get(user, id);
}
