import { z } from 'zod';
import { currencyCode, decimal, optionalText, paging } from '../../../utils/validation.js';

export { idParams } from '../../../utils/validation.js';

const id = z.coerce.number().int().positive();
const grams = decimal({ places: 3 }).refine((v) => Number(v) > 0, 'More than 0.');
const rate = decimal({ places: 4 }).refine((v) => Number(v) > 0, 'More than 0.');

export const allocParams = z.object({ id, allocId: id });

const fields = {
  party_id: id,
  fixed_at: z.coerce.date().optional(),
  weight_g: grams,
  rate_per_g: decimal({ places: 8 }).refine((v) => Number(v) > 0, 'More than 0.'), // the agreed rate (8 decimals: worked out from a weight-type rate); the screen pre-fills /suggested-rate
  metal_rate_id: id.nullish(), // the rate-table row it was taken from, if any
  remarks: optionalText(1000),
};

export const createBody = z.object({
  location_id: id.optional(),
  metal: z.enum(['gold', 'silver']),
  fixing_type: z.enum(['buy', 'sell']), // buy → purchase invoices, sell → sale invoices
  currency_code: currencyCode.optional(), // default: the office's currency
  auto_allocate: z.boolean().default(true),
  // Typed allocations (the screen's table); when given they replace auto-allocation.
  allocations: z.array(z.object({ invoice_id: id, weight_g: grams })).max(200).optional(),
  // Quoted for a weight type (Setup): rate_typed is the rate for its grams; rate_per_g is worked out from it.
  weight_type_id: id.nullish(),
  rate_typed: rate.nullish(),
  ...fields,
});

export const openQuery = z.object({
  party_id: id,
  metal: z.enum(['gold', 'silver']),
  fixing_type: z.enum(['buy', 'sell']),
  location_id: id.optional(),
  currency_code: currencyCode.optional(),
});

// Metal, type, office and currency are fixed once saved.
export const updateBody = z.object(fields).partial();

export const allocateBody = z.object({ invoice_id: id, weight_g: grams });

export const cancelBody = z.object({ reason: z.string().trim().min(1, 'Give a reason.').max(1000) });

export const suggestQuery = z.object({
  metal: z.enum(['gold', 'silver']),
  fixing_type: z.enum(['buy', 'sell']),
  location_id: id,
  currency_code: currencyCode.optional(), // a currency other than the office's: the company rate sheet in that currency
  rate_session: z.enum(['am', 'pm']).optional(),
});

export const listQuery = z.object({
  search: z.string().trim().max(100).optional(),
  metal: z.enum(['gold', 'silver']).optional(),
  fixing_type: z.enum(['buy', 'sell']).optional(),
  status: z.enum(['pending', 'open', 'partly_allocated', 'allocated', 'rejected', 'cancelled']).optional(),
  party_id: id.optional(),
  location_id: id.optional(),
  invoice_id: id.optional(), // fixings allocated to this invoice
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  ...paging,
});
