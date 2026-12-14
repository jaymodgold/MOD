import { z } from 'zod';
import { currencyCode, decimal, optionalEmail, optionalText, paging, statusFilter } from '../../../utils/validation.js';

export { idParams } from '../../../utils/validation.js';

export const listQuery = z.object({
  search: z.string().trim().max(100).optional(),
  status: statusFilter,
  ...paging,
});

const fields = {
  name: z.string().trim().min(1).max(200),
  phone: optionalText(50),
  email: optionalEmail,
  address: optionalText(),
  commission_per_gram: decimal({ places: 4 }).nullish(),
  commission_per_invoice: decimal({ places: 2 }).nullish(),
  commission_currency: currencyCode.nullish(),
};

const needsCurrency = (v) =>
  !(v.commission_per_gram || v.commission_per_invoice) || Boolean(v.commission_currency);
const currencyMessage = { path: ['commission_currency'], message: 'Choose the commission currency.' };

export const createBody = z.object(fields).refine(needsCurrency, currencyMessage);

// On edit the service re-checks the currency against the saved values.
export const updateBody = z.object(fields).partial().extend({ is_active: z.boolean().optional() });
