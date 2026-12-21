import { z } from 'zod';

export const idParams = z.object({ id: z.coerce.number().int().positive() });

export const listQuery = z.object({
  // inbox: waiting for me; mine: what I asked for; history: decided requests I may see
  view: z.enum(['inbox', 'mine', 'history']).default('inbox'),
  module: z.enum(['bullion', 'jewellery', 'shared']).optional(),
  in_module: z.enum(['bullion', 'jewellery']).optional(),
  table_name: z.string().trim().max(60).optional(),
  location_id: z.coerce.number().int().positive().optional(),
  requested_by: z.coerce.number().int().positive().optional(),
  status: z.enum(['pending', 'approved', 'returned', 'rejected', 'cancelled']).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  page: z.coerce.number().int().min(1).default(1),
  page_size: z.coerce.number().int().min(1).max(200).default(50),
});

export const decisionBody = z
  .object({
    decision: z.enum(['approve', 'return', 'reject']),
    note: z.string().trim().max(1000).optional(),
  })
  .refine((v) => v.decision !== 'reject' || (v.note && v.note.length > 0), {
    path: ['note'],
    message: 'A reason is required to reject.',
  })
  .refine((v) => v.decision !== 'return' || (v.note && v.note.length > 0), {
    path: ['note'],
    message: 'Say what needs to change before sending back.',
  });

export const reopenBody = z.object({ note: z.string().trim().min(1, 'Give the reason for re-opening.').max(1000) });

export const bulkApproveBody = z.object({
  ids: z.array(z.coerce.number().int().positive()).min(1).max(200),
  note: z.string().trim().max(1000).optional(),
});

export const resubmitBody = z.object({
  proposed_changes: z.record(z.string(), z.unknown()).optional(),
  note: z.string().trim().max(1000).optional(),
});

export const cancelBody = z.object({ note: z.string().trim().max(1000).optional() });
