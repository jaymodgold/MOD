// Jewellery retail sales (A12.1). Made by Sales, the Sales Manager and Admin in their office.
// - Price per line = net weight x the karat's retail rate (office sheet at invoice time, or typed)
//   + making charge (the piece's, else the category's; per gram of net or per piece). No tax.
// - The default making charge, the billed value and the difference are kept for the sales person's
//   report. Below the category minimum → the Sales Manager must approve before delivery (A12.3).
// - Tagged pieces are reserved (status `reserved`); lot lines reserve grams on the lot. Stock
//   leaves on delivery (A12.3).
// - Saved as draft or final; editable any time before delivery (reservations follow). A final
//   sale to a saved customer posts to the ledger; walk-ins (name and phone) have no ledger entry.
import { prisma } from '../../../config/prisma.js';
import { AREAS, ROLES, rolesIn } from '../../../permissions/permissions.js';
import { assertOfficeAccess, officeForNew, officeWhere } from '../../../permissions/scope.js';
import { writeAudit } from '../../../utils/audit.js';
import { nextDocNo } from '../../../utils/docNumbers.js';
import { badRequest, conflict, forbidden, notFound } from '../../../utils/errors.js';
import { D } from '../../../utils/weights.js';
import { registerApprovalHandler, requestApproval } from '../../shared/approvals/approvals.service.js';
import { autoAllocateInvoice } from '../fixings/allocation.js';
import { postSource } from '../ledger/posting.js';
import { freeAllocations, refreshInvoicePaid } from '../payments/paid.js';
import { rateFor } from '../rates/rates.js';
import { notCounting } from '../stock/stock.service.js';

const MODULE = 'jewellery';
const TABLE = 'jewellery_invoice';
const s = (v) => (v == null ? null : v.toString());
const money = (v) => D(v).toDecimalPlaces(2);
const grams = (v) => D(v).toDecimalPlaces(3);

/** Sales see only their own sales; managers their department's office; others all in scope. */
function salesWhere(user) {
  const codes = rolesIn(user, MODULE);
  const onlySales = codes.includes(ROLES.SALES) && !codes.some((c) => c !== ROLES.SALES);
  return { ...officeWhere(user, MODULE), ...(onlySales && { salesperson_id: user.id }) };
}

async function openApproval(db, id) {
  return db.approval_request.findFirst({ where: { table_name: TABLE, record_id: id, status: { in: ['pending', 'returned'] } }, select: { id: true, status: true, action: true } });
}

// ---------------------------------------------------------------------------------------------
// Reservations

export async function reserve(tx, user, stock, line) {
  if (stock.tag_no) {
    await tx.jewellery_stock.update({ where: { id: stock.id }, data: { status: 'reserved', reserved_quantity: 1, reserved_weight_g: s(stock.net_weight_g), updated_at: new Date(), updated_by: user.id } });
  } else {
    await tx.jewellery_stock.update({
      where: { id: stock.id },
      data: { reserved_weight_g: s(grams(D(stock.reserved_weight_g ?? 0).plus(line.net_weight_g))), reserved_quantity: stock.reserved_quantity + (line.quantity ?? 0), updated_at: new Date(), updated_by: user.id },
    });
  }
}

/** Gives back what an invoice's lines hold (edit or cancel). */
async function release(tx, user, invoiceId) {
  const lines = await tx.jewellery_invoice_item.findMany({ where: { invoice_id: invoiceId, stock_id: { not: null } } });
  for (const l of lines) {
    const stock = await tx.jewellery_stock.findUnique({ where: { id: l.stock_id } });
    if (stock.tag_no) {
      if (stock.status === 'reserved') await tx.jewellery_stock.update({ where: { id: stock.id }, data: { status: 'in_stock', reserved_quantity: 0, reserved_weight_g: '0', updated_at: new Date(), updated_by: user.id } });
    } else {
      const left = grams(D(stock.reserved_weight_g ?? 0).minus(l.net_weight_g ?? 0));
      await tx.jewellery_stock.update({
        where: { id: stock.id },
        data: {
          reserved_weight_g: s(left.lt(0) ? D(0) : left),
          reserved_quantity: Math.max(0, stock.reserved_quantity - (l.quantity ?? 0)),
          updated_at: new Date(),
          updated_by: user.id,
        },
      });
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Lines

/** Making charge default: the piece's, else the category's (when in the invoice currency). */
function defaultMaking(stock, cat, currency) {
  if (stock.making_charge_value != null && stock.making_charge_type) return { type: stock.making_charge_type, value: D(stock.making_charge_value) };
  if (cat?.making_charge_value != null && cat.making_charge_type && cat.currency_code === currency) return { type: cat.making_charge_type, value: D(cat.making_charge_value) };
  return { type: cat?.making_charge_type ?? stock.making_charge_type ?? null, value: null };
}

/** The making charge before rounding: per gram of net, or per piece. */
const rawMaking = (type, value, net, qty) => (type === 'per_piece' ? D(Math.max(qty, 1)).mul(value) : D(net).mul(value));
const makingOf = (type, value, net, qty) => (value == null ? D(0) : money(type === 'per_piece' ? D(Math.max(qty, 1)).mul(value) : D(net).mul(value)));

async function buildLines(tx, inv, items) {
  const rows = [];
  const used = new Set();
  for (const [i, it] of items.entries()) {
    const n = i + 1;
    const stock = await tx.jewellery_stock.findUnique({ where: { id: it.stock_id } });
    if (!stock || stock.location_id !== inv.location_id) throw badRequest('BAD_REFERENCE', `Line ${n}: stock not found in this office.`);
    if (stock.status !== 'in_stock') throw badRequest('STOCK_STATUS', `Line ${n}: ${stock.tag_no ? `tag ${stock.tag_no}` : 'this lot'} is ${stock.status}.`);
    if (stock.tag_no && used.has(stock.id)) throw badRequest('DUPLICATE_PIECE', `Line ${n}: tag ${stock.tag_no} is already on this invoice.`);
    used.add(stock.id);
    await notCounting(tx, stock);
    if (await tx.jewellery_stock_movement.count({ where: { stock_id: stock.id, status: 'pending' } })) throw conflict('STOCK_BUSY', `Line ${n}: this stock has a movement waiting.`);
    const cat = stock.category_id ? await tx.jewellery_category.findUnique({ where: { id: stock.category_id } }) : null;
    if (cat?.code === 'OLDGOLD') throw badRequest('OLD_GOLD_NOT_FOR_SALE', `Line ${n}: old gold goes to the refinery, not to a sale.`);

    let net;
    let qty;
    if (stock.tag_no) {
      if (it.weight_g != null) throw badRequest('PIECE_WHOLE', `Line ${n}: tag ${stock.tag_no} is sold whole.`);
      net = D(stock.net_weight_g);
      qty = 1;
    } else {
      if (it.weight_g == null) throw badRequest('WEIGHT_REQUIRED', `Line ${n}: enter the grams taken from the lot.`);
      net = D(it.weight_g);
      qty = it.quantity ?? 0;
      const free = D(stock.net_weight_g ?? 0).minus(stock.reserved_weight_g ?? 0);
      if (net.gt(free)) throw badRequest('LOT_SHORT', `Line ${n}: the ${stock.purity_name} lot has only ${free} g free.`);
    }

    // Money: retail or wholesale rate of the karat. Metal / unfixed: the grams are owed instead.
    let rate = it.rate_per_g;
    let rateId = null;
    let metalAmount = null;
    if (inv.settlement_type !== 'money') {
      if (rate != null) throw badRequest('NO_RATE', `Line ${n}: a ${inv.settlement_type} sale has no rate; the customer owes the grams.`);
      if (inv.metal && stock.metal !== inv.metal) throw badRequest('ONE_METAL', `Line ${n}: a ${inv.settlement_type} sale is in one metal.`);
      rate = null;
    } else {
      const field = inv.sale_type === 'wholesale' ? 'wholesale_rate_per_g' : 'sell_rate_per_g';
      if (rate == null) {
        const r = await rateFor({ location_id: inv.location_id, metal: stock.metal, purity_name: stock.purity_name, at: inv.invoice_date }, tx);
        if (!r?.[field]) throw badRequest('RATE_REQUIRED', `Line ${n}: no ${inv.sale_type} rate for ${stock.metal} ${stock.purity_name}; enter the rate.`);
        rate = s(r[field]);
        rateId = r.id;
      }
      metalAmount = money(net.mul(rate));
    }
    const def = defaultMaking(stock, cat, inv.currency_code);
    const type = def.type ?? 'per_gram';
    const value = it.making_charge_value != null ? D(it.making_charge_value) : def.value;
    const making = makingOf(type, value, net, qty);
    const defaultAmount = makingOf(type, def.value, net, qty);
    // The category's minimum is per gram or per piece. Compare what is charged on this line with what the minimum gives on it,
    // so a piece with its own making type (per piece in a per-gram category) is checked too. A minimum in another currency
    // cannot be compared.
    const minAmount = cat?.min_making_charge_value != null && cat.currency_code === inv.currency_code ? rawMaking(cat.making_charge_type ?? type, D(cat.min_making_charge_value), net, qty) : null;
    const below = minAmount != null && rawMaking(type, D(value ?? 0), net, qty).lt(minAmount);
    rows.push({
      stock,
      data: {
        line_no: n,
        stock_id: stock.id,
        category_id: stock.category_id,
        description: stock.description,
        metal: stock.metal,
        purity_name: stock.purity_name,
        purity_pct: stock.purity_pct,
        quantity: qty,
        gross_weight_g: stock.tag_no ? stock.gross_weight_g : s(net),
        net_weight_g: s(net),
        fine_weight_g: stock.purity_pct == null ? null : s(grams(net.mul(stock.purity_pct).div(100))),
        metal_rate_id: rateId,
        rate_per_g: rate,
        metal_amount: s(metalAmount),
        making_charge_type: type,
        default_making_charge: s(def.value),
        making_charge_value: s(value),
        making_amount: s(making),
        making_difference: s(making.minus(defaultAmount)),
        below_minimum: below,
        amount: s((metalAmount ?? D(0)).plus(making)),
      },
    });
  }
  return rows;
}

function totals(rows, h, inv) {
  const sum = (f) => rows.reduce((t, r) => t.plus(r.data[f] ?? 0), D(0));
  const isMoney = inv.settlement_type === 'money';
  const metal = isMoney ? sum('metal_amount') : D(0);
  const making = sum('making_amount');
  const discount = D(h.discount_amount ?? 0);
  if (discount.gt(metal.plus(making))) throw badRequest('DISCOUNT_TOO_HIGH', 'The discount is more than the invoice.');
  return {
    total_net_weight_g: s(sum('net_weight_g')),
    total_fine_weight_g: s(sum('fine_weight_g')),
    metal_amount: isMoney ? s(metal) : null,
    making_amount: s(making),
    discount_amount: h.discount_amount ?? null,
    // Metal / unfixed: the money part known so far (sell fixings add to it).
    total_amount: s(money(metal.plus(making).minus(discount))),
    fixed_weight_g: inv.settlement_type === 'unfixed' ? '0' : null,
    fixing_status: inv.settlement_type === 'unfixed' ? 'unfixed' : null,
  };
}

/** Agent commission: per gram of net (default: the agent's rate, same currency) or per invoice. */
async function commission(tx, h, rows, currency) {
  if (!h.agent_id) {
    if (h.commission_type || h.commission_value != null) throw badRequest('NO_AGENT', 'Choose the agent for the commission.');
    return { agent_id: null, commission_type: null, commission_value: null, commission_amount: null };
  }
  const agent = await tx.agent.findUnique({ where: { id: h.agent_id } });
  if (!agent?.is_active) throw badRequest('BAD_REFERENCE', 'Agent not found or inactive.');
  const type = h.commission_type ?? 'per_gram';
  const sameCcy = agent.commission_currency === currency;
  const fallback = type === 'per_gram' ? agent.commission_per_gram : agent.commission_per_invoice;
  const value = h.commission_value ?? (sameCcy && fallback != null ? s(fallback) : null);
  if (value == null) throw badRequest('COMMISSION_REQUIRED', 'Enter the commission (the agent has none in this currency).');
  const net = rows.reduce((t, r) => t.plus(r.data.net_weight_g ?? 0), D(0));
  const amount = type === 'per_gram' ? money(net.mul(value)) : money(value);
  return { agent_id: h.agent_id, commission_type: type, commission_value: value, commission_amount: s(amount) };
}

/** Retail: Sales, Sales Manager, Admin. Accounts and Finance make wholesale sales only. */
function checkSaleType(user, inv) {
  const codes = rolesIn(user, MODULE);
  const retailer = codes.some((c) => [ROLES.SALES, ROLES.SALES_MANAGER, ROLES.ADMIN].includes(c));
  if (inv.sale_type === 'retail' && !retailer) throw forbidden('Accounts and Finance make wholesale sales only.');
  if (inv.sale_type === 'retail' && inv.settlement_type !== 'money') throw badRequest('RETAIL_MONEY', 'Retail is paid in money.');
}

async function customer(tx, h) {
  if (h.party_id) {
    const party = await tx.party.findUnique({ where: { id: h.party_id }, select: { is_active: true, party_type: true } });
    if (!party?.is_active) throw badRequest('BAD_REFERENCE', 'Customer not found or inactive.');
    if (!['customer', 'both'].includes(party.party_type)) throw badRequest('NOT_CUSTOMER', 'This party is not a customer.');
    return { party_id: h.party_id, walk_in_name: null, walk_in_phone: null };
  }
  if (!h.walk_in_name) throw badRequest('CUSTOMER_REQUIRED', 'Choose a customer or enter the walk-in name.');
  return { party_id: null, walk_in_name: h.walk_in_name, walk_in_phone: h.walk_in_phone ?? null };
}

/** Lines below the minimum making charge wait for the Sales Manager (before delivery). */
async function lowMakingCheck(tx, user, inv, rows) {
  const low = rows.filter((r) => r.data.below_minimum);
  if (!low.length || inv.status !== 'final') return null;
  const request = await requestApproval(tx, user, {
    module: MODULE, tableName: TABLE, recordId: inv.id, action: 'other',
    proposedChanges: { kind: 'low_making', invoice_no: inv.invoice_no, lines: low.map((r) => ({ line_no: r.data.line_no, making: r.data.making_charge_value, default: r.data.default_making_charge })) },
    locationId: inv.location_id, area: AREAS.SALES,
  });
  if (!request) await approveLowMaking(tx, user, inv.id);
  return request;
}

async function approveLowMaking(tx, actor, invoiceId) {
  await tx.jewellery_invoice_item.updateMany({ where: { invoice_id: invoiceId, below_minimum: true }, data: { approved_by: actor.id, approved_at: new Date() } });
}

// ---------------------------------------------------------------------------------------------
// Delivery (A12.3): the whole invoice at once; stock leaves here.

/** Fully settled: money paid; metal / unfixed also no grams left owed. */
function settled(inv) {
  const paid = D(inv.paid_amount ?? 0).plus(inv.old_gold_amount ?? 0).gte(inv.total_amount ?? 0);
  if (inv.settlement_type === 'money') return paid;
  const open = D(inv.total_fine_weight_g ?? 0).minus(inv.fixed_weight_g ?? 0).minus(inv.metal_settled_weight_g ?? 0);
  return paid && (inv.settlement_type === 'unfixed' ? inv.fixing_status === 'fixed' : open.lte(0));
}

async function deliverTx(tx, actor, invoiceId, approvedBy = null) {
  const inv = await tx.jewellery_invoice.findUnique({ where: { id: invoiceId } });
  if (inv.status !== 'final' || inv.delivery_status === 'delivered') throw badRequest('INVOICE_STATUS', 'This invoice cannot be delivered now.');
  const now = new Date();
  const lines = await tx.jewellery_invoice_item.findMany({ where: { invoice_id: invoiceId, stock_id: { not: null } }, orderBy: { line_no: 'asc' } });
  for (const l of lines) {
    const stock = await tx.jewellery_stock.findUnique({ where: { id: l.stock_id } });
    if (stock.tag_no) {
      await tx.jewellery_stock.update({ where: { id: stock.id }, data: { status: 'sold', reserved_quantity: 0, reserved_weight_g: '0', updated_at: now, updated_by: actor.id } });
    } else {
      // Grams leave the lot with their share of the cost (average cost).
      const w = D(l.net_weight_g);
      const net = D(stock.net_weight_g ?? 0);
      const share = net.gt(0) ? w.div(net) : D(0);
      const lessReserved = grams(D(stock.reserved_weight_g ?? 0).minus(w));
      await tx.jewellery_stock.update({
        where: { id: stock.id },
        data: {
          net_weight_g: s(grams(net.minus(w))),
          gross_weight_g: s(grams(D(stock.gross_weight_g ?? net).mul(D(1).minus(share)))),
          quantity: Math.max(0, stock.quantity - (l.quantity ?? 0)),
          reserved_weight_g: s(lessReserved.lt(0) ? D(0) : lessReserved),
          reserved_quantity: Math.max(0, stock.reserved_quantity - (l.quantity ?? 0)),
          cost_amount: stock.cost_amount == null ? null : s(money(D(stock.cost_amount).mul(D(1).minus(share)))),
          updated_at: now,
          updated_by: actor.id,
        },
      });
    }
    await tx.jewellery_stock_movement.create({
      data: {
        stock_id: stock.id, movement_type: 'sale_out', from_location_id: inv.location_id, invoice_item_id: l.id, quantity: l.quantity, weight_g: l.net_weight_g,
        moved_at: now, status: 'completed', approved_by: actor.id, approved_at: now, remarks: inv.invoice_no, created_by: actor.id, updated_by: actor.id,
      },
    });
  }
  await tx.jewellery_invoice.update({
    where: { id: invoiceId },
    data: {
      delivery_status: 'delivered', delivered_by: actor.id, delivered_at: now,
      ...(approvedBy && { delivery_approved_by: approvedBy, delivery_approved_at: now }),
      updated_at: now, updated_by: actor.id,
    },
  });
  if (inv.order_id) await tx.jewellery_order.update({ where: { id: inv.order_id }, data: { status: 'delivered', updated_at: now, updated_by: actor.id } });
  await postSource(tx, actor, 'invoice', invoiceId); // agent commission when earned
  await writeAudit(tx, { userId: actor.id, action: 'deliver', tableName: TABLE, recordId: invoiceId, changes: { early: Boolean(approvedBy) } });
}

/**
 * Delivers when fully settled. Otherwise early delivery waits for the Sales Manager (the
 * Manager's and Admin's go at once). Low making charges must be approved first.
 */
export async function deliver(user, id) {
  const pending = await prisma.$transaction(async (tx) => {
    const inv = await editable(tx, user, id, { allowFixed: true });
    const codes = rolesIn(user, MODULE);
    if (!codes.some((c) => [ROLES.SALES, ROLES.SALES_MANAGER, ROLES.ADMIN].includes(c))) throw forbidden('Sales staff deliver.');
    if (inv.status !== 'final') throw badRequest('INVOICE_STATUS', 'Make the invoice final first.');
    if (await openApproval(tx, id)) throw conflict('APPROVAL_OPEN', 'This invoice is waiting for the Sales Manager.');
    if (await tx.jewellery_invoice_item.count({ where: { invoice_id: id, below_minimum: true, approved_at: null } })) {
      throw badRequest('LOW_MAKING_PENDING', 'A making charge below the minimum is not approved yet.');
    }
    if (settled(inv)) {
      await deliverTx(tx, user, id);
      return false;
    }
    const request = await requestApproval(tx, user, {
      module: MODULE, tableName: TABLE, recordId: id, action: 'other',
      proposedChanges: { kind: 'early_delivery', invoice_no: inv.invoice_no, total_amount: s(inv.total_amount), paid_amount: s(inv.paid_amount) },
      locationId: inv.location_id, area: AREAS.SALES,
    });
    if (!request) await deliverTx(tx, user, id, user.id);
    return Boolean(request);
  });
  return { invoice: await get(user, id), pending };
}

registerApprovalHandler(TABLE, {
  approve: (tx, request, actor) => (request.proposed_changes?.kind === 'early_delivery' ? deliverTx(tx, actor, request.record_id, actor.id) : approveLowMaking(tx, actor, request.record_id)),
  reject: async () => {}, // the invoice stays; edit the making charge, then save again
  cancel: async () => {},
  // Taking a decision back. Rejected: nothing was changed. Approved: a low making charge goes back to waiting for approval (only
  // before delivery); an approved early delivery is undone: the pieces and grams come back from the customer's delivery and the invoice
  // is waiting for delivery again (not when a return was made on it, or its stock has been used since).
  canReopen: async (db, request) => {
    const inv = await db.jewellery_invoice.findUnique({ where: { id: request.record_id } });
    if (!inv || inv.status === 'cancelled') return false;
    if (request.status !== 'approved') return true;
    if (request.proposed_changes?.kind === 'early_delivery') return inv.delivery_status === 'delivered' && !(await undeliverBlocker(db, inv));
    return inv.delivery_status !== 'delivered';
  },
  reopen: async () => {},
  reopenApproved: async (tx, request, actor) => {
    if (request.proposed_changes?.kind === 'early_delivery') return undeliverTx(tx, actor, request.record_id);
    await tx.jewellery_invoice_item.updateMany({ where: { invoice_id: request.record_id, below_minimum: true }, data: { approved_by: null, approved_at: null } });
  },
});

/** Why a delivery cannot be taken back (a return was made, or the stock has been used since), or null. */
async function undeliverBlocker(db, inv) {
  if (await db.jewellery_sale_return.count({ where: { invoice_id: inv.id, status: { in: ['pending', 'approved', 'completed'] } } })) return 'A return was made on this invoice.';
  const lines = await db.jewellery_invoice_item.findMany({ where: { invoice_id: inv.id, stock_id: { not: null } } });
  for (const l of lines) {
    const stock = await db.jewellery_stock.findUnique({ where: { id: l.stock_id } });
    if (!stock) return 'Its stock is gone.';
    if (stock.tag_no && stock.status !== 'sold') return `Tag ${stock.tag_no} is ${stock.status}, no longer sold.`;
    if (stock.tag_no && (await db.jewellery_stock_movement.count({ where: { stock_id: stock.id, status: 'completed', id: { gt: (await db.jewellery_stock_movement.findFirst({ where: { invoice_item_id: l.id, movement_type: 'sale_out' }, orderBy: { id: 'desc' } }))?.id ?? 0 } } }))) return `Tag ${stock.tag_no} has moved since.`;
    if (!stock.tag_no && stock.status !== 'in_stock') return 'A lot is no longer in stock.';
  }
  return null;
}

/** Takes a delivery back: the stock that left comes back (reserved for the invoice again) and the invoice waits for delivery. */
async function undeliverTx(tx, actor, invoiceId) {
  const inv = await tx.jewellery_invoice.findUnique({ where: { id: invoiceId } });
  const why = await undeliverBlocker(tx, inv);
  if (why) throw conflict('DELIVERY_USED', why);
  const now = new Date();
  const lines = await tx.jewellery_invoice_item.findMany({ where: { invoice_id: invoiceId, stock_id: { not: null } }, orderBy: { line_no: 'asc' } });
  for (const l of lines) {
    const stock = await tx.jewellery_stock.findUnique({ where: { id: l.stock_id } });
    if (stock.tag_no) {
      await tx.jewellery_stock.update({ where: { id: stock.id }, data: { status: 'reserved', reserved_quantity: 1, reserved_weight_g: s(stock.net_weight_g), updated_at: now, updated_by: actor.id } });
    } else {
      const w = D(l.net_weight_g);
      const net = D(stock.net_weight_g ?? 0);
      const costBack = stock.cost_amount != null && net.gt(0) ? money(D(stock.cost_amount).div(net).mul(w)) : null;
      await tx.jewellery_stock.update({
        where: { id: stock.id },
        data: {
          net_weight_g: s(grams(net.plus(w))),
          gross_weight_g: s(grams(D(stock.gross_weight_g ?? net).plus(l.gross_weight_g ?? w))),
          quantity: stock.quantity + (l.quantity ?? 0),
          reserved_weight_g: s(grams(D(stock.reserved_weight_g ?? 0).plus(w))),
          reserved_quantity: stock.reserved_quantity + (l.quantity ?? 0),
          ...(costBack != null && { cost_amount: s(money(D(stock.cost_amount).plus(costBack))) }),
          updated_at: now,
          updated_by: actor.id,
        },
      });
    }
  }
  await tx.jewellery_stock_movement.updateMany({ where: { invoice_item_id: { in: lines.map((l) => l.id) }, movement_type: 'sale_out' }, data: { status: 'rejected', remarks: `${inv.invoice_no} delivery taken back` } });
  await tx.jewellery_invoice.update({ where: { id: invoiceId }, data: { delivery_status: 'pending', delivered_by: null, delivered_at: null, delivery_approved_by: null, delivery_approved_at: null, updated_at: now, updated_by: actor.id } });
  if (inv.order_id) await tx.jewellery_order.updateMany({ where: { id: inv.order_id, status: 'delivered' }, data: { status: 'ready', updated_at: now, updated_by: actor.id } });
  await postSource(tx, actor, 'invoice', invoiceId); // the agent's commission is earned on delivery
  await writeAudit(tx, { userId: actor.id, action: 'undeliver', tableName: TABLE, recordId: invoiceId, changes: {} });
}

// ---------------------------------------------------------------------------------------------
// Create, edit, cancel

async function saveLines(tx, user, inv, rows) {
  for (const r of rows) {
    await tx.jewellery_invoice_item.create({ data: { ...r.data, invoice_id: inv.id, created_by: user.id, updated_by: user.id } });
    await reserve(tx, user, await tx.jewellery_stock.findUnique({ where: { id: r.stock.id } }), r.data);
  }
}

export async function create(user, body) {
  const id = await prisma.$transaction((tx) => createTx(tx, user, body));
  return get(user, id);
}

/** Creates an invoice inside a transaction (also used to bill an order). */
export async function createTx(tx, user, body, { order_id = null } = {}) {
  const { items, location_id: requested, draft, ...h } = body;
  {
    const location_id = officeForNew(user, MODULE, requested);
    const office = await tx.location.findUnique({ where: { id: location_id }, select: { is_active: true, currency_code: true } });
    if (!office?.is_active) throw badRequest('OFFICE_INACTIVE', 'This office is not active.');
    const invoice_date = h.invoice_date ?? new Date();
    const base = { location_id, currency_code: office.currency_code, invoice_date, sale_type: h.sale_type ?? 'retail', settlement_type: h.settlement_type ?? 'money', metal: h.metal ?? null };
    checkSaleType(user, base);
    if (base.sale_type === 'wholesale' && !h.party_id) throw badRequest('WHOLESALE_PARTY', 'A wholesale sale needs a saved customer.');
    if (base.settlement_type !== 'money' && !base.metal) throw badRequest('NO_METAL', 'Choose the metal of a metal or unfixed sale.');
    const rows = await buildLines(tx, base, items);
    const inv = await tx.jewellery_invoice.create({
      data: {
        invoice_no: await nextDocNo(tx, { docType: 'JSI', locationId: location_id, at: invoice_date }),
        ...base,
        ...(await customer(tx, h)),
        salesperson_id: user.id,
        metal: rows.every((r) => r.data.metal === rows[0].data.metal) ? rows[0].data.metal : null,
        ...totals(rows, h, base),
        ...(await commission(tx, h, rows, base.currency_code)),
        status: draft ? 'draft' : 'final',
        order_id,
        remarks: h.remarks ?? null,
        created_by: user.id,
        updated_by: user.id,
      },
    });
    await saveLines(tx, user, inv, rows);
    await lowMakingCheck(tx, user, inv, rows);
    await postSource(tx, user, 'invoice', inv.id);
    await autoAllocateInvoice(tx, user, inv.id); // unfixed: the customer's open sell fixings
    await writeAudit(tx, { userId: user.id, action: 'create', tableName: TABLE, recordId: inv.id, changes: { invoice_no: inv.invoice_no, total_amount: inv.total_amount, status: inv.status, order_id } });
    return inv.id;
  }
}

async function editable(tx, user, id, { allowFixed = false } = {}) {
  const inv = await tx.jewellery_invoice.findUnique({ where: { id } });
  if (!inv) throw notFound('Invoice not found.');
  assertOfficeAccess(user, MODULE, inv.location_id, 'Invoice');
  if (inv.status === 'cancelled') throw badRequest('INVOICE_CANCELLED', 'This invoice is cancelled.');
  if (inv.delivery_status === 'delivered') throw badRequest('INVOICE_DELIVERED', 'This invoice is delivered; use a sales return.');
  if (!allowFixed && (await tx.jewellery_fixing_allocation.count({ where: { invoice_id: id } }))) throw badRequest('INVOICE_FIXED', 'Fixings are allocated to this invoice; remove them first.');
  return inv;
}

/** Replaces customer and lines (before delivery); a draft can be made final here. */
export async function update(user, id, body) {
  const { items, draft, ...h } = body;
  await prisma.$transaction(async (tx) => {
    const before = await editable(tx, user, id);
    if (before.order_id) throw badRequest('ORDER_INVOICE', 'This invoice bills an order; cancel it and bill the order again.');
    const open = await openApproval(tx, id);
    if (open) await tx.approval_request.update({ where: { id: open.id }, data: { status: 'cancelled', decided_by: user.id, decided_at: new Date(), decision_note: 'invoice edited' } });
    await release(tx, user, id);
    await tx.jewellery_invoice_item.deleteMany({ where: { invoice_id: id } });
    const base = { ...before, invoice_date: h.invoice_date ?? before.invoice_date };
    checkSaleType(user, base);
    if (base.sale_type === 'wholesale' && !h.party_id) throw badRequest('WHOLESALE_PARTY', 'A wholesale sale needs a saved customer.');
    const rows = await buildLines(tx, base, items);
    const inv = await tx.jewellery_invoice.update({
      where: { id },
      data: {
        invoice_date: base.invoice_date,
        ...(await customer(tx, h)),
        metal: rows.every((r) => r.data.metal === rows[0].data.metal) ? rows[0].data.metal : null,
        ...totals(rows, h, base),
        ...(await commission(tx, h, rows, base.currency_code)),
        status: draft === undefined ? (before.status === 'draft' ? 'draft' : 'final') : draft ? 'draft' : 'final',
        remarks: h.remarks ?? before.remarks,
        updated_at: new Date(),
        updated_by: user.id,
      },
    });
    if (D(inv.old_gold_amount ?? 0).gt(inv.total_amount ?? 0)) throw badRequest('OLD_GOLD_ABOVE_TOTAL', 'The old gold exchanged is more than the new total.');
    if (before.status === 'final' && inv.status === 'draft') throw badRequest('INVOICE_FINAL', 'A final invoice cannot go back to draft.');
    await saveLines(tx, user, inv, rows);
    await lowMakingCheck(tx, user, inv, rows);
    await postSource(tx, user, 'invoice', id);
    await autoAllocateInvoice(tx, user, id);
    await refreshInvoicePaid(tx, id);
    await writeAudit(tx, { userId: user.id, action: 'update', tableName: TABLE, recordId: id, changes: { total_amount: inv.total_amount, lines: rows.length } });
  });
  return get(user, id);
}

/** Before delivery: reservations are released and the ledger row removed. */
export async function cancel(user, id, { reason }) {
  await prisma.$transaction(async (tx) => {
    await editable(tx, user, id);
    await freeAllocations(tx, { invoice_id: id }); // payments stay as the customer's advance
    await tx.jewellery_installment.deleteMany({ where: { invoice_id: id } });
    if (await tx.jewellery_old_gold.count({ where: { invoice_id: id, transaction_type: 'exchange', status: { in: ['pending', 'approved', 'completed'] } } })) throw badRequest('INVOICE_OLD_GOLD', 'Old gold is exchanged against this invoice; cancel it first.');
    await tx.approval_request.updateMany({ where: { table_name: TABLE, record_id: id, status: { in: ['pending', 'returned'] } }, data: { status: 'cancelled', decided_by: user.id, decided_at: new Date(), decision_note: reason } });
    await release(tx, user, id);
    const { order_id } = await tx.jewellery_invoice.findUnique({ where: { id }, select: { order_id: true } });
    if (order_id) {
      // The order goes back to received: its pieces are held for it again and its advances wait.
      await tx.jewellery_old_gold.updateMany({ where: { invoice_id: id, transaction_type: 'order_metal' }, data: { invoice_id: null } });
      await tx.jewellery_invoice.update({ where: { id }, data: { old_gold_amount: '0' } });
      const items = await tx.jewellery_order_item.findMany({ where: { order_id, stock_id: { not: null } } });
      for (const it of items) {
        const st = await tx.jewellery_stock.findUnique({ where: { id: it.stock_id } });
        await reserve(tx, user, st, {});
      }
      await tx.jewellery_order.update({ where: { id: order_id }, data: { status: 'received', updated_at: new Date(), updated_by: user.id } });
    }
    await tx.jewellery_invoice.update({ where: { id }, data: { status: 'cancelled', paid_amount: '0', payment_status: 'unpaid', remarks: reason, updated_at: new Date(), updated_by: user.id } });
    await postSource(tx, user, 'invoice', id);
    await writeAudit(tx, { userId: user.id, action: 'cancel', tableName: TABLE, recordId: id, changes: { reason } });
  });
  return get(user, id);
}

// ---------------------------------------------------------------------------------------------
// Reading

export async function get(user, id) {
  const inv = await prisma.jewellery_invoice.findUnique({
    where: { id },
    include: {
      party: { select: { id: true, name: true } },
      jewellery_invoice_item: { orderBy: { line_no: 'asc' }, include: { jewellery_stock: { select: { id: true, tag_no: true } } } },
    },
  });
  if (!inv) throw notFound('Invoice not found.');
  const where = salesWhere(user);
  if (('location_id' in where && where.location_id !== inv.location_id) || (where.salesperson_id && where.salesperson_id !== inv.salesperson_id)) throw notFound('Invoice not found.');
  const { jewellery_invoice_item: items, ...rest } = inv;
  const lowMakingPending = items.some((l) => l.below_minimum && !l.approved_at);
  return { ...rest, items, low_making_pending: lowMakingPending, approval_request: await openApproval(prisma, id) };
}

export async function list(user, { search, status, sale_type, party_id, salesperson_id, delivery_status, from, to, page, page_size }) {
  const where = {
    ...salesWhere(user),
    ...(status && { status }),
    ...(sale_type && { sale_type }),
    ...(party_id && { party_id }),
    ...(salesperson_id && { salesperson_id }),
    ...(delivery_status && { delivery_status }),
    ...((from || to) && { invoice_date: { ...(from && { gte: from }), ...(to && { lte: to }) } }),
    ...(search && { OR: [{ invoice_no: { contains: search, mode: 'insensitive' } }, { walk_in_name: { contains: search, mode: 'insensitive' } }, { walk_in_phone: { contains: search } }] }),
  };
  const [total, data] = await prisma.$transaction([
    prisma.jewellery_invoice.count({ where }),
    prisma.jewellery_invoice.findMany({ where, include: { party: { select: { id: true, name: true } } }, orderBy: [{ invoice_date: 'desc' }, { id: 'desc' }], skip: (page - 1) * page_size, take: page_size }),
  ]);
  return { total, page, page_size, data };
}

/** The sales person's making charge report: default vs billed, per line. */
export async function makingReport(user, { salesperson_id, from, to }) {
  const where = { status: 'final', ...salesWhere(user), ...(salesperson_id && { salesperson_id }), ...((from || to) && { invoice_date: { ...(from && { gte: from }), ...(to && { lte: to }) } }) };
  const lines = await prisma.jewellery_invoice_item.findMany({
    where: { jewellery_invoice: where },
    select: { making_amount: true, making_difference: true, below_minimum: true, jewellery_invoice: { select: { salesperson_id: true } } },
  });
  const by = new Map();
  for (const l of lines) {
    const k = l.jewellery_invoice.salesperson_id;
    const r = by.get(k) ?? { salesperson_id: k, lines: 0, making_amount: D(0), making_difference: D(0), below_minimum: 0 };
    r.lines += 1;
    r.making_amount = r.making_amount.plus(l.making_amount ?? 0);
    r.making_difference = r.making_difference.plus(l.making_difference ?? 0);
    if (l.below_minimum) r.below_minimum += 1;
    by.set(k, r);
  }
  return [...by.values()].map((r) => ({ ...r, making_amount: s(r.making_amount), making_difference: s(r.making_difference) }));
}
