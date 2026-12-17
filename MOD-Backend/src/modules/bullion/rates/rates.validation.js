import { z } from 'zod';
import { currencyCode, decimal, paging } from '../../../utils/validation.js';

export { idParams } from '../../../utils/validation.js';

const metal = z.enum(['gold', 'silver']);
const session = z.enum(['am', 'pm']);
const positiveRate = decimal({ places: 4 }).refine((v) => Number(v) > 0, 'Must be more than 0.');

export const rateBody = z.object({
  metal,
  location_id: z.coerce.number().int().positive().nullish(), // empty = company rate
  currency_code: currencyCode,
  rate_unit: z.enum(['gram', 'ounce', 'tola', 'kg']),
  weight_type_id: z.coerce.number().int().positive().nullish(), // the rate is for this weight type (Setup); its grams are copied onto the rate
  rate_session: session,
  buy_rate: positiveRate,
  sell_rate: positiveRate,
  effective_at: z.coerce.date().optional(), // default now
});

// The quick grid sends several rates at once (all saved or none).
export const batchBody = z.object({ rates: z.array(rateBody).min(1).max(50) });

export const listQuery = z.object({
  metal: metal.optional(),
  location_id: z.union([z.literal('company'), z.coerce.number().int().positive()]).optional(),
  currency_code: currencyCode.optional(),
  rate_session: session.optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  ...paging,
});

export const lookupQuery = z
  .object({
    metal,
    location_id: z.coerce.number().int().positive().optional(),
    currency_code: currencyCode.optional(), // company rate in this currency, when no office
    at: z.coerce.date().optional(),
    rate_session: session.optional(),
  })
  .refine((v) => v.location_id || v.currency_code, { message: 'Give an office or a currency.' });

export const currentQuery = z.object({ location_id: z.coerce.number().int().positive().optional() });
