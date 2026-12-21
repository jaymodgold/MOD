import { z } from 'zod';
import { currencyCode, decimal, optionalText, paging } from '../../../utils/validation.js';

export { idParams } from '../../../utils/validation.js';

const id = z.coerce.number().int().positive();
const weight = decimal({ places: 3 }).nullish();
const money = decimal({ places: 2 }).nullish();
const signedMoney = decimal({ places: 2, min: null }).nullish();
const perGram = decimal({ places: 8 }).nullish(); // a rate per gram: 8 decimals (a rate typed for a weight type is divided by its grams)

/*
 * A line is gold/silver (metal) or service (a fee).
 * - Purchase metal lines take a received piece (reception_item_id); sale metal lines take a stock
 *   record (inventory_id).
 * - value_source says which weights a purchase line uses: declared, office, lab (latest report)
 *   or manual (typed here).
 * - rate_per_g empty on a fixed-price invoice → the day's office rate (buy for purchase, sell for
 *   sale). On an edit, an existing line (sent with its id) keeps its rate.
 */
const line = z
  .object({
    id: id.optional(), // an existing line, when editing
    line_type: z.enum(['gold', 'silver', 'service']),
    description: optionalText(300),
    reception_item_id: id.nullish(),
    inventory_id: id.nullish(),
    value_source: z.enum(['declared', 'office', 'lab', 'manual']).nullish(),
    gross_weight_g: weight,
    net_weight_g: weight,
    purity_pct: decimal({ places: 3 })
      .refine((v) => Number(v) <= 100, 'At most 100.')
      .nullish(),
    rate_per_g: perGram,
    premium_per_g: decimal({ places: 4, min: null }).nullish(),
    other_charges: signedMoney,
    amount: money, // service lines only
  })
  .superRefine((l, ctx) => {
    if (l.line_type === 'service') {
      if (l.amount == null) ctx.addIssue({ code: 'custom', path: ['amount'], message: 'Enter the amount of the fee.' });
      if (!l.description) ctx.addIssue({ code: 'custom', path: ['description'], message: 'Describe the fee.' });
      if (l.reception_item_id || l.inventory_id) ctx.addIssue({ code: 'custom', path: ['line_type'], message: 'A fee has no piece or stock.' });
    } else if (l.reception_item_id && l.inventory_id) {
      ctx.addIssue({ code: 'custom', path: ['inventory_id'], message: 'Choose a received piece or a stock record, not both.' });
    }
  });

const header = {
  invoice_date: z.coerce.date().optional(),
  due_date: z.coerce.date().nullish(),
  party_id: id,
  agent_id: id.nullish(), // ignored: the agent is the supplier/customer's own agent
  currency_code: currencyCode.optional(), // default: the office's currency
  rate_session: z.enum(['am', 'pm']).optional(), // which session the default rate comes from
  discount_amount: money,
  other_charges: signedMoney, // positive adds, negative deducts
  commission_per_gram: perGram, // empty → the agent's rate (same currency only)
  // Unfixed only: margin % (required on create) and provisional rate (empty → the day's rate).
  margin_pct: decimal({ places: 4 })
    .refine((v) => Number(v) <= 100, 'At most 100.')
    .nullish(),
  provisional_rate_per_g: perGram,
  // The rate was typed for a weight type of Setup (like a price fixing): the type and the rate for its grams.
  // The rates per gram on the lines (or the provisional rate) stay what every total uses.
  weight_type_id: id.nullish(),
  rate_typed: decimal({ places: 4 }).refine((v) => Number(v) > 0, 'More than 0.').nullish(),
  // Unfixed only: swap terms; empty → copied from the party's setting or the default swap rate.
  swap_basis: z.enum(['invoice', 'net_position']).optional(),
  swap_pct: decimal({ places: 4, min: null }).nullish(),
  swap_free_days: z.coerce.number().int().min(0).max(3650).optional(),
  swap_rate_session: z.enum(['am', 'pm']).optional(),
  // Ledger engagement (purchases): true = the agreed carat is provisional and the invoice is
  // settled on the lab result (relicat); false = the agreed carat is final. Default true.
  lab_engagement: z.boolean().optional(),
  remarks: optionalText(1000),
  lines: z.array(line).min(1, 'Add at least one line.').max(300),
};

// A purchase invoice can bring its own bars: a reception is made for them with the invoice. Weight and
// agreed carat are required (the price needs a purity); the rest are the usual per-line values.
const newBar = z.object({
  weight_g: decimal({ places: 3 }).refine((v) => Number(v) > 0, 'More than 0.'),
  karat: decimal({ places: 3 }).refine((v) => Number(v) > 0 && Number(v) <= 24, 'Between 0 and 24.'),
  value_source: z.enum(['declared', 'manual']).nullish(),
  rate_per_g: perGram,
  premium_per_g: decimal({ places: 4, min: null }).nullish(),
  other_charges: signedMoney,
});

// A reception made on its own from the purchase invoice screen (bars read from files): the bars are
// then added to the invoice like any received bar.
export const newReceptionBody = z.object({
  location_id: id.optional(),
  metal: z.enum(['gold', 'silver']),
  party_id: id,
  bars: z.array(newBar.pick({ weight_g: true, karat: true })).min(1, 'Add at least one bar.').max(200),
});

export const createBody = z.object({
  location_id: id.optional(), // Admin, Accounts and Finance choose the office
  invoice_type: z.enum(['purchase', 'sale']),
  metal: z.enum(['gold', 'silver']).nullish(), // empty only for a fee-only (service) invoice
  pricing_type: z.enum(['fixed', 'unfixed']),
  ...header,
  lines: z.array(line).max(300).default([]),
  new_bars: z.array(newBar).max(200).optional(),
}).superRefine((b, ctx) => {
  if (b.lines.length + (b.new_bars?.length ?? 0) < 1) ctx.addIssue({ code: 'custom', path: ['lines'], message: 'Add at least one line.' });
  if (b.pricing_type === 'unfixed' && b.margin_pct == null) {
    ctx.addIssue({ code: 'custom', path: ['margin_pct'], message: 'Enter the margin % of the unfixed invoice.' });
  }
});

// A new provisional rate and/or margin %; an empty rate takes the latest rate now.
export const revalueBody = z.object({
  provisional_rate_per_g: perGram,
  margin_pct: decimal({ places: 4 })
    .refine((v) => Number(v) <= 100, 'At most 100.')
    .nullish(),
  weight_type_id: id.nullish(),
  rate_typed: decimal({ places: 4 }).refine((v) => Number(v) > 0, 'More than 0.').nullish(),
  rate_session: z.enum(['am', 'pm']).optional(),
  remarks: optionalText(500),
});

// Number, type, metal, pricing and office are fixed once saved. PUT replaces header and lines.
export const updateBody = z.object(header);

export const cancelBody = z.object({ reason: z.string().trim().min(1, 'Give a reason.').max(1000) });

export const listQuery = z.object({
  search: z.string().trim().max(100).optional(),
  invoice_type: z.enum(['purchase', 'sale']).optional(),
  metal: z.enum(['gold', 'silver']).optional(),
  pricing_type: z.enum(['fixed', 'unfixed']).optional(),
  status: z.enum(['provisional', 'final', 'cancelled']).optional(),
  payment_status: z.enum(['unpaid', 'partly_paid', 'paid', 'overpaid']).optional(),
  party_id: id.optional(),
  location_id: id.optional(),
  reception_id: id.optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  ...paging,
});

export const openBarsQuery = z.object({ party_id: id, metal: z.enum(['gold', 'silver']), location_id: id.optional(), invoice_id: id.optional() });
export const openStockQuery = z.object({ metal: z.enum(['gold', 'silver']), location_id: id.optional(), invoice_id: id.optional() });
