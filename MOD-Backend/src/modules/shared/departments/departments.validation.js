import { z } from 'zod';

export const idParams = z.object({ id: z.coerce.number().int().positive() });

export const listQuery = z.object({
  location_id: z.coerce.number().int().positive().optional(),
  status: z.enum(['active', 'inactive', 'all']).default('all'),
});

export const createBody = z.object({
  location_id: z.coerce.number().int().positive(),
  code: z.string().trim().toUpperCase().min(1).max(20),
  name: z.string().trim().min(1).max(150),
});

// The office of a department is fixed once created (users and records point to the pair).
export const updateBody = createBody.omit({ location_id: true }).partial().extend({ is_active: z.boolean().optional() });
