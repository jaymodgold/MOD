// Metal payments (A8.3): grams instead of money, settling unfixed invoices.
// - Out: the company gives chosen company stock records; their fine grams are the payment.
// - In: the party gives metal; a new company stock record is made at once.
// Stock movements (payment_out / payment_in) wait with the payment and count when it is approved.
import { nextDocNo } from '../../../utils/docNumbers.js';
import { badRequest } from '../../../utils/errors.js';
import { D, fineWeight } from '../../../utils/weights.js';
import { openGrams } from '../invoices/valuation.js';
import { usableStock } from '../stock/stock.service.js';

const s = (v) => (v == null ? null : v.toString());
const INVOICE_FOR = { in: 'sale', out: 'purchase' };

/** The metal fields of the payment, and the stock records paid out. */
export async function metalFields(tx, user, location_id, b) {
  if (b.direction === 'out') {
    const stocks = [];
    for (const id of new Set(b.inventory_ids ?? [])) {
      const st = await usableStock(tx, user, id);
      if (st.location_id !== location_id) throw badRequest('OTHER_OFFICE', `Stock ${st.stock_code} is in another office.`);
      if (st.owner_party_id) throw badRequest('NOT_COMPANY_STOCK', `Stock ${st.stock_code} belongs to a supplier/customer.`);
      if (st.metal !== b.metal) throw badRequest('METAL_MISMATCH', `Stock ${st.stock_code} is ${st.metal}.`);
      if (st.reception_item_id) {
        const item = await tx.bullion_reception_item.findUnique({ where: { id: st.reception_item_id }, select: { status: true } });
        if (item.status !== 'invoiced') throw badRequest('NOT_INVOICED', `Stock ${st.stock_code} is not bought yet.`);
      }
      stocks.push(st);
    }
    if (!stocks.length) throw badRequest('STOCK_REQUIRED', 'Choose the stock paid out.');
    const net = stocks.reduce((t, x) => t.plus(x.net_weight_g ?? 0), D(0));
    const fine = stocks.reduce((t, x) => t.plus(x.fine_weight_g ?? 0), D(0));
    return { stocks, fields: { metal_weight_g: s(net), metal_fine_weight_g: s(fine), purity_pct: net.gt(0) ? s(fine.div(net).mul(100).toDecimalPlaces(3)) : null } };
  }
  const fine = fineWeight(b.metal_weight_g, b.purity_pct);
  return { stocks: [], fields: { metal_weight_g: b.metal_weight_g, purity_pct: b.purity_pct, metal_fine_weight_g: s(fine) } };
}

/** Waiting stock movements for a new metal payment (and the received stock record). */
export async function metalStock(tx, user, payment, stocks, b) {
  const base = { payment_id: payment.id, moved_at: payment.paid_at, status: 'pending', created_by: user.id, updated_by: user.id };
  if (payment.direction === 'out') {
    for (const st of stocks) {
      await tx.bullion_inventory_movement.create({ data: { ...base, inventory_id: st.id, movement_type: 'payment_out', from_location_id: payment.location_id, weight_g: s(st.net_weight_g) } });
    }
    return;
  }
  const st = await tx.bullion_inventory.create({
    data: {
      stock_code: await nextDocNo(tx, { docType: 'ST', locationId: payment.location_id, at: payment.paid_at }),
      metal: payment.metal,
      location_id: payment.location_id,
      item_type: b.item_type ?? 'scrap',
      serial_no: b.serial_no ?? null,
      gross_weight_g: payment.metal_weight_g,
      net_weight_g: payment.metal_weight_g,
      purity_pct: payment.purity_pct,
      fine_weight_g: payment.metal_fine_weight_g,
      status: 'in_stock',
      remarks: `Received as payment ${payment.payment_no}`,
      created_by: user.id,
      updated_by: user.id,
    },
  });
  await tx.bullion_inventory_movement.create({ data: { ...base, inventory_id: st.id, movement_type: 'payment_in', to_location_id: payment.location_id, weight_g: s(st.net_weight_g) } });
}

/** Stock follows the payment's status: approved counts; rejected/cancelled undoes. */
export async function metalStatus(tx, user, payment, from, to) {
  const now = new Date();
  const moves = await tx.bullion_inventory_movement.findMany({ where: { payment_id: payment.id, movement_type: { in: ['payment_out', 'payment_in'] } }, orderBy: { id: 'asc' } });
  const first = moves.filter((m) => m.movement_type === (payment.direction === 'out' ? 'payment_out' : 'payment_in'));
  if (to === 'approved') {
    await tx.bullion_inventory_movement.updateMany({ where: { id: { in: first.map((m) => m.id) } }, data: { status: 'completed', approved_by: user.id, approved_at: now } });
    if (payment.direction === 'out') {
      await tx.bullion_inventory.updateMany({ where: { id: { in: first.map((m) => m.inventory_id) } }, data: { status: 'used_as_payment', updated_at: now, updated_by: user.id } });
    }
    return;
  }
  if (from === 'pending') {
    // Never counted: the movements are rejected; received metal was never ours.
    await tx.bullion_inventory_movement.updateMany({ where: { id: { in: first.map((m) => m.id) } }, data: { status: 'rejected' } });
    if (payment.direction === 'in') await tx.bullion_inventory.updateMany({ where: { id: { in: first.map((m) => m.inventory_id) } }, data: { status: 'returned', updated_at: now } });
    return;
  }
  // An approved payment cancelled: the stock goes back the other way, with its own movement.
  for (const m of first) {
    const stock = await tx.bullion_inventory.findUnique({ where: { id: m.inventory_id } });
    if (payment.direction === 'in' && stock.status !== 'in_stock') {
      throw badRequest('STOCK_USED', `Stock ${stock.stock_code} received with this payment is ${stock.status}; it cannot be given back.`);
    }
    await tx.bullion_inventory_movement.create({
      data: {
        inventory_id: m.inventory_id,
        payment_id: payment.id,
        movement_type: payment.direction === 'out' ? 'payment_in' : 'payment_out',
        ...(payment.direction === 'out' ? { to_location_id: payment.location_id } : { from_location_id: payment.location_id }),
        weight_g: m.weight_g,
        moved_at: now,
        status: 'completed',
        approved_by: user.id,
        approved_at: now,
        remarks: 'Payment cancelled',
        created_by: user.id,
        updated_by: user.id,
      },
    });
    await tx.bullion_inventory.update({ where: { id: m.inventory_id }, data: { status: payment.direction === 'out' ? 'in_stock' : 'returned', updated_at: now, updated_by: user.id } });
  }
}

// ---------------------------------------------------------------------------------------------
// Allocations in fine grams

/** Grams already taken on an invoice by metal payments that count or wait. */
async function metalTaken(tx, invoiceId) {
  const sum = await tx.bullion_payment_allocation.aggregate({
    where: { invoice_id: invoiceId, bullion_payment: { method: 'metal', status: 'pending' } },
    _sum: { weight_g: true },
  });
  return D(sum._sum.weight_g ?? 0);
}

/** Open grams for metal: not fixed, not settled, not taken by a waiting metal payment. */
export async function metalRoom(tx, inv) {
  return openGrams(inv).minus(await metalTaken(tx, inv.id));
}

export async function metalAllocation(tx, payment, { invoice_id, weight_g }) {
  if (weight_g == null) throw badRequest('WEIGHT_REQUIRED', 'A metal payment is allocated in fine grams.');
  const inv = await tx.bullion_invoice.findUnique({ where: { id: invoice_id } });
  if (!inv || inv.status === 'cancelled') throw badRequest('BAD_REFERENCE', 'Invoice not found or cancelled.');
  if (inv.party_id !== payment.party_id || inv.invoice_type !== INVOICE_FOR[payment.direction] || inv.metal !== payment.metal) {
    throw badRequest('INVOICE_MISMATCH', `Invoice ${inv.invoice_no} is not a ${payment.metal} ${INVOICE_FOR[payment.direction]} of this supplier/customer.`);
  }
  if (inv.pricing_type !== 'unfixed') throw badRequest('INVOICE_NOT_UNFIXED', `Invoice ${inv.invoice_no} is fixed price; metal settles unfixed invoices only.`);
  const room = await metalRoom(tx, inv);
  if (D(weight_g).gt(room)) throw badRequest('INVOICE_EXCEEDED', `Invoice ${inv.invoice_no} has only ${room} g open.`);
  return { invoice_id, weight_g: s(weight_g), exceeds_limit: false };
}

export async function metalUnallocated(tx, payment) {
  const sum = await tx.bullion_payment_allocation.aggregate({ where: { payment_id: payment.id }, _sum: { weight_g: true } });
  return D(payment.metal_fine_weight_g ?? 0).minus(sum._sum.weight_g ?? 0);
}

/** Oldest open unfixed invoices of the party and metal first. */
export async function metalCandidates(tx, payment) {
  return tx.bullion_invoice.findMany({
    where: {
      party_id: payment.party_id,
      metal: payment.metal,
      invoice_type: INVOICE_FOR[payment.direction],
      pricing_type: 'unfixed',
      status: { not: 'cancelled' },
      fixing_status: { in: ['unfixed', 'partly_fixed'] },
    },
    orderBy: [{ invoice_date: 'asc' }, { id: 'asc' }],
  });
}
