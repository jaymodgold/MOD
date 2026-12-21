// Paid amounts follow the approved payment allocations (A13). Kept apart so sales, orders and
// repairs can refresh without importing the payments module.
import { D } from '../../../utils/weights.js';

const s = (v) => (v == null ? null : v.toString());
const counted = { jewellery_payment: { status: 'approved' } };

export function paymentStatus(paid, total) {
  const p = D(paid);
  if (p.lte(0)) return 'unpaid';
  const t = D(total ?? 0);
  if (p.lt(t)) return 'partly_paid';
  return p.eq(t) ? 'paid' : 'overpaid';
}

async function allocated(tx, where) {
  const r = await tx.jewellery_payment_allocation.aggregate({ where: { ...where, ...counted }, _sum: { amount: true } });
  return D(r._sum.amount ?? 0);
}

/**
 * What the approved returns of invoices gave back (the refund of each): the customer's debt for those goods is gone, as the
 * customer's ledger shows (the invoice is debited, the return credits its refund). What is still owed on an invoice is its
 * total less the old gold, the payments and this. A Map of invoice id → amount.
 */
export async function returnedOnMany(db, invoiceIds) {
  const rows = invoiceIds.length
    ? await db.jewellery_sale_return.groupBy({ by: ['invoice_id'], where: { invoice_id: { in: invoiceIds }, status: { in: ['approved', 'completed'] } }, _sum: { refund_amount: true } })
    : [];
  return new Map(rows.map((r) => [r.invoice_id, D(r._sum.refund_amount ?? 0)]));
}
export const returnedOn = async (db, invoiceId) => (await returnedOnMany(db, [invoiceId])).get(invoiceId) ?? D(0);

/**
 * Spreads an invoice's payments over its instalments, oldest due first. The plan covers what was
 * owed when it was made, so money paid before the plan is set aside first.
 */
export async function spreadInstallments(tx, invoiceId, now = new Date()) {
  const parts = await tx.jewellery_installment.findMany({ where: { invoice_id: invoiceId }, orderBy: [{ due_date: 'asc' }, { installment_no: 'asc' }] });
  if (!parts.length) return;
  const inv = await tx.jewellery_invoice.findUnique({ where: { id: invoiceId } });
  const planned = parts.reduce((t, p) => t.plus(p.amount), D(0));
  const before = D(inv.total_amount ?? 0).minus(inv.old_gold_amount ?? 0).minus(planned); // paid before the plan
  let left = D(inv.paid_amount ?? 0).minus(before.gt(0) ? before : 0);
  for (const p of parts) {
    const paid = left.lte(0) ? D(0) : left.lt(p.amount) ? left : D(p.amount);
    left = left.minus(paid);
    const status = paid.gte(p.amount) ? 'paid' : p.due_date < now ? 'overdue' : paid.gt(0) ? 'partly_paid' : 'due';
    if (!D(p.paid_amount).eq(paid) || p.status !== status) await tx.jewellery_installment.update({ where: { id: p.id }, data: { paid_amount: s(paid), status, updated_at: new Date() } });
  }
}

/** Invoice: its own allocations + its order's advances; old gold counts towards the total. */
export async function refreshInvoicePaid(tx, invoiceId) {
  const inv = await tx.jewellery_invoice.findUnique({ where: { id: invoiceId } });
  const paid = (await allocated(tx, { invoice_id: invoiceId })).plus(inv.order_id ? await allocated(tx, { order_id: inv.order_id }) : 0);
  await tx.jewellery_invoice.update({
    where: { id: invoiceId },
    data: { paid_amount: s(paid), payment_status: paymentStatus(paid.plus(inv.old_gold_amount ?? 0), inv.total_amount), metal_settled_weight_g: s(await settledGrams(tx, { invoice_id: invoiceId })) },
  });
  await spreadInstallments(tx, invoiceId);
}

export async function refreshOrderPaid(tx, orderId) {
  const paid = await allocated(tx, { order_id: orderId });
  await tx.jewellery_order.update({ where: { id: orderId }, data: { advance_amount: s(paid) } });
  const inv = await tx.jewellery_invoice.findFirst({ where: { order_id: orderId, status: { not: 'cancelled' } }, select: { id: true } });
  if (inv) await refreshInvoicePaid(tx, inv.id);
}

export async function refreshRepairPaid(tx, repairId) {
  const r = await tx.jewellery_repair.findUnique({ where: { id: repairId } });
  const paid = await allocated(tx, { repair_id: repairId });
  await tx.jewellery_repair.update({ where: { id: repairId }, data: { paid_amount: s(paid), payment_status: paymentStatus(paid, r.total_amount) } });
}

/** Money paid on a purchase; metal settled grams (approved metal payments) on purchases/invoices. */
async function settledGrams(tx, where) {
  const r = await tx.jewellery_payment_allocation.aggregate({ where: { ...where, ...counted }, _sum: { weight_g: true } });
  return D(r._sum.weight_g ?? 0);
}

export async function refreshPurchasePaid(tx, purchaseId) {
  const p = await tx.jewellery_purchase.findUnique({ where: { id: purchaseId } });
  const paid = await allocated(tx, { purchase_id: purchaseId });
  await tx.jewellery_purchase.update({ where: { id: purchaseId }, data: { paid_amount: s(paid), payment_status: paymentStatus(paid, p.total_amount), metal_settled_weight_g: s(await settledGrams(tx, { purchase_id: purchaseId })) } });
}

export async function refreshOldGoldPaid(tx, oldGoldId) {
  const og = await tx.jewellery_old_gold.findUnique({ where: { id: oldGoldId } });
  const paid = await allocated(tx, { old_gold_id: oldGoldId });
  await tx.jewellery_old_gold.update({ where: { id: oldGoldId }, data: { paid_amount: s(paid), payment_status: paymentStatus(paid, og.total_value) } });
}

/** A refund return is `completed` once paid in full (back to `approved` if a payment goes). */
export async function refreshReturnPaid(tx, returnId) {
  const r = await tx.jewellery_sale_return.findUnique({ where: { id: returnId } });
  if (!['approved', 'completed'].includes(r.status)) return;
  const paid = await allocated(tx, { sale_return_id: returnId });
  await tx.jewellery_sale_return.update({ where: { id: returnId }, data: { status: paid.gte(r.refund_amount ?? 0) ? 'completed' : 'approved' } });
}

export async function refreshTarget(tx, a) {
  if (a.invoice_id) await refreshInvoicePaid(tx, a.invoice_id);
  else if (a.order_id) await refreshOrderPaid(tx, a.order_id);
  else if (a.repair_id) await refreshRepairPaid(tx, a.repair_id);
  else if (a.purchase_id) await refreshPurchasePaid(tx, a.purchase_id);
  else if (a.old_gold_id) await refreshOldGoldPaid(tx, a.old_gold_id);
  else if (a.sale_return_id) await refreshReturnPaid(tx, a.sale_return_id);
}

/** A cancelled document frees its allocations: the money stays on the payment as an advance. */
export async function freeAllocations(tx, where) {
  await tx.jewellery_payment_allocation.deleteMany({ where });
}
