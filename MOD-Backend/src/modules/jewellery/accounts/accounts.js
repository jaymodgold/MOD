// Jewellery cash/bank/mobile money/card accounts (A13.1): validation, service and routes in one small module.
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../../config/prisma.js';
import { signedIn } from '../../../middlewares/auth.js';
import { requirePermission } from '../../../middlewares/permission.js';
import { validate } from '../../../middlewares/validate.js';
import { PERMISSIONS } from '../../../permissions/permissions.js';
import { assertOfficeAccess, officeForNew, officeWhere } from '../../../permissions/scope.js';
import { diff, writeAudit } from '../../../utils/audit.js';
import { badRequest, notFound } from '../../../utils/errors.js';
import { currencyCode, decimal, idParams, optionalText, paging, statusFilter } from '../../../utils/validation.js';
import { D } from '../../../utils/weights.js';
import { assertCurrency } from '../../shared/currencies/currencies.service.js';

const MODULE = 'jewellery';
const TABLE = 'jewellery_account';
const TYPE_CODE = { cash: 'CASH', bank: 'BANK', mobile_money: 'MOMO', card: 'CARD' };

// ---------------------------------------------------------------------------------------------
// Validation

const editable = {
  name: z.string().trim().min(1).max(200),
  bank_name: optionalText(200),
  account_no: optionalText(100),
  opening_balance: decimal({ places: 2, min: null }).nullish(),
};
const createBody = z.object({
  location_id: z.coerce.number().int().positive().optional(),
  account_type: z.enum(['cash', 'bank', 'mobile_money', 'card']),
  currency_code: currencyCode.optional(), // default: the office's currency
  ...editable,
});
// Type, office and currency are fixed once saved.
const updateBody = z.object({ ...editable, is_active: z.boolean() }).partial();
const listQuery = z.object({
  location_id: z.coerce.number().int().positive().optional(),
  account_type: z.enum(['cash', 'bank', 'mobile_money', 'card']).optional(),
  status: statusFilter,
  ...paging,
});

// ---------------------------------------------------------------------------------------------
// Service

/** Balance = opening balance + approved money in - approved money out. */
export async function balances(db, ids) {
  const rows = await db.jewellery_payment.groupBy({
    by: ['account_id', 'direction'],
    where: { account_id: { in: ids }, status: 'approved' },
    _sum: { amount: true },
  });
  const out = new Map(ids.map((id) => [id, D(0)]));
  for (const r of rows) {
    const v = D(r._sum.amount ?? 0);
    out.set(r.account_id, out.get(r.account_id)[r.direction === 'in' ? 'plus' : 'minus'](v));
  }
  return out;
}

const select = {
  id: true,
  account_code: true,
  name: true,
  account_type: true,
  currency_code: true,
  bank_name: true,
  account_no: true,
  opening_balance: true,
  is_active: true,
  location: { select: { id: true, code: true, name: true } },
};

async function withBalance(rows) {
  const moves = await balances(prisma, rows.map((r) => r.id));
  return rows.map((r) => ({ ...r, balance: D(r.opening_balance ?? 0).plus(moves.get(r.id)).toString() }));
}

async function nextCode(tx, office, type) {
  const prefix = `${office.code}-${TYPE_CODE[type]}-`;
  const n = await tx.jewellery_account.count({ where: { account_code: { startsWith: prefix } } });
  return `${prefix}${String(n + 1).padStart(2, '0')}`;
}

async function create(user, body) {
  const { location_id: requested, ...data } = body;
  const id = await prisma.$transaction(async (tx) => {
    const location_id = officeForNew(user, MODULE, requested);
    const office = await tx.location.findUnique({ where: { id: location_id } });
    if (!office?.is_active) throw badRequest('OFFICE_INACTIVE', 'This office is not active.');
    const currency_code = data.currency_code ?? office.currency_code;
    await assertCurrency(tx, currency_code);
    const row = await tx.jewellery_account.create({
      data: {
        ...data,
        currency_code,
        location_id,
        opening_balance: data.opening_balance ?? '0',
        account_code: await nextCode(tx, office, data.account_type),
        created_by: user.id,
        updated_by: user.id,
      },
    });
    await writeAudit(tx, { userId: user.id, action: 'create', tableName: TABLE, recordId: row.id, changes: { account_code: row.account_code, ...data } });
    return row.id;
  });
  return get(user, id);
}

async function get(user, id) {
  const row = await prisma.jewellery_account.findUnique({ where: { id }, select });
  if (!row) throw notFound('Account not found.');
  assertOfficeAccess(user, MODULE, row.location.id, 'Account');
  return (await withBalance([row]))[0];
}

async function update(user, id, data) {
  await prisma.$transaction(async (tx) => {
    const before = await tx.jewellery_account.findUnique({ where: { id } });
    if (!before) throw notFound('Account not found.');
    assertOfficeAccess(user, MODULE, before.location_id, 'Account');
    const changes = diff(before, data);
    if (!Object.keys(changes).length) return;
    await tx.jewellery_account.update({ where: { id }, data: { ...data, updated_at: new Date(), updated_by: user.id } });
    await writeAudit(tx, { userId: user.id, action: 'update', tableName: TABLE, recordId: id, changes });
  });
  return get(user, id);
}

async function list(user, { location_id, account_type, status, page, page_size }) {
  const where = {
    AND: [
      officeWhere(user, MODULE),
      location_id ? { location_id } : {},
      account_type ? { account_type } : {},
      status === 'all' ? {} : { is_active: status === 'active' },
    ],
  };
  const [total, rows] = await prisma.$transaction([
    prisma.jewellery_account.count({ where }),
    prisma.jewellery_account.findMany({ where, select, orderBy: { account_code: 'asc' }, skip: (page - 1) * page_size, take: page_size }),
  ]);
  return { total, page, page_size, data: await withBalance(rows) };
}

// ---------------------------------------------------------------------------------------------
// Routes

const router = Router();
router.use(signedIn);
const view = requirePermission(PERMISSIONS.JEWELLERY_ACCOUNTS_VIEW, MODULE);
const manage = requirePermission(PERMISSIONS.JEWELLERY_ACCOUNTS_MANAGE, MODULE);

router.get('/', view, validate({ query: listQuery }), async (req, res) => res.json(await list(req.user, req.valid.query)));
router.get('/:id', view, validate({ params: idParams }), async (req, res) => res.json({ data: await get(req.user, req.valid.params.id) }));
router.post('/', manage, validate({ body: createBody }), async (req, res) => res.status(201).json({ data: await create(req.user, req.valid.body) }));
router.patch('/:id', manage, validate({ params: idParams, body: updateBody }), async (req, res) =>
  res.json({ data: await update(req.user, req.valid.params.id, req.valid.body) }),
);

export default router;
