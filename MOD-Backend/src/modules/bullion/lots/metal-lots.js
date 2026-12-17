// Bullion metal lots (B21, 2026-12-17). A lot records metal in troy ounces with one or more rate
// lines ("100 oz at 2,650 and 50 oz at 2,655 USD/oz"). Part of the lot can be given to suppliers/
// customers: a party's share in ounces, never more than the lot in total; a party can be on many
// lots. Record only: no stock, invoice, payment or ledger effect. Lots belong to an office
// (<OFFICE>-ML-<year>-00001), can be edited while open and are cancelled with a reason.
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../../config/prisma.js';
import { signedIn } from '../../../middlewares/auth.js';
import { requirePermission } from '../../../middlewares/permission.js';
import { validate } from '../../../middlewares/validate.js';
import { PERMISSIONS } from '../../../permissions/permissions.js';
import { officeForNew, officeWhere, assertOfficeAccess } from '../../../permissions/scope.js';
import { writeAudit } from '../../../utils/audit.js';
import { nextDocNo } from '../../../utils/docNumbers.js';
import { badRequest, notFound } from '../../../utils/errors.js';
import { D, GRAMS_PER_UNIT } from '../../../utils/weights.js';
import { currencyCode, decimal, idParams, optionalText, paging } from '../../../utils/validation.js';

const MODULE = 'bullion';
const TABLE = 'bullion_metal_lot';
const s = (v) => (v == null ? null : String(v));
const id = z.coerce.number().int().positive();

// ---- validation -----------------------------------------------------------------------------

const lineBody = z.object({
  weight_oz: decimal({ places: 4, min: 0.0001 }),
  rate_per_oz: decimal({ places: 4, min: 0.0001 }),
  note: optionalText(200),
});
const partyBody = z.object({ party_id: id, weight_oz: decimal({ places: 4, min: 0.0001 }), note: optionalText(200) });
const parts = {
  lot_date: z.coerce.date().optional(),
  currency_code: currencyCode.optional(),
  remarks: optionalText(1000),
  lines: z.array(lineBody).min(1, 'Add at least one rate line.').max(50),
  parties: z
    .array(partyBody)
    .max(100)
    .default([])
    .refine((a) => new Set(a.map((p) => p.party_id)).size === a.length, 'A party is listed twice.'),
};
export const createBody = z.object({ location_id: id.optional(), metal: z.enum(['gold', 'silver']), ...parts });
export const updateBody = z.object(parts);
const cancelBody = z.object({ reason: z.string().trim().min(1, 'Give a reason.').max(500) });
const listQuery = z.object({
  metal: z.enum(['gold', 'silver']).optional(),
  status: z.enum(['open', 'cancelled']).optional(),
  party_id: id.optional(),
  location_id: id.optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  search: z.string().trim().max(100).optional(),
  ...paging,
});

// ---- reading --------------------------------------------------------------------------------

const OZ = GRAMS_PER_UNIT.ounce;
const lotSelect = {
  id: true,
  lot_no: true,
  metal: true,
  lot_date: true,
  currency_code: true,
  status: true,
  cancelled_at: true,
  cancel_reason: true,
  remarks: true,
  created_at: true,
  created_by: true,
  location: { select: { id: true, code: true, name: true } },
  bullion_metal_lot_line: { orderBy: { line_no: 'asc' }, select: { id: true, line_no: true, weight_oz: true, rate_per_oz: true, note: true } },
  bullion_metal_lot_party: {
    orderBy: { id: 'asc' },
    select: { id: true, weight_oz: true, note: true, party: { select: { id: true, party_code: true, name: true, phone: true } } },
  },
};

/** Ounces, grams, average rate, value and how much is given to parties; money kept as exact text. */
export function totalsOf(lines, parties) {
  const oz = lines.reduce((t, l) => t.plus(l.weight_oz), D(0));
  const value = lines.reduce((t, l) => t.plus(D(l.weight_oz).mul(l.rate_per_oz)), D(0));
  const linked = parties.reduce((t, p) => t.plus(p.weight_oz), D(0));
  return {
    weight_oz: s(oz.toDecimalPlaces(4)),
    weight_g: s(oz.mul(OZ).toDecimalPlaces(3)),
    average_rate_per_oz: oz.isZero() ? null : s(value.div(oz).toDecimalPlaces(4)),
    value: s(value.toDecimalPlaces(2)),
    linked_oz: s(linked.toDecimalPlaces(4)),
    free_oz: s(oz.minus(linked).toDecimalPlaces(4)),
    line_count: lines.length,
    party_count: parties.length,
  };
}

function present({ bullion_metal_lot_line: lines, bullion_metal_lot_party: parties, ...lot }) {
  return {
    ...lot,
    lines: lines.map((l) => ({ ...l, weight_oz: s(l.weight_oz), rate_per_oz: s(l.rate_per_oz) })),
    parties: parties.map((p) => ({ ...p, weight_oz: s(p.weight_oz), weight_g: s(D(p.weight_oz).mul(OZ).toDecimalPlaces(3)) })),
    totals: totalsOf(lines, parties),
  };
}

export async function get(user, lotId, db = prisma) {
  const row = await db.bullion_metal_lot.findUnique({ where: { id: lotId }, select: lotSelect });
  if (!row) throw notFound('Lot not found.');
  assertOfficeAccess(user, MODULE, row.location.id, 'Lot');
  return present(row);
}

export async function list(user, q) {
  const where = {
    AND: [
      officeWhere(user, MODULE),
      q.location_id ? { location_id: q.location_id } : {},
      q.metal ? { metal: q.metal } : {},
      q.status ? { status: q.status } : {},
      q.party_id ? { bullion_metal_lot_party: { some: { party_id: q.party_id } } } : {},
      q.from || q.to ? { lot_date: { ...(q.from && { gte: q.from }), ...(q.to && { lte: q.to }) } } : {},
      q.search
        ? {
            OR: [
              { lot_no: { contains: q.search, mode: 'insensitive' } },
              { bullion_metal_lot_party: { some: { party: { name: { contains: q.search, mode: 'insensitive' } } } } },
            ],
          }
        : {},
    ],
  };
  const [total, rows] = await prisma.$transaction([
    prisma.bullion_metal_lot.count({ where }),
    prisma.bullion_metal_lot.findMany({ where, select: lotSelect, orderBy: [{ lot_date: 'desc' }, { id: 'desc' }], skip: (q.page - 1) * q.page_size, take: q.page_size }),
  ]);
  return {
    total,
    page: q.page,
    page_size: q.page_size,
    data: rows.map((r) => {
      const lot = present(r);
      const mine = q.party_id ? lot.parties.find((p) => p.party.id === q.party_id) : null;
      return { ...lot, ...(mine && { party_weight_oz: mine.weight_oz }) };
    }),
  };
}

// ---- writing --------------------------------------------------------------------------------

async function checkParties(tx, parties, lines) {
  const total = lines.reduce((t, l) => t.plus(l.weight_oz), D(0));
  const linked = parties.reduce((t, p) => t.plus(p.weight_oz), D(0));
  if (linked.gt(total)) throw badRequest('PARTIES_EXCEED_LOT', `The parties have ${linked} oz but the lot is ${total} oz.`);
  if (!parties.length) return;
  const found = await tx.party.findMany({ where: { id: { in: parties.map((p) => p.party_id) } }, select: { id: true, name: true, is_active: true, approval_status: true } });
  for (const p of parties) {
    const row = found.find((f) => f.id === p.party_id);
    if (!row) throw badRequest('PARTY_NOT_FOUND', 'A supplier/customer in the list does not exist.');
    if (!row.is_active || row.approval_status === 'rejected') throw badRequest('PARTY_INACTIVE', `${row.name} is not active.`);
  }
}

const lineRows = (lines) => lines.map((l, n) => ({ line_no: n + 1, weight_oz: l.weight_oz, rate_per_oz: l.rate_per_oz, note: l.note ?? null }));
const partyRows = (parties) => parties.map((p) => ({ party_id: p.party_id, weight_oz: p.weight_oz, note: p.note ?? null }));

async function currencyFor(tx, officeId, requested) {
  const office = await tx.location.findUnique({ where: { id: officeId }, select: { currency_code: true, is_active: true } });
  if (!office?.is_active) throw badRequest('OFFICE_INACTIVE', 'This office is not active.');
  const code = requested ?? office.currency_code;
  const cur = await tx.currency.findUnique({ where: { code } });
  if (!cur || !cur.is_active) throw badRequest('CURRENCY_INACTIVE', `Currency ${code} is not active.`);
  return code;
}

export async function create(user, body) {
  const location_id = officeForNew(user, MODULE, body.location_id ?? user.location_id ?? undefined);
  const lotId = await prisma.$transaction(async (tx) => {
    const currency = await currencyFor(tx, location_id, body.currency_code);
    await checkParties(tx, body.parties, body.lines);
    const at = body.lot_date ?? new Date();
    const lot = await tx.bullion_metal_lot.create({
      data: {
        lot_no: await nextDocNo(tx, { docType: 'ML', locationId: location_id, at }),
        location_id,
        metal: body.metal,
        lot_date: at,
        currency_code: currency,
        remarks: body.remarks ?? null,
        created_by: user.id,
        updated_by: user.id,
        bullion_metal_lot_line: { create: lineRows(body.lines) },
        bullion_metal_lot_party: { create: partyRows(body.parties) },
      },
    });
    await writeAudit(tx, { userId: user.id, action: 'create', tableName: TABLE, recordId: lot.id, changes: { lot_no: lot.lot_no, lines: body.lines.length, parties: body.parties.length } });
    return lot.id;
  });
  return get(user, lotId);
}

async function openLot(tx, user, lotId) {
  const lot = await tx.bullion_metal_lot.findUnique({ where: { id: lotId } });
  if (!lot) throw notFound('Lot not found.');
  assertOfficeAccess(user, MODULE, lot.location_id, 'Lot');
  if (lot.status !== 'open') throw badRequest('LOT_CANCELLED', 'This lot is cancelled.');
  return lot;
}

export async function update(user, lotId, body) {
  await prisma.$transaction(async (tx) => {
    const lot = await openLot(tx, user, lotId);
    const currency = await currencyFor(tx, lot.location_id, body.currency_code ?? lot.currency_code);
    await checkParties(tx, body.parties, body.lines);
    await tx.bullion_metal_lot_line.deleteMany({ where: { lot_id: lotId } });
    await tx.bullion_metal_lot_party.deleteMany({ where: { lot_id: lotId } });
    await tx.bullion_metal_lot.update({
      where: { id: lotId },
      data: {
        lot_date: body.lot_date ?? lot.lot_date,
        currency_code: currency,
        remarks: body.remarks ?? null,
        updated_at: new Date(),
        updated_by: user.id,
        bullion_metal_lot_line: { create: lineRows(body.lines) },
        bullion_metal_lot_party: { create: partyRows(body.parties) },
      },
    });
    await writeAudit(tx, { userId: user.id, action: 'update', tableName: TABLE, recordId: lotId, changes: { lot_no: lot.lot_no, lines: body.lines.length, parties: body.parties.length } });
  });
  return get(user, lotId);
}

export async function cancel(user, lotId, { reason }) {
  await prisma.$transaction(async (tx) => {
    const lot = await openLot(tx, user, lotId);
    const now = new Date();
    await tx.bullion_metal_lot.update({ where: { id: lotId }, data: { status: 'cancelled', cancelled_at: now, cancel_reason: reason, updated_at: now, updated_by: user.id } });
    await writeAudit(tx, { userId: user.id, action: 'cancel', tableName: TABLE, recordId: lotId, changes: { lot_no: lot.lot_no, reason } });
  });
  return get(user, lotId);
}

// ---- routes (mounted at /bullion/metal-lots) ------------------------------------------------

const router = Router();
router.use(signedIn);
const view = requirePermission(PERMISSIONS.BULLION_LOT_VIEW, MODULE);
const manage = requirePermission(PERMISSIONS.BULLION_LOT_MANAGE, MODULE);

router.get('/', view, validate({ query: listQuery }), async (req, res) => res.json(await list(req.user, req.valid.query)));
router.get('/:id', view, validate({ params: idParams }), async (req, res) => res.json({ data: await get(req.user, req.valid.params.id) }));
router.post('/', manage, validate({ body: createBody }), async (req, res) => res.status(201).json({ data: await create(req.user, req.valid.body) }));
router.put('/:id', manage, validate({ params: idParams, body: updateBody }), async (req, res) => res.json({ data: await update(req.user, req.valid.params.id, req.valid.body) }));
router.post('/:id/cancel', manage, validate({ params: idParams, body: cancelBody }), async (req, res) => res.json({ data: await cancel(req.user, req.valid.params.id, req.valid.body) }));

export default router;
