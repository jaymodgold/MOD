import { z } from 'zod';
import { currencyCode, decimal, statusFilter } from '../../../utils/validation.js';

export { idParams } from '../../../utils/validation.js';

export const listQuery = z.object({ status: statusFilter });

// Min and max are in the typed terms of rate_mode: multiply = "1 unit = X base", divide = "1 base = X units".
const symbol = z.string().trim().max(8).transform((v) => v || null).nullable();
const rateLimit = decimal({ places: 8 }).refine((v) => Number(v) > 0, 'Must be more than 0.').nullable();
const rangeOk = (d) => d.min_rate == null || d.max_rate == null || Number(d.min_rate) <= Number(d.max_rate);
const rangeMsg = { message: 'The minimum rate cannot be above the maximum.', path: ['min_rate'] };
const currencyFields = {
  symbol,
  decimals: z.coerce.number().int().min(0).max(6),
  rate_mode: z.enum(['multiply', 'divide']),
  min_rate: rateLimit,
  max_rate: rateLimit,
};

export const createBody = z
  .object({
    code: currencyCode,
    name: z.string().trim().min(1).max(100),
    ...currencyFields,
    symbol: symbol.optional(),
    decimals: currencyFields.decimals.default(2),
    rate_mode: currencyFields.rate_mode.default('multiply'),
    min_rate: rateLimit.optional(),
    max_rate: rateLimit.optional(),
  })
  .refine(rangeOk, rangeMsg);

// The code is fixed once created (documents store it). The range is checked again in the service,
// against the values already saved.
export const updateBody = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  is_active: z.boolean().optional(),
  ...Object.fromEntries(Object.entries(currencyFields).map(([k, v]) => [k, v.optional()])),
});

export const ratesQuery = z.object({
  currency_code: currencyCode.optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  page: z.coerce.number().int().min(1).default(1),
  page_size: z.coerce.number().int().min(1).max(200).default(50),
});

// Stored as "1 foreign = X base" (rate_to_base). A screen may instead send typed_rate, the rate as
// people say it for this currency's mode (divide: "1 base = X foreign"); the server turns it around.
const positive = decimal({ places: 8 }).refine((v) => Number(v) > 0, 'Must be more than 0.');
const rateFields = {
  currency_code: currencyCode,
  rate_to_base: positive,
  typed_rate: positive,
  effective_at: z.coerce.date(),
};
const oneRate = (d) => (d.rate_to_base === undefined) !== (d.typed_rate === undefined);
const oneRateMsg = { message: 'Send either rate_to_base or typed_rate.', path: ['rate_to_base'] };
export const rateCreateBody = z
  .object({ ...rateFields, rate_to_base: positive.optional(), typed_rate: positive.optional() })
  .refine(oneRate, oneRateMsg);
export const rateUpdateBody = z
  .object({ ...rateFields, rate_to_base: positive.optional(), typed_rate: positive.optional(), effective_at: rateFields.effective_at.optional() })
  .omit({ currency_code: true })
  .refine((d) => d.rate_to_base === undefined || d.typed_rate === undefined, oneRateMsg);

export const lookupQuery = z.object({
  currency_code: currencyCode,
  at: z.coerce.date().optional(), // the document's date/time; default now
});
