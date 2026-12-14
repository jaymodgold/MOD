import { z } from 'zod';
import { passwordSchema } from '../../../utils/password.js';

const optionalText = z.string().trim().max(200).transform((v) => v || null).nullish();
const optionalId = z.coerce.number().int().positive().nullish();

export const roleAssignment = z.object({
  role_code: z.string().trim().toUpperCase(),
  module: z.enum(['bullion', 'jewellery', 'all']),
});

export const idParams = z.object({ id: z.coerce.number().int().positive() });

export const listQuery = z.object({
  search: z.string().trim().max(100).optional(),
  status: z.enum(['active', 'inactive', 'all']).default('all'),
  location_id: z.coerce.number().int().positive().optional(),
});

export const createBody = z.object({
  first_name: z.string().trim().min(1).max(100),
  last_name: z.string().trim().min(1).max(100),
  username: z
    .string()
    .trim()
    .toLowerCase()
    .min(3)
    .max(50)
    .regex(/^[a-z0-9._-]+$/, 'Use letters, numbers, dot, dash or underscore.'),
  phone: optionalText,
  email: z.string().trim().email().nullish().or(z.literal('').transform(() => null)),
  location_id: optionalId,
  department_id: optionalId,
  temporary_password: passwordSchema,
  roles: z.array(roleAssignment).min(1, 'Give at least one role.'),
});

export const updateBody = createBody
  .omit({ username: true, temporary_password: true, roles: true })
  .partial()
  .extend({ is_active: z.boolean().optional() });

export const rolesBody = z.object({ roles: z.array(roleAssignment).min(1, 'Give at least one role.') });

export const resetPasswordBody = z.object({ temporary_password: passwordSchema });
