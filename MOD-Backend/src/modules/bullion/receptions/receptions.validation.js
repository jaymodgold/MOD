import { z } from 'zod';
import { decimal, optionalText, paging } from '../../../utils/validation.js';

export { idParams } from '../../../utils/validation.js';

export const itemParams = z.object({
  id: z.coerce.number().int().positive(),
  itemId: z.coerce.number().int().positive(),
});

const weight = decimal({ places: 3 }).nullish(); // grams
const pct = decimal({ places: 3 })
  .refine((v) => Number(v) <= 100, 'At most 100.')
  .nullish();
const ppt = decimal({ places: 3 })
  .refine((v) => Number(v) <= 1000, 'At most 1000.')
  .nullish();
const karat = decimal({ places: 3 })
  .refine((v) => Number(v) <= 24, 'At most 24.')
  .nullish();
const density = decimal({ places: 4 }).nullish();

// Declared (by the supplier/customer) and office test values; empty values are worked out
// where possible (fine weight, purity from karat, density from water weight).
const testFields = (prefix) => ({
  [`${prefix}_gross_weight_g`]: weight,
  [`${prefix}_net_weight_g`]: weight,
  [`${prefix}_fine_weight_g`]: weight,
  [`${prefix}_purity_pct`]: pct,
  [`${prefix}_karat`]: karat,
  [`${prefix}_water_weight_g`]: weight,
  [`${prefix}_density`]: density,
});

export const itemFields = {
  item_type: z.enum(['bar', 'scrap']),
  description: optionalText(300),
  ...testFields('declared'),
  ...testFields('office'),
  office_test_method: z.enum(['fire_assay', 'xrf', 'density']).nullish(),
  weight_before_sampling_g: weight,
  sample_weight_g: weight,
  weight_after_sampling_g: weight,
  sample_disposition: z.enum(['returned', 'kept', 'consumed']).nullish(),
  remarks: optionalText(500),
};

export const itemBody = z.object(itemFields);
export const itemUpdateBody = z.object(itemFields).partial();

const header = {
  party_id: z.coerce.number().int().positive(),
  agent_id: z.coerce.number().int().positive().nullish(),
  received_at: z.coerce.date().optional(),
  agreed_karat: karat.refine((v) => v == null || Number(v) > 0, 'More than 0.'), // optional; new bars start with it
  agreed_purity_ppt: ppt.refine((v) => v == null || Number(v) > 0, 'More than 0.'), // per mille (995); optional; stored and shown only
  delivered_by_name: optionalText(200),
  delivered_by_phone: optionalText(50),
  remarks: optionalText(1000),
};

export const createBody = z.object({
  location_id: z.coerce.number().int().positive().optional(), // all-office users choose; others use their own
  metal: z.enum(['gold', 'silver']),
  entry_type: z.enum(['purchase', 'inventory_only']),
  ...header,
  items: z.array(itemBody).min(1, 'Add at least one piece.').max(200),
});

// Metal, entry type and office are fixed once saved.
export const updateBody = z.object(header).partial();

export const sendToLabBody = z.object({ item_ids: z.array(z.coerce.number().int().positive()).min(1).max(200) });

export const cancelBody = z.object({ reason: z.string().trim().min(1, 'Give a reason.').max(1000) });

export const listQuery = z.object({
  search: z.string().trim().max(100).optional(), // reception number or supplier/customer name
  status: z.enum(['received', 'in_lab', 'tested', 'invoiced', 'closed', 'cancelled', 'returned']).optional(),
  metal: z.enum(['gold', 'silver']).optional(),
  entry_type: z.enum(['purchase', 'inventory_only']).optional(),
  party_id: z.coerce.number().int().positive().optional(),
  location_id: z.coerce.number().int().positive().optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  ...paging,
});

// Which lab report counts for a piece; null goes back to the latest report.
export const countingBody = z.object({ lab_report_id: z.coerce.number().int().positive().nullable() });
