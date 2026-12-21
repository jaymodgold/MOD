// Jewellery purchases (A11.1). Entered as a draft by Accounts, Finance, Admin or the jewellery
// Inventory Manager; every purchase is approved by Finance before it changes stock or the ledger.
// - Line: category, karat, weights; fine = net x purity. Making charge per gram (of net) or per
//   piece, defaulting from the category (same currency). Money settlement: metal value = fine x
//   rate per gram, line amount = metal value + making.
// - Metal / unfixed settlement: we owe the fine grams and the making charge in money; unfixed
//   grams are fixed later (A11.2). No margin, swap, wastage, discount or due date.
// - On approval: tagged lines become one piece each (automatic tag); weight lines go into the
//   office lot (average cost). Cost = line amount (money) or making only (metal / unfixed).
// - A draft can be edited and resubmitted; an approved purchase is cancelled with Finance approval
//   only while all its stock is still in stock (pieces go back as `returned`; lot weight is taken
//   off with its share of cost).
import { Prisma } from '@prisma/client';
import { prisma } from '../../../config/prisma.js';
import { AREAS, ROLES } from '../../../permissions/permissions.js';
import { assertOfficeAccess, officeForNew, officeWhere } from '../../../permissions/scope.js';
import { writeAudit } from '../../../utils/audit.js';
import { nextDocNo } from '../../../utils/docNumbers.js';
import { badRequest, conflict, notFound } from '../../../utils/errors.js';
import { D } from '../../../utils/weights.js';
import { registerApprovalHandler, requestApproval } from '../../shared/approvals/approvals.service.js';
import { assertCurrency } from '../../shared/currencies/currencies.service.js';
import { autoAllocatePurchase, recomputePurchase, refreshFixing } from '../fixings/allocation.js';
import { postSource } from '../ledger/posting.js';
import { addToLot, nextTag, notCounting } from '../stock/stock.service.js';

const MODULE = 'jewellery';
const TABLE = 'jewellery_purchase';
const s = (v) => (v == null ? null : v.toString());
const money = (v) => D(v).toDecimalPlaces(2);
const grams = (v) => D(v).toDecimalPlaces(3);

async function openApproval(db, id) {
  return db.approval_request.findFirst({ where: { table_name: TABLE, record_id: id, status: { in: ['pending', 'returned'] } }, select: { id: true, status: true, action: true } });
}

// ---------------------------------------------------------------------------------------------
// Lines and totals

async function buildLines(tx, header, items) {
  const rows = [];
  for (const [i, it] of items.entries()) {
    const n = i + 1;
    const cat = await tx.jewellery_category.findUnique({ where: { id: it.category_id } });
    if (!cat?.is_active) throw badRequest('BAD_REFERENCE', `Line ${n}: category not found or inactive.`);
    const tagged = cat.tracking_type === 'tagged';
    const quantity = it.quantity ?? (tagged ? 1 : 0);
    if (tagged && quantity !== 1) throw badRequest('TAGGED_ONE', `Line ${n}: a tagged piece is one piece; add a line per piece.`);
    if (it.gross_weight_g != null && D(it.net_weight_g).gt(it.gross_weight_g)) throw badRequest('NET_ABOVE_GROSS', `Line ${n}: net weight is more than gross.`);
    const fine = grams(D(it.net_weight_g).mul(it.purity_pct).div(100));
    // Making charge: typed, else the category's (when in the purchase currency).
    const useCategory = it.making_charge_value === undefined && cat.making_charge_value != null && cat.currency_code === header.currency_code;
    const type = it.making_charge_type ?? (useCategory ? cat.making_charge_type : null);
    const value = it.making_charge_value !== undefined ? it.making_charge_value : useCategory ? s(cat.making_charge_value) : null;
    if (value != null && !type) throw badRequest('CHARGE_TYPE', `Line ${n}: choose per gram or per piece for the making charge.`);
    const making = value == null ? D(0) : money(type === 'per_gram' ? D(it.net_weight_g).mul(value) : D(Math.max(quantity, 1)).mul(value));
    let metal = null;
    if (header.settlement_type === 'money') {
      if (it.rate_per_g == null) throw badRequest('RATE_REQUIRED', `Line ${n}: enter the rate per fine gram.`);
      metal = money(fine.mul(it.rate_per_g));
    } else if (it.rate_per_g != null) {
      throw badRequest('NO_RATE', `Line ${n}: a ${header.settlement_type} purchase has no rate; the grams are owed.`);
    }
    rows.push({
      cat,
      metalValue: metal,
      data: {
        line_no: n,
        category_id: cat.id,
        purity_name: it.purity_name,
        purity_pct: it.purity_pct,
        description: it.description ?? null,
        design_no: it.design_no ?? null,
        quantity,
        gross_weight_g: it.gross_weight_g ?? it.net_weight_g,
        net_weight_g: it.net_weight_g,
        fine_weight_g: s(fine),
        making_charge_type: type,
        making_charge_value: value,
        making_amount: s(making),
        rate_per_g: it.rate_per_g ?? null,
        amount: s(metal == null ? making : metal.plus(making)),
      },
    });
  }
  return rows;
}

function totals(header, rows) {
  const sum = (f) => rows.reduce((t, r) => t.plus(r.data[f] ?? 0), D(0));
  const metal = rows.reduce((t, r) => t.plus(r.metalValue ?? 0), D(0));
  const making = sum('making_amount');
  const money = header.settlement_type === 'money';
  return {
    total_gross_weight_g: s(sum('gross_weight_g')),
    total_net_weight_g: s(sum('net_weight_g')),
    total_fine_weight_g: s(sum('fine_weight_g')),
    metal_amount: money ? s(metal) : null,
    making_amount: s(making),
    // Metal / unfixed: the money part known so far is the making charge (fixing adds to it).
    total_amount: s(money ? metal.plus(making) : making),
    fixed_weight_g: header.settlement_type === 'unfixed' ? '0' : null,
    fixing_status: header.settlement_type === 'unfixed' ? 'unfixed' : null,
  };
}

async function checkHeader(tx, location_id, h) {
  const party = await tx.party.findUnique({ where: { id: h.party_id }, select: { party_type: true, is_active: true } });
  if (!party?.is_active) throw badRequest('BAD_REFERENCE', 'Supplier not found or inactive.');
  if (!['supplier', 'both'].includes(party.party_type)) throw badRequest('NOT_SUPPLIER', 'This party is not a supplier.');
  const office = await tx.location.findUnique({ where: { id: location_id }, select: { is_active: true, currency_code: true } });
  if (!office?.is_active) throw badRequest('OFFICE_INACTIVE', 'This office is not active.');
  const currency_code = h.currency_code ?? office.currency_code;
  await assertCurrency(tx, currency_code);
  return { currency_code };
}

const headerData = (h) => ({
  party_id: h.party_id,
  supplier_invoice_no: h.supplier_invoice_no ?? null,
  purchase_date: h.purchase_date ?? new Date(),
  remarks: h.remarks ?? null,
});

// ---------------------------------------------------------------------------------------------
// Draft, edit, submit

export async function create(user, body) {
  const { items, location_id: requested, ...h } = body;
  const id = await prisma.$transaction(async (tx) => {
    const location_id = officeForNew(user, MODULE, requested);
    const { currency_code } = await checkHeader(tx, location_id, h);
    const header = { ...h, currency_code };
    const rows = await buildLines(tx, header, items);
    const p = await tx.jewellery_purchase.create({
      data: {
        purchase_no: await nextDocNo(tx, { docType: 'JP', locationId: location_id, at: h.purchase_date ?? new Date() }),
        location_id,
        metal: h.metal,
        settlement_type: h.settlement_type,
        currency_code,
        ...headerData(h),
        ...totals(header, rows),
        status: 'draft',
        created_by: user.id,
        updated_by: user.id,
      },
    });
    await tx.jewellery_purchase_item.createMany({ data: rows.map((r) => ({ ...r.data, purchase_id: p.id, created_by: user.id, updated_by: user.id })) });
    await submitTx(tx, user, p.id);
    await writeAudit(tx, { userId: user.id, action: 'create', tableName: TABLE, recordId: p.id, changes: { purchase_no: p.purchase_no, lines: rows.length } });
    return p.id;
  });
  return get(user, id);
}

async function draftFor(tx, user, id) {
  const p = await tx.jewellery_purchase.findUnique({ where: { id } });
  if (!p) throw notFound('Purchase not found.');
  assertOfficeAccess(user, MODULE, p.location_id, 'Purchase');
  if (p.status !== 'draft') throw badRequest('PURCHASE_STATUS', `This purchase is ${p.status}.`);
  const open = await openApproval(tx, id);
  if (open?.status === 'pending') throw conflict('APPROVAL_OPEN', 'This purchase is waiting for Finance; it cannot change now.');
  return { p, open };
}

/** Replaces header and lines of a draft (one sent back or rejected), then sends it again. */
export async function update(user, id, body) {
  const { items, ...h } = body;
  await prisma.$transaction(async (tx) => {
    const { p, open } = await draftFor(tx, user, id);
    if (open) await tx.approval_request.update({ where: { id: open.id }, data: { status: 'cancelled', decided_by: user.id, decided_at: new Date(), decision_note: 'edited' } });
    const { currency_code } = await checkHeader(tx, p.location_id, h);
    const header = { ...h, metal: p.metal, settlement_type: p.settlement_type, currency_code };
    const rows = await buildLines(tx, header, items);
    await tx.jewellery_purchase_item.deleteMany({ where: { purchase_id: id } });
    await tx.jewellery_purchase.update({ where: { id }, data: { currency_code, ...headerData(h), ...totals(header, rows), updated_at: new Date(), updated_by: user.id } });
    await tx.jewellery_purchase_item.createMany({ data: rows.map((r) => ({ ...r.data, purchase_id: id, created_by: user.id, updated_by: user.id })) });
    await submitTx(tx, user, id);
    await writeAudit(tx, { userId: user.id, action: 'update', tableName: TABLE, recordId: id, changes: { lines: rows.length } });
  });
  return get(user, id);
}

/** Every purchase goes to Finance (Admin may decide it too). */
async function submitTx(tx, user, id) {
  const p = await tx.jewellery_purchase.findUnique({ where: { id } });
  await requestApproval(tx, user, { module: MODULE, tableName: TABLE, recordId: id, action: 'create', proposedChanges: { purchase_no: p.purchase_no, total_amount: s(p.total_amount), fine_g: s(p.total_fine_weight_g) }, locationId: p.location_id, always: ROLES.FINANCE_MANAGER });
}

/** A rejected draft is sent to Finance again without changes. */
export async function resubmit(user, id) {
  await prisma.$transaction(async (tx) => {
    const { open } = await draftFor(tx, user, id);
    if (open) throw conflict('APPROVAL_OPEN', 'This purchase was sent back; edit it to send it again.');
    await submitTx(tx, user, id);
  });
  return get(user, id);
}

// ---------------------------------------------------------------------------------------------
// Approval: stock and ledger

async function approvePurchase(tx, actor, id) {
  const p = await tx.jewellery_purchase.findUnique({ where: { id } });
  if (p.status !== 'draft') throw badRequest('PURCHASE_STATUS', `This purchase is ${p.status}.`);
  const office = await tx.location.findUnique({ where: { id: p.location_id }, select: { code: true } });
  const lines = await tx.jewellery_purchase_item.findMany({ where: { purchase_id: id }, include: { jewellery_category: true }, orderBy: { line_no: 'asc' } });
  const now = new Date();
  for (const l of lines) {
    const cat = l.jewellery_category;
    const cost = l.amount;
    let stock;
    if (cat.tracking_type === 'tagged') {
      stock = await tx.jewellery_stock.create({
        data: {
          tag_no: await nextTag(tx, office.code, cat.code), category_id: cat.id, location_id: p.location_id, metal: p.metal,
          purity_name: l.purity_name, purity_pct: l.purity_pct, description: l.description, design_no: l.design_no, quantity: 1,
          gross_weight_g: l.gross_weight_g, net_weight_g: l.net_weight_g, making_charge_type: cat.making_charge_type, making_charge_value: cat.making_charge_value,
          supplier_party_id: p.party_id, cost_amount: cost, cost_currency_code: cost == null ? null : p.currency_code, status: 'in_stock', created_by: actor.id, updated_by: actor.id,
        },
      });
    } else {
      stock = await addToLot(tx, actor, {
        location_id: p.location_id, category_id: cat.id, metal: p.metal, purity_name: l.purity_name, purity_pct: l.purity_pct,
        gross: l.gross_weight_g, net: l.net_weight_g, quantity: l.quantity, cost, currency: p.currency_code,
      });
    }
    await tx.jewellery_purchase_item.update({ where: { id: l.id }, data: { stock_id: stock.id } });
    await tx.jewellery_stock_movement.create({
      data: {
        stock_id: stock.id, movement_type: 'purchase_in', to_location_id: p.location_id, purchase_item_id: l.id, quantity: l.quantity, weight_g: l.net_weight_g,
        moved_at: now, status: 'completed', approved_by: actor.id, approved_at: now, remarks: p.purchase_no, created_by: actor.id, updated_by: actor.id,
      },
    });
  }
  await tx.jewellery_purchase.update({ where: { id }, data: { status: 'approved', approved_by: actor.id, approved_at: now, updated_at: now, updated_by: actor.id } });
  await postSource(tx, actor, 'purchase', id);
  await autoAllocatePurchase(tx, actor, id); // open buy fixings of the supplier, oldest first
}

// ---------------------------------------------------------------------------------------------
// Cancel

/** Checks every line's stock can still go back (nothing sold, moved or counted). */
async function stockBack(tx, p, apply, actor) {
  const lines = await tx.jewellery_purchase_item.findMany({ where: { purchase_id: p.id }, orderBy: { line_no: 'asc' } });
  for (const l of lines) {
    const stock = await tx.jewellery_stock.findUnique({ where: { id: l.stock_id } });
    const where = `Line ${l.line_no}`;
    if (stock.status !== 'in_stock' || stock.location_id !== p.location_id) throw badRequest('STOCK_MOVED', `${where}: its stock is ${stock.status}; it cannot go back.`);
    await notCounting(tx, stock);
    if (await tx.jewellery_stock_movement.count({ where: { stock_id: stock.id, status: 'pending' } })) throw conflict('STOCK_BUSY', `${where}: its stock has a movement waiting.`);
    if (stock.tag_no) {
      const other = await tx.jewellery_stock_movement.count({ where: { stock_id: stock.id, movement_type: { not: 'purchase_in' }, status: 'completed' } });
      if (other) throw badRequest('STOCK_MOVED', `${where}: tag ${stock.tag_no} has moved since; it cannot go back.`);
    } else if (D(stock.net_weight_g ?? 0).minus(stock.reserved_weight_g ?? 0).lt(l.net_weight_g)) {
      throw badRequest('STOCK_MOVED', `${where}: the lot no longer has ${s(l.net_weight_g)} g.`);
    }
    if (!apply) continue;
    const now = new Date();
    let data;
    if (stock.tag_no) {
      data = { status: 'returned' };
    } else {
      const left = D(stock.net_weight_g).minus(l.net_weight_g);
      data = {
        net_weight_g: s(grams(left)),
        gross_weight_g: s(grams(D(stock.gross_weight_g ?? stock.net_weight_g).minus(l.gross_weight_g ?? l.net_weight_g))),
        quantity: Math.max(0, stock.quantity - (l.quantity ?? 0)),
        cost_amount: stock.cost_amount == null ? null : s(Prisma.Decimal.max(0, money(D(stock.cost_amount).minus(l.amount ?? 0)))),
      };
    }
    await tx.jewellery_stock.update({ where: { id: stock.id }, data: { ...data, updated_at: now, updated_by: actor.id } });
    await tx.jewellery_stock_movement.create({
      data: {
        stock_id: stock.id, movement_type: 'return_out', from_location_id: p.location_id, purchase_item_id: l.id, quantity: l.quantity, weight_g: l.net_weight_g,
        moved_at: now, status: 'completed', approved_by: actor.id, approved_at: now, remarks: `${p.purchase_no} cancelled`, created_by: actor.id, updated_by: actor.id,
      },
    });
  }
}

async function cancelApproved(tx, actor, id, reason) {
  const p = await tx.jewellery_purchase.findUnique({ where: { id } });
  if (p.status !== 'approved') return;
  if (D(p.paid_amount ?? 0).gt(0)) throw badRequest('PURCHASE_PAID', 'This purchase has payments; remove them first.');
  await stockBack(tx, p, true, actor);
  await tx.jewellery_purchase.update({ where: { id }, data: { status: 'cancelled', remarks: reason, updated_at: new Date(), updated_by: actor.id } });
  await postSource(tx, actor, 'purchase', id);
}

/** A draft is cancelled at once; an approved one with Finance approval (stock must be untouched). */
export async function cancel(user, id, { reason }) {
  const pending = await prisma.$transaction(async (tx) => {
    const p = await tx.jewellery_purchase.findUnique({ where: { id } });
    if (!p) throw notFound('Purchase not found.');
    assertOfficeAccess(user, MODULE, p.location_id, 'Purchase');
    if (p.status === 'cancelled') throw badRequest('PURCHASE_STATUS', 'This purchase is cancelled.');
    const open = await openApproval(tx, id);
    if (p.status === 'draft') {
      if (open) await tx.approval_request.update({ where: { id: open.id }, data: { status: 'cancelled', decided_by: user.id, decided_at: new Date(), decision_note: reason } });
      await tx.jewellery_purchase.update({ where: { id }, data: { status: 'cancelled', remarks: reason, updated_at: new Date(), updated_by: user.id } });
      await writeAudit(tx, { userId: user.id, action: 'cancel', tableName: TABLE, recordId: id, changes: { reason } });
      return false;
    }
    if (open) throw conflict('APPROVAL_OPEN', 'This purchase already has a request waiting.');
    if (p.fixed_weight_g != null && D(p.fixed_weight_g).gt(0)) throw badRequest('PURCHASE_FIXED', 'Fixings are allocated to this purchase; remove them first.');
    await stockBack(tx, p, false, user); // check now, so Finance gets a cancel that can work
    const request = await requestApproval(tx, user, { module: MODULE, tableName: TABLE, recordId: id, action: 'cancel', proposedChanges: { reason }, locationId: p.location_id, area: AREAS.MONEY });
    if (!request) await cancelApproved(tx, user, id, reason);
    await writeAudit(tx, { userId: user.id, action: 'cancel', tableName: TABLE, recordId: id, changes: { reason, approval: request ? 'pending' : 'none' } });
    return Boolean(request);
  });
  return { purchase: await get(user, id), pending };
}

registerApprovalHandler(TABLE, {
  approve: (tx, request, actor) => (request.action === 'cancel' ? cancelApproved(tx, actor, request.record_id, request.proposed_changes?.reason) : approvePurchase(tx, actor, request.record_id)),
  reject: async () => {}, // a rejected draft stays a draft (edit or resubmit); a rejected cancel changes nothing
  cancel: async () => {},
  // Taking a decision back. Rejected: nothing was changed. Approved: the purchase goes back to a draft waiting for approval: the fixings
  // allocated to it are released, its stock goes back to the supplier (checked: nothing sold, moved or counted since), the ledger
  // entry is removed; it needs no payments. An approved cancellation is undone by approving the purchase again (new stock records).
  canReopen: async (db, request) => {
    const p = await db.jewellery_purchase.findUnique({ where: { id: request.record_id } });
    if (!p) return false;
    if (request.status !== 'approved') return request.action === 'cancel' ? p.status === 'approved' : p.status === 'draft';
    if (request.action === 'cancel') return p.status === 'cancelled';
    if (p.status !== 'approved' || D(p.paid_amount ?? 0).gt(0)) return false;
    try {
      await stockBack(db, p, false, null);
      return true;
    } catch {
      return false;
    }
  },
  reopen: async () => {},
  reopenApproved: async (tx, request, actor) => {
    const id = request.record_id;
    if (request.action === 'cancel') {
      await tx.jewellery_purchase.update({ where: { id }, data: { status: 'draft', updated_at: new Date(), updated_by: actor.id } });
      return approvePurchase(tx, actor, id);
    }
    const p = await tx.jewellery_purchase.findUnique({ where: { id } });
    if (D(p.paid_amount ?? 0).gt(0)) throw badRequest('PURCHASE_PAID', 'This purchase has payments; remove them first.');
    const allocs = await tx.jewellery_fixing_allocation.findMany({ where: { purchase_id: id }, select: { fixing_id: true } });
    if (allocs.length) {
      await tx.jewellery_fixing_allocation.deleteMany({ where: { purchase_id: id } });
      await recomputePurchase(tx, actor, id);
      for (const fixingId of new Set(allocs.map((a) => a.fixing_id))) await refreshFixing(tx, actor, fixingId);
    }
    await stockBack(tx, await tx.jewellery_purchase.findUnique({ where: { id } }), true, actor);
    await tx.jewellery_purchase.update({ where: { id }, data: { status: 'draft', approved_by: null, approved_at: null, updated_at: new Date(), updated_by: actor.id } });
    await postSource(tx, actor, 'purchase', id);
  },
});

// ---------------------------------------------------------------------------------------------
// Reading

export async function get(user, id) {
  const p = await prisma.jewellery_purchase.findUnique({
    where: { id },
    include: {
      party: { select: { id: true, name: true } },
      location: { select: { id: true, code: true, name: true } },
      jewellery_purchase_item: { orderBy: { line_no: 'asc' }, include: { jewellery_category: { select: { id: true, code: true, name: true, tracking_type: true } }, jewellery_stock: { select: { id: true, tag_no: true } } } },
    },
  });
  if (!p) throw notFound('Purchase not found.');
  assertOfficeAccess(user, MODULE, p.location_id, 'Purchase');
  const { jewellery_purchase_item: items, ...rest } = p;
  return { ...rest, items, approval_request: await openApproval(prisma, id) };
}

export async function list(user, { search, status, settlement_type, party_id, metal, location_id, page, page_size }) {
  const where = {
    ...officeWhere(user, MODULE),
    ...(location_id && { location_id }),
    ...(status && { status }),
    ...(settlement_type && { settlement_type }),
    ...(party_id && { party_id }),
    ...(metal && { metal }),
    ...(search && { OR: [{ purchase_no: { contains: search, mode: 'insensitive' } }, { supplier_invoice_no: { contains: search, mode: 'insensitive' } }] }),
  };
  const [total, data] = await prisma.$transaction([
    prisma.jewellery_purchase.count({ where }),
    prisma.jewellery_purchase.findMany({ where, include: { party: { select: { id: true, name: true } } }, orderBy: [{ purchase_date: 'desc' }, { id: 'desc' }], skip: (page - 1) * page_size, take: page_size }),
  ]);
  return { total, page, page_size, data };
}
