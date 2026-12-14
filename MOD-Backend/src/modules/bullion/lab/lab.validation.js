import { z } from 'zod';
import { decimal, optionalText, paging } from '../../../utils/validation.js';

export { idParams } from '../../../utils/validation.js';

const weight = decimal({ places: 3 }).nullish();
const pct = decimal({ places: 3 })
  .refine((v) => Number(v) <= 100, 'At most 100.')
  .nullish();

// The result values of a report (also entered on a lab lot, B2.4).
const result = {
    test_method: z.enum(['fire_assay', 'xrf', 'density']),
    tested_at: z.coerce.date().optional(),
    external_lab_name: optionalText(200),
    lab_ref: optionalText(100),
    certificate_attachment_id: z.coerce.number().int().positive().nullish(),
    certificate_page: z.coerce.number().int().positive().max(10000).nullish(),
    purity_ppt: decimal({ places: 2 })
      .refine((v) => Number(v) <= 1000, 'At most 1000.')
      .nullish(),
    gross_weight_g: weight,
    net_weight_g: weight,
    fine_weight_g: weight,
    purity_pct: pct,
    karat: decimal({ places: 3 })
      .refine((v) => Number(v) <= 24, 'At most 24.')
      .nullish(),
    water_weight_g: weight,
    density: decimal({ places: 4 }).nullish(),
    silver_pct: pct,
    copper_pct: pct,
    other_metals_pct: pct,
    remarks: optionalText(1000),
};
const hasResult = [
  (v) => v.purity_pct != null || v.purity_ppt != null || v.karat != null || v.density != null || v.water_weight_g != null,
  { message: 'Enter the purity, karat or density result.', path: ['purity_pct'] },
];

export const createBody = z
  .object({
    reception_item_id: z.coerce.number().int().positive().optional(), // a received piece
    inventory_id: z.coerce.number().int().positive().optional(), // or a stock record (e.g. a refined bar)
    lab_id: z.coerce.number().int().positive().nullish(),
    ...result,
  })
  .refine((v) => Boolean(v.reception_item_id) !== Boolean(v.inventory_id), {
    message: 'Give either the piece or the stock record, not both.',
    path: ['reception_item_id'],
  })
  .refine(...hasResult);

// A result on a lab lot: the piece and the lab come from the lot.
export const lotResultBody = z.object(result).refine(...hasResult);

// Results imported for many pieces of a lot (B14): shared fields once, then one row per piece.
const { test_method, tested_at, external_lab_name, certificate_attachment_id, ...perPiece } = result;
export const lotResultsBody = z.object({
  test_method,
  tested_at,
  external_lab_name,
  certificate_attachment_id,
  results: z
    .array(z.object({ item_id: z.coerce.number().int().positive(), ...perPiece }).refine(...hasResult))
    .min(1, 'Paste at least one result.')
    .max(500),
});

const lotPiece = z
  .object({ reception_item_id: z.coerce.number().int().positive().optional(), inventory_id: z.coerce.number().int().positive().optional() })
  .refine((v) => Boolean(v.reception_item_id) !== Boolean(v.inventory_id), { message: 'Give either the piece or the stock record.' });

export const lotCreateBody = z.object({
  lot_type: z.enum(['lot', 'retest']).default('lot'),
  lab_id: z.coerce.number().int().positive(),
  location_id: z.coerce.number().int().positive().optional(), // all-office users choose; others use their own
  metal: z.enum(['gold', 'silver']),
  remarks: optionalText(1000),
  items: z.array(lotPiece).min(1, 'Add at least one piece.').max(500),
});
export const lotUpdateBody = z.object({ remarks: optionalText(1000) });
export const lotItemsBody = z.object({ items: z.array(lotPiece).min(1).max(500) });
export const lotItemParams = z.object({ id: z.coerce.number().int().positive(), itemId: z.coerce.number().int().positive() });
export const lotCancelBody = z.object({ reason: z.string().trim().min(1, 'Give a reason.').max(1000) });
export const lotListQuery = z.object({
  status: z.enum(['open', 'sent', 'completed', 'cancelled']).optional(),
  lot_type: z.enum(['lot', 'retest']).optional(),
  lab_id: z.coerce.number().int().positive().optional(),
  metal: z.enum(['gold', 'silver']).optional(),
  search: z.string().trim().max(100).optional(), // lot number or lab name
  ...paging,
});

export const listQuery = z.object({
  reception_item_id: z.coerce.number().int().positive().optional(),
  inventory_id: z.coerce.number().int().positive().optional(),
  reception_id: z.coerce.number().int().positive().optional(),
  test_method: z.enum(['fire_assay', 'xrf', 'density']).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  search: z.string().trim().max(100).optional(), // report or reception number
  ...paging,
});

export const queueQuery = z.object({
  status: z.enum(['received', 'in_lab']).optional(), // waiting / at the lab; both when empty
  location_id: z.coerce.number().int().positive().optional(),
  ...paging,
});
