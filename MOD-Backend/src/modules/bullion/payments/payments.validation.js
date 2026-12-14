import { z } from 'zod';
import { decimal, optionalText, paging } from '../../../utils/validation.js';

export { idParams } from '../../../utils/validation.js';

const id = z.coerce.number().int().positive();
const positiveMoney = decimal({ places: 2 }).refine((v) => Number(v) > 0, 'More than 0.');

export const allocParams = z.object({ id, allocId: id });

/** exchange_rate: payment currency → invoice currency; empty → the same-day rates. */
const grams = decimal({ places: 3 }).refine((v) => Number(v) > 0, 'More than 0.');

export const allocationBody = z.object({
  invoice_id: id,
  amount: positiveMoney.nullish(), // money payments: in the payment's currency
  exchange_rate: decimal({ places: 8 })
    .refine((v) => Number(v) > 0, 'More than 0.')
    .nullish(),
  weight_g: grams.nullish(), // metal payments: fine grams
});

export const createBody = z
  .object({
    location_id: id.optional(),
    direction: z.enum(['in', 'out']), // in: received from the party; out: paid to the party
    method: z.enum(['cash', 'bank_transfer', 'cheque', 'mobile_money', 'metal']),
    party_id: id.nullish(),
    agent_id: id.nullish(),
    account_id: id.nullish(), // money payments
    amount: positiveMoney.nullish(), // money payments
    // Metal payments. Out: the company stock records given; in: the metal received.
    metal: z.enum(['gold', 'silver']).nullish(),
    inventory_ids: z.array(id).max(200).optional(),
    metal_weight_g: grams.nullish(),
    purity_pct: decimal({ places: 3 })
      .refine((v) => Number(v) > 0 && Number(v) <= 100, 'Between 0 and 100.')
      .nullish(),
    item_type: z.enum(['bar', 'scrap']).optional(),
    serial_no: optionalText(100),
    paid_at: z.coerce.date().optional(),
    bank_name: optionalText(200),
    reference_no: optionalText(100),
    remarks: optionalText(1000),
    auto_allocate: z.boolean().default(true), // oldest open invoices first, unless allocations are sent
    allocations: z.array(allocationBody).max(200).optional(),
  })
  .superRefine((b, ctx) => {
    if (Boolean(b.party_id) === Boolean(b.agent_id)) {
      ctx.addIssue({ code: 'custom', path: ['party_id'], message: 'Choose a supplier/customer or an agent.' });
    }
    if (b.agent_id && b.allocations?.length) {
      ctx.addIssue({ code: 'custom', path: ['allocations'], message: 'Agent payments are not allocated to invoices.' });
    }
    const need = (cond, path, message) => cond && ctx.addIssue({ code: 'custom', path: [path], message });
    if (b.method === 'metal') {
      need(!b.party_id, 'party_id', 'A metal payment is with a supplier/customer.');
      need(!b.metal, 'metal', 'Choose the metal.');
      need(b.direction === 'out' && !b.inventory_ids?.length, 'inventory_ids', 'Choose the stock paid out.');
      need(b.direction === 'in' && (!b.metal_weight_g || !b.purity_pct), 'metal_weight_g', 'Enter the weight and purity received.');
      need((b.allocations ?? []).some((a) => a.weight_g == null), 'allocations', 'Allocate metal in fine grams.');
    } else {
      need(!b.account_id, 'account_id', 'Choose the account.');
      need(!b.amount, 'amount', 'Enter the amount.');
      need((b.allocations ?? []).some((a) => a.amount == null), 'allocations', 'Enter each allocated amount.');
    }
  });

export const cancelBody = z.object({ reason: z.string().trim().min(1, 'Give a reason.').max(1000) });

export const listQuery = z.object({
  search: z.string().trim().max(100).optional(),
  direction: z.enum(['in', 'out']).optional(),
  method: z.enum(['cash', 'bank_transfer', 'cheque', 'mobile_money', 'metal']).optional(),
  status: z.enum(['pending', 'approved', 'rejected', 'cancelled']).optional(),
  party_id: id.optional(),
  agent_id: id.optional(),
  account_id: id.optional(),
  location_id: id.optional(),
  invoice_id: id.optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  ...paging,
});

export const openInvoicesQuery = z.object({ party_id: id, direction: z.enum(['in', 'out']), location_id: id.optional() });
