import { z } from 'zod';
import { optionalEmail, optionalText, paging, statusFilter } from '../../../utils/validation.js';

export { idParams } from '../../../utils/validation.js';

export const PARTY_TYPES = ['supplier', 'customer', 'both'];

export const listQuery = z.object({
  search: z.string().trim().max(100).optional(),
  party_type: z.enum(PARTY_TYPES).optional(),
  entity_type: z.enum(['individual', 'company']).optional(),
  approval_status: z.enum(['pending', 'approved', 'rejected']).optional(),
  agent_id: z.coerce.number().int().positive().optional(),
  status: statusFilter,
  ...paging,
});

export const duplicatesQuery = z
  .object({
    name: z.string().trim().max(200).optional(),
    phone: z.string().trim().max(50).optional(),
    exclude_id: z.coerce.number().int().positive().optional(),
  })
  .refine((v) => v.name || v.phone, { message: 'Give a name or a phone.' });

const fields = {
  party_type: z.enum(PARTY_TYPES),
  entity_type: z.enum(['individual', 'company']),
  name: z.string().trim().min(1).max(200),
  contact_person: optionalText(200),
  phone: optionalText(50),
  email: optionalEmail,
  address: optionalText(),
  city: optionalText(100),
  country: optionalText(100),
  agent_id: z.coerce.number().int().positive().nullish(),
};

export const createBody = z.object(fields);
export const updateBody = z.object(fields).partial().extend({ is_active: z.boolean().optional() });
