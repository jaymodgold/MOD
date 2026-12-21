// One-time clean-up of stock costs after two fixes (2026-12-19). Dry run by default; --apply saves.
//  1. Unfixed purchases that are fully fixed now give their pieces a cost (before, the pieces stayed without one).
//  2. Completed melting/refining jobs: the outputs carried the whole input cost, but the lost grams are expensed
//     in Profit and losses as "weight loss"; so the outputs' cost is lowered by the lost grams' cost (loss fine g ×
//     input cost ÷ input fine g), shared in the same proportions. Only jobs whose outputs still carry the whole
//     input cost are touched, so running it twice changes nothing the second time.
//  3. Unfixed invoices whose bars have their own "other charges": the charges were ignored in the invoice's money
//     (total, ledger, valuation); they are counted now, so these invoices are recalculated (their totals change).
//  4. Purchases with a header discount or other charges: the pieces' cost now includes them (other charges added,
//     discount taken off, spread over the pieces by cost); these purchases are costed again.
//  5. Money saved with more decimals than its currency keeps (an XOF invoice with cents once XOF is set to 0 decimals):
//     fixings first, then invoices, are rounded to the currency's decimals; stock costs, the amount paid and the ledger
//     follow. Payments and swap charges are real money moved or already posted: they are listed, not changed.
//  6. Jewellery sales returns approved before 2026-12-21 (B34): their lines come back at what they were charged (the
//     invoice's discount shared over the lines) and the agent's commission goes back. A refund already paid for more than
//     the corrected amount is listed for review and left as it is.
// Pieces that were already sold or melted again keep what they passed on; check those by hand.
import { prisma } from '../src/config/prisma.js';
import { D } from '../src/utils/weights.js';
import { recomputeInvoice } from '../src/modules/bullion/invoices/valuation.js';
import { invoiceHasExtraDecimals, recostPieces, roundInvoiceMoney } from '../src/modules/bullion/invoices/invoices.service.js';
import { roundFixingMoney } from '../src/modules/bullion/fixings/fixings.service.js';
import { repairReturn } from '../src/modules/jewellery/sales/returns.js';
import { shareCost } from '../src/modules/bullion/processes/processes.js';
import { hasExtraDecimals, placesOf } from '../src/utils/places.js';

const apply = process.argv.includes('--apply');
const adminRole = await prisma.user_role.findFirst({ where: { role: { code: 'ADMIN' } }, select: { user_id: true } });
const admin = adminRole ? { id: adminRole.user_id } : null;
if (!admin) throw new Error('No Admin user found.');

try {
  // 1. fully fixed unfixed purchases
  const invoices = await prisma.bullion_invoice.findMany({
    where: { invoice_type: 'purchase', pricing_type: 'unfixed', fixing_status: 'fixed', status: { not: 'cancelled' } },
    select: { id: true, invoice_no: true, bullion_invoice_item: { select: { reception_item_id: true } } },
  });
  let withoutCost = 0;
  for (const inv of invoices) {
    const ids = inv.bullion_invoice_item.map((l) => l.reception_item_id).filter(Boolean);
    const missing = await prisma.bullion_inventory.count({ where: { reception_item_id: { in: ids }, item_type: { not: 'sample' }, cost_amount: null } });
    if (missing) {
      withoutCost += missing;
      console.log(`${inv.invoice_no}: ${missing} piece(s) without cost${apply ? ' -> costing' : ''}`);
      if (apply) await prisma.$transaction((tx) => recomputeInvoice(tx, { id: admin.id }, inv.id, 'recost', { check: false }));
    }
  }
  console.log(`Fully fixed unfixed purchases: ${invoices.length}; pieces without cost: ${withoutCost}`);

  // 3 is run after 1 and 2 below (see the end)
  // 2. completed jobs with a loss
  const jobs = await prisma.bullion_process.findMany({
    where: { status: 'completed', loss_fine_weight_g: { gt: 0 } },
    select: { id: true, process_no: true, input_fine_weight_g: true, loss_fine_weight_g: true, bullion_process_input: { select: { bullion_inventory: { select: { cost_amount: true } } } } },
  });
  let changed = 0;
  for (const j of jobs) {
    const inCosts = j.bullion_process_input.map((i) => i.bullion_inventory.cost_amount);
    if (inCosts.some((c) => c == null) || !D(j.input_fine_weight_g ?? 0).gt(0)) continue;
    const total = inCosts.reduce((t, c) => t.plus(c), D(0));
    const outs = await prisma.bullion_inventory.findMany({ where: { source_process_id: j.id }, orderBy: { id: 'asc' }, select: { id: true, stock_code: true, cost_amount: true } });
    if (!outs.length || outs.some((o) => o.cost_amount == null)) continue;
    const outTotal = outs.reduce((t, o) => t.plus(o.cost_amount), D(0));
    if (outTotal.minus(total).abs().gt(0.01)) continue; // already lowered, or changed since
    const cur = (await prisma.bullion_inventory.findFirst({ where: { source_process_id: j.id }, select: { cost_currency_code: true } }))?.cost_currency_code;
    const places = await placesOf(prisma, cur);
    const lossCost = D(j.loss_fine_weight_g).mul(total.div(j.input_fine_weight_g)).toDecimalPlaces(places);
    const shares = shareCost(total.minus(lossCost), outs.map((o) => D(o.cost_amount)), places);
    console.log(`${j.process_no}: outputs ${outTotal} -> ${total.minus(lossCost)} (weight loss ${lossCost})${apply ? '' : ' [dry run]'}`);
    changed += 1;
    if (apply) for (const [i, o] of outs.entries()) await prisma.bullion_inventory.update({ where: { id: o.id }, data: { cost_amount: shares[i] } });
  }
  console.log(`Completed jobs with a loss: ${jobs.length}; to lower: ${changed}${apply ? ' (done)' : ' (run with --apply to save)'}`);

  // 3. unfixed invoices with bar charges
  const charged = await prisma.bullion_invoice.findMany({
    where: { pricing_type: 'unfixed', status: { not: 'cancelled' }, bullion_invoice_item: { some: { other_charges: { not: null }, NOT: { other_charges: 0 } } } },
    select: { id: true, invoice_no: true, total_amount: true, fixing_status: true },
  });
  for (const inv of charged) {
    console.log(`${inv.invoice_no} (${inv.fixing_status}): bar charges counted now; total ${inv.total_amount ?? 'not known yet'}${apply ? ' -> recalculating' : ' [dry run]'}`);
    if (apply) await prisma.$transaction((tx) => recomputeInvoice(tx, { id: admin.id }, inv.id, 'bar charges', { check: false }));
  }
  console.log(`Unfixed invoices with bar charges: ${charged.length}${apply ? ' (done)' : ' (run with --apply to save)'}`);

  // 4. purchases with a header discount or other charges
  const adjusted = await prisma.bullion_invoice.findMany({
    where: { invoice_type: 'purchase', status: { not: 'cancelled' }, metal: { not: null }, OR: [{ discount_amount: { not: 0 } }, { other_charges: { not: 0 } }] },
    select: { id: true, invoice_no: true, discount_amount: true, other_charges: true },
  });
  for (const inv of adjusted) {
    console.log(`${inv.invoice_no}: discount ${inv.discount_amount ?? 0}, other charges ${inv.other_charges ?? 0} -> pieces costed again${apply ? '' : ' [dry run]'}`);
    if (apply) await prisma.$transaction((tx) => recostPieces(tx, { id: admin.id }, inv.id));
  }
  console.log(`Purchases with a header discount or other charges: ${adjusted.length}${apply ? ' (done)' : ' (run with --apply to save)'}`);

  // 5. money with more decimals than the currency keeps: fixings first (unfixed invoices are worked out from them)
  let fixingsDone = 0;
  for (const f of await prisma.bullion_fixing.findMany({ where: { status: { notIn: ['cancelled', 'rejected'] } }, select: { id: true, fixing_no: true, amount: true, currency_code: true }, orderBy: { id: 'asc' } })) {
    if (f.amount == null || !hasExtraDecimals(f.amount, await placesOf(prisma, f.currency_code))) continue;
    console.log(`${f.fixing_no}: amount ${f.amount} ${f.currency_code} has too many decimals${apply ? ' -> rounding' : ' [dry run]'}`);
    fixingsDone += 1;
    if (apply) await prisma.$transaction((tx) => roundFixingMoney(tx, { id: admin.id }, f.id));
  }
  let invoicesDone = 0;
  for (const inv of await prisma.bullion_invoice.findMany({ where: { status: { not: 'cancelled' } }, select: { id: true, invoice_no: true, total_amount: true, currency_code: true }, orderBy: { id: 'asc' } })) {
    if (!(await invoiceHasExtraDecimals(prisma, inv.id))) continue;
    console.log(`${inv.invoice_no}: total ${inv.total_amount ?? 'not known yet'} ${inv.currency_code} has too many decimals${apply ? ' -> rounding' : ' [dry run]'}`);
    invoicesDone += 1;
    if (apply) await prisma.$transaction((tx) => roundInvoiceMoney(tx, { id: admin.id }, inv.id));
  }
  console.log(`Fixings and invoices with too many decimals: ${fixingsDone} and ${invoicesDone}${apply ? ' (done)' : ' (run with --apply to save)'}`);
  // Listed only: a payment is money that moved, a swap charge is posted to the ledger.
  let payments = 0;
  for (const p of await prisma.bullion_payment.findMany({ where: { status: { not: 'cancelled' }, method: { not: 'metal' } }, select: { payment_no: true, amount: true, currency_code: true } })) {
    if (p.amount != null && hasExtraDecimals(p.amount, await placesOf(prisma, p.currency_code))) (payments += 1, console.log(`${p.payment_no}: ${p.amount} ${p.currency_code} (payment, not changed)`));
  }
  let swaps = 0;
  for (const c of await prisma.bullion_swap_charge.findMany({ where: { status: { not: 'cancelled' } }, select: { id: true, amount: true, currency_code: true } })) {
    if (c.amount != null && hasExtraDecimals(c.amount, await placesOf(prisma, c.currency_code))) swaps += 1;
  }
  console.log(`Not changed: ${payments} payment(s) and ${swaps} swap charge(s) with too many decimals`);

  // 6. jewellery returns approved before B34 (oldest first: a fixed commission per invoice goes back with the last return)
  let returnsDone = 0;
  let toReview = 0;
  for (const ret of await prisma.jewellery_sale_return.findMany({ where: { status: { in: ['approved', 'completed'] } }, select: { id: true }, orderBy: { id: 'asc' } })) {
    const plan = await prisma.$transaction((tx) => repairReturn(tx, { id: admin.id }, ret.id, { apply }));
    if (!plan) continue;
    if (plan.review) {
      toReview += 1;
      console.log(`${plan.return_no}: refund ${plan.refund.from} should be ${plan.refund.to} but ${plan.paid} is already paid: left as it is, check by hand`);
    }
    if (plan.refund && !plan.review) console.log(`${plan.return_no}: refund ${plan.refund.from} -> ${plan.refund.to}${apply ? '' : ' [dry run]'}`);
    if (plan.commission) console.log(`${plan.return_no}: agent commission given back ${plan.commission.from} -> ${plan.commission.to}${apply ? '' : ' [dry run]'}`);
    returnsDone += 1;
  }
  console.log(`Jewellery returns to correct: ${returnsDone} (of which ${toReview} left for review)${apply ? ' (done)' : ' (run with --apply to save)'}`);
} finally {
  await prisma.$disconnect();
}
