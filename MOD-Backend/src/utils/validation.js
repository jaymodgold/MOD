import { z } from 'zod';

/** Optional free text: trims, turns '' into null. */
export const optionalText = (max = 300) => z.string().trim().max(max).transform((v) => v || null).nullish();

export const optionalEmail = z.string().trim().email().nullish().or(z.literal('').transform(() => null));

export const idParams = z.object({ id: z.coerce.number().int().positive() });

/**
 * A decimal kept as text so it never passes through floating point.
 * Accepts "1250.375" or 1250.375; rejects more decimal places than the column has.
 */
export const decimal = ({ places, min = 0 } = {}) =>
  z
    .union([z.string(), z.number()])
    .transform((v) => String(v).trim())
    .refine((v) => new RegExp(`^-?\\d+(\\.\\d{1,${places}})?$`).test(v), {
      message: `Use a number with at most ${places} decimal places.`,
    })
    .refine((v) => min === null || Number(v) >= min, { message: `Must be ${min} or more.` });

export const currencyCode = z.string().trim().toUpperCase().length(3, 'Use a 3-letter currency code.');

export const statusFilter = z.enum(['active', 'inactive', 'all']).default('all');

export const paging = {
  page: z.coerce.number().int().min(1).default(1),
  page_size: z.coerce.number().int().min(1).max(200).default(50),
};
