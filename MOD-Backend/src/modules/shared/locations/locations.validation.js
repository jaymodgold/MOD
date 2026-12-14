import { z } from 'zod';

const optionalText = z.string().trim().max(300).transform((v) => v || null).nullish();

export const idParams = z.object({ id: z.coerce.number().int().positive() });

export const listQuery = z.object({
  status: z.enum(['active', 'inactive', 'all']).default('all'),
  search: z.string().trim().max(100).optional(),
});

export const createBody = z.object({
  code: z.string().trim().toUpperCase().min(1).max(20),
  name: z.string().trim().min(1).max(150),
  address: optionalText,
  city: optionalText,
  country: optionalText,
  phone: optionalText,
  email: z.string().trim().email().nullish().or(z.literal('').transform(() => null)),
  manager_id: z.coerce.number().int().positive().nullish(),
  currency_code: z.string().trim().toUpperCase().length(3, 'Use a 3-letter currency code.'),
  bullion_inventory_only: z.boolean().default(false),
});

export const updateBody = createBody
  .partial()
  .extend({ bullion_inventory_only: z.boolean().optional(), is_active: z.boolean().optional() });
