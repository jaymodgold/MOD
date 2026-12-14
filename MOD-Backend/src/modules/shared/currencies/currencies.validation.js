import { z } from 'zod';
import { currencyCode, decimal, statusFilter } from '../../../utils/validation.js';

export { idParams } from '../../../utils/validation.js';

export const listQuery = z.object({ status: statusFilter });

export const createBody = z.object({
  code: currencyCode,
  name: z.string().trim().min(1).max(100),
});

// The code is fixed once created (documents store it).
export const updateBody = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  is_active: z.boolean().optional(),
});

export const ratesQuery = z.object({
  currency_code: currencyCode.optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  page: z.coerce.number().int().min(1).default(1),
  page_size: z.coerce.number().int().min(1).max(200).default(50),
});

// Typed as "1 foreign = X base".
const rateFields = {
  currency_code: currencyCode,
  rate_to_base: decimal({ places: 8 }).refine((v) => Number(v) > 0, 'Must be more than 0.'),
  effective_at: z.coerce.date(),
};
export const rateCreateBody = z.object(rateFields);
export const rateUpdateBody = z.object(rateFields).omit({ currency_code: true }).partial();

export const lookupQuery = z.object({
  currency_code: currencyCode,
  at: z.coerce.date().optional(), // the document's date/time; default now
});
