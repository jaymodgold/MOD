// Jewellery stock counts (A10.3): validation, service and routes.
// - Opened for one office (optionally some categories): lists the in-stock pieces and lots with
//   their expected quantity and weight. The listed stock is locked until approved or cancelled.
// - Tagged pieces are scanned (weight optional); pieces not scanned are missing. Lots are weighed.
// - Submitted counts wait for the Inventory Manager (the Manager's and Admin's apply at once).
//   On approval each difference becomes an adjustment linked to its line: missing pieces are
//   written off, weight and piece-count differences corrected (lot cost by average).
// - A rejected count goes back to open for a recount.
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../../config/prisma.js';
import { signedIn } from '../../../middlewares/auth.js';
import { requirePermission } from '../../../middlewares/permission.js';
import { validate } from '../../../middlewares/validate.js';
import { AREAS, PERMISSIONS } from '../../../permissions/permissions.js';
import { assertOfficeAccess, officeForNew, officeWhere } from '../../../permissions/scope.js';
import { writeAudit } from '../../../utils/audit.js';
import { nextDocNo } from '../../../utils/docNumbers.js';
import { badRequest, conflict, notFound } from '../../../utils/errors.js';
import { decimal, idParams, optionalText, paging } from '../../../utils/validation.js';
import { D } from '../../../utils/weights.js';
import { registerApprovalHandler, requestApproval } from '../../shared/approvals/approvals.service.js';
import { countAdjustment, photosOf } from '../stock/stock.service.js';

const MODULE = 'jewellery';
const TABLE = 'jewellery_stock_count';
const s = (v) => (v == null ? null : v.toString());

// ---------------------------------------------------------------------------------------------
// Validation

const id = z.coerce.number().int().positive();
const weight = decimal({ places: 3 });
const createBody = z.object({ location_id: id.optional(), category_ids: z.array(id).max(100).optional(), remarks: optionalText(500) });
const scanBody = z.object({ tag_no: z.string().trim().toUpperCase().min(1).max(50), weight_g: weight.optional() });
const lineBody = z.object({ counted_quantity: z.coerce.number().int().min(0).optional(), counted_weight_g: weight.optional(), remarks: optionalText(500) });
const listQuery = z.object({ status: z.enum(['open', 'submitted', 'approved', 'cancelled']).optional(), location_id: id.optional(), search: z.string().trim().max(100).optional(), ...paging });
const lineParams = z.object({ id, lineId: id });

// ---------------------------------------------------------------------------------------------
// Service

async function countFor(tx, user, id, statuses) {
  const c = await tx.jewellery_stock_count.findUnique({ where: { id } });
  if (!c) throw notFound('Stock count not found.');
  assertOfficeAccess(user, MODULE, c.location_id, 'Stock count');
  if (statuses && !statuses.includes(c.status)) throw badRequest('COUNT_STATUS', `This count is ${c.status}.`);
  return c;
}

export async function open(user, { location_id: requested, category_ids, remarks }) {
  const id = await prisma.$transaction(async (tx) => {
    const location_id = officeForNew(user, MODULE, requested);
    const stock = await tx.jewellery_stock.findMany({
      where: { location_id, status: 'in_stock', ...(category_ids?.length && { category_id: { in: category_ids } }) },
      orderBy: [{ category_id: 'asc' }, { tag_no: 'asc' }, { id: 'asc' }],
    });
    if (!stock.length) throw badRequest('NOTHING_TO_COUNT', 'No stock to count for this office and categories.');
    const busy = await tx.jewellery_stock_count_line.findFirst({
      where: { stock_id: { in: stock.map((x) => x.id) }, jewellery_stock_count: { status: { in: ['open', 'submitted'] } } },
      select: { jewellery_stock_count: { select: { count_no: true } } },
    });
    if (busy) throw conflict('COUNT_OPEN', `Some of this stock is already on count ${busy.jewellery_stock_count.count_no}.`);
    const waiting = await tx.jewellery_stock_movement.count({ where: { stock_id: { in: stock.map((x) => x.id) }, status: 'pending' } });
    if (waiting) throw conflict('STOCK_BUSY', 'Some of this stock has a transfer or adjustment waiting; finish those first.');
    const count = await tx.jewellery_stock_count.create({
      data: { count_no: await nextDocNo(tx, { docType: 'SC', locationId: location_id }), location_id, counted_by: user.id, status: 'open', remarks: remarks ?? null, created_by: user.id, updated_by: user.id },
    });
    await tx.jewellery_stock_count_line.createMany({
      data: stock.map((x) => ({ stock_count_id: count.id, stock_id: x.id, expected_quantity: x.quantity, expected_weight_g: x.net_weight_g, created_by: user.id, updated_by: user.id })),
    });
    await writeAudit(tx, { userId: user.id, action: 'create', tableName: TABLE, recordId: count.id, changes: { count_no: count.count_no, lines: stock.length, category_ids } });
    return count.id;
  });
  return get(user, id);
}

/** A tag found: its line is counted (weight as expected unless weighed). */
export async function scan(user, id, { tag_no, weight_g }) {
  await prisma.$transaction(async (tx) => {
    const c = await countFor(tx, user, id, ['open']);
    const line = await tx.jewellery_stock_count_line.findFirst({ where: { stock_count_id: c.id, jewellery_stock: { tag_no } } });
    if (!line) {
      const stock = await tx.jewellery_stock.findUnique({ where: { tag_no }, select: { status: true, location_id: true } });
      const why = !stock ? 'no such tag' : stock.location_id !== c.location_id ? 'it belongs to another office' : stock.status !== 'in_stock' ? `it is ${stock.status}` : 'its category is not on this count';
      throw badRequest('TAG_NOT_ON_COUNT', `Tag ${tag_no} is not on this count: ${why}.`);
    }
    await tx.jewellery_stock_count_line.update({
      where: { id: line.id },
      data: { counted_quantity: 1, counted_weight_g: weight_g ?? s(line.expected_weight_g), updated_at: new Date(), updated_by: user.id },
    });
  });
  return get(user, id);
}

/** Counted values typed for a line (lots; or un-ticking a piece with counted_quantity 0). */
export async function setLine(user, id, lineId, body) {
  await prisma.$transaction(async (tx) => {
    const c = await countFor(tx, user, id, ['open']);
    const line = await tx.jewellery_stock_count_line.findFirst({ where: { id: lineId, stock_count_id: c.id }, include: { jewellery_stock: { select: { tag_no: true } } } });
    if (!line) throw notFound('Count line not found.');
    if (line.jewellery_stock.tag_no && (body.counted_quantity ?? 1) > 1) throw badRequest('TAGGED_ONE', 'A tagged piece is one piece.');
    const qty = body.counted_quantity ?? line.counted_quantity ?? line.expected_quantity;
    await tx.jewellery_stock_count_line.update({
      where: { id: lineId },
      data: {
        counted_quantity: qty,
        counted_weight_g: body.counted_weight_g ?? (qty === 0 && line.jewellery_stock.tag_no ? '0' : s(line.counted_weight_g ?? line.expected_weight_g)),
        ...(body.remarks !== undefined && { remarks: body.remarks }),
        updated_at: new Date(),
        updated_by: user.id,
      },
    });
  });
  return get(user, id);
}

async function applyCount(tx, actor, countId) {
  const c = await tx.jewellery_stock_count.findUnique({ where: { id: countId } });
  const lines = await tx.jewellery_stock_count_line.findMany({ where: { stock_count_id: countId }, include: { jewellery_stock: true } });
  for (const l of lines) {
    const stock = l.jewellery_stock;
    const reason = `Stock count ${c.count_no}`;
    if (stock.tag_no && l.counted_quantity === 0) {
      await countAdjustment(tx, actor, stock, { kind: 'write_off', reason: `${reason}: missing` }, l.id);
    } else if (!D(l.difference_weight_g ?? 0).eq(0) || (!stock.tag_no && (l.difference_quantity ?? 0) !== 0)) {
      const diff = D(l.difference_weight_g ?? 0);
      await countAdjustment(
        tx,
        actor,
        stock,
        {
          kind: 'correct',
          net_weight_g: s(l.counted_weight_g),
          gross_weight_g: s(D(stock.gross_weight_g ?? stock.net_weight_g).plus(diff)),
          ...(!stock.tag_no && { quantity: l.counted_quantity }),
          reason,
        },
        l.id,
      );
    }
  }
  await tx.jewellery_stock_count.update({ where: { id: countId }, data: { status: 'approved', approved_by: actor.id, approved_at: new Date(), updated_at: new Date(), updated_by: actor.id } });
}

/** Unscanned pieces become missing; every lot must be weighed. Waits for the Inventory Manager. */
export async function submit(user, id) {
  const pending = await prisma.$transaction(async (tx) => {
    const c = await countFor(tx, user, id, ['open']);
    const lines = await tx.jewellery_stock_count_line.findMany({ where: { stock_count_id: id }, include: { jewellery_stock: { select: { tag_no: true, id: true } } } });
    const unweighed = lines.filter((l) => !l.jewellery_stock.tag_no && l.counted_weight_g == null);
    if (unweighed.length) throw badRequest('LINES_UNCOUNTED', `${unweighed.length} lot(s) have no counted weight.`);
    for (const l of lines) {
      const qty = l.counted_quantity ?? 0; // a piece not scanned is missing
      const weightG = l.counted_weight_g ?? '0';
      await tx.jewellery_stock_count_line.update({
        where: { id: l.id },
        data: {
          counted_quantity: qty,
          counted_weight_g: s(weightG),
          difference_quantity: qty - (l.expected_quantity ?? 0),
          difference_weight_g: s(D(weightG).minus(l.expected_weight_g ?? 0)),
          updated_at: new Date(),
          updated_by: user.id,
        },
      });
    }
    await tx.jewellery_stock_count.update({ where: { id }, data: { status: 'submitted', counted_by: user.id, counted_at: new Date(), updated_at: new Date(), updated_by: user.id } });
    const request = await requestApproval(tx, user, { module: MODULE, tableName: TABLE, recordId: id, action: 'update', proposedChanges: { count_no: c.count_no }, locationId: c.location_id, area: AREAS.STOCK });
    if (!request) await applyCount(tx, user, id);
    await writeAudit(tx, { userId: user.id, action: 'submit', tableName: TABLE, recordId: id, changes: { approval: request ? 'pending' : 'none' } });
    return Boolean(request);
  });
  return { count: await get(user, id), pending };
}

export async function cancel(user, id, { reason }) {
  await prisma.$transaction(async (tx) => {
    await countFor(tx, user, id, ['open', 'submitted']);
    await tx.approval_request.updateMany({
      where: { table_name: TABLE, record_id: id, status: { in: ['pending', 'returned'] } },
      data: { status: 'cancelled', decided_by: user.id, decided_at: new Date(), decision_note: reason },
    });
    await tx.jewellery_stock_count.update({ where: { id }, data: { status: 'cancelled', remarks: reason, updated_at: new Date(), updated_by: user.id } });
    await writeAudit(tx, { userId: user.id, action: 'cancel', tableName: TABLE, recordId: id, changes: { reason } });
  });
  return get(user, id);
}

const backToOpen = (tx, actor, id) => tx.jewellery_stock_count.update({ where: { id }, data: { status: 'open', updated_at: new Date(), updated_by: actor.id } });

registerApprovalHandler(TABLE, {
  approve: (tx, request, actor) => applyCount(tx, actor, request.record_id),
  reject: (tx, request, actor) => backToOpen(tx, actor, request.record_id),
  cancel: (tx, request, actor) => backToOpen(tx, actor, request.record_id),
});

// Who and where (B20 screens): the office and the people on a count.
const people = {
  location: { select: { id: true, code: true, name: true } },
  user_jewellery_stock_count_counted_byTouser: { select: { id: true, first_name: true, last_name: true } },
  user_jewellery_stock_count_approved_byTouser: { select: { id: true, first_name: true, last_name: true } },
};
const named = (u) => (u ? { id: u.id, name: `${u.first_name} ${u.last_name}`.trim() } : null);
function presentCount(c) {
  const { user_jewellery_stock_count_counted_byTouser: by, user_jewellery_stock_count_approved_byTouser: ok, ...rest } = c;
  return { ...rest, counted_by_user: named(by), approved_by_user: named(ok) };
}

/**
 * Totals of a count's lines: expected and counted pieces, missing tagged pieces (not found yet
 * while open; counted 0 once submitted), and the weight difference of the lines counted so far.
 */
function totalsOf(lines) {
  let expected = 0, counted = 0, missing = 0, diff = D(0);
  for (const l of lines) {
    expected += l.expected_quantity ?? 0;
    counted += l.counted_quantity ?? 0;
    if (l.jewellery_stock.tag_no && !l.counted_quantity) missing += 1;
    if (l.counted_weight_g != null) diff = diff.plus(D(l.counted_weight_g).minus(l.expected_weight_g ?? 0));
  }
  return { expected_pieces: expected, counted_pieces: counted, missing, weight_difference_g: s(diff) };
}

export async function get(user, id) {
  await countFor(prisma, user, id);
  const c = await prisma.jewellery_stock_count.findUnique({ where: { id }, include: people });
  const lines = await prisma.jewellery_stock_count_line.findMany({
    where: { stock_count_id: id },
    include: {
      jewellery_stock: {
        select: {
          id: true, tag_no: true, metal: true, purity_name: true, category_id: true, description: true, design_no: true, net_weight_g: true, gross_weight_g: true, quantity: true,
          jewellery_category: { select: { id: true, name: true, tracking_type: true } },
        },
      },
    },
    orderBy: { id: 'asc' },
  });
  const photos = await photosOf(lines.map((l) => l.jewellery_stock.id));
  const approval = await prisma.approval_request.findFirst({ where: { table_name: TABLE, record_id: id, status: { in: ['pending', 'returned'] } }, select: { id: true, status: true } });
  const counted = lines.filter((l) => l.counted_quantity != null).length;
  return {
    ...presentCount(c),
    lines: lines.map((l) => ({ ...l, jewellery_stock: { ...l.jewellery_stock, photo_id: photos.get(l.jewellery_stock.id) ?? null } })),
    progress: { lines: lines.length, counted },
    totals: totalsOf(lines),
    approval_request: approval,
  };
}

export async function list(user, { status, location_id, search, page, page_size }) {
  const where = {
    ...officeWhere(user, MODULE),
    ...(status && { status }),
    ...(location_id && { location_id }),
    ...(search && { OR: [{ count_no: { contains: search, mode: 'insensitive' } }, { user_jewellery_stock_count_counted_byTouser: { OR: [{ first_name: { contains: search, mode: 'insensitive' } }, { last_name: { contains: search, mode: 'insensitive' } }] } }] }),
  };
  const [total, rows] = await prisma.$transaction([
    prisma.jewellery_stock_count.count({ where }),
    prisma.jewellery_stock_count.findMany({ where, include: people, orderBy: { id: 'desc' }, skip: (page - 1) * page_size, take: page_size }),
  ]);
  const lines = await prisma.jewellery_stock_count_line.findMany({
    where: { stock_count_id: { in: rows.map((r) => r.id) } },
    select: { stock_count_id: true, expected_quantity: true, counted_quantity: true, expected_weight_g: true, counted_weight_g: true, jewellery_stock: { select: { tag_no: true } } },
  });
  const by = new Map();
  for (const l of lines) by.set(l.stock_count_id, [...(by.get(l.stock_count_id) ?? []), l]);
  return { total, page, page_size, data: rows.map((r) => ({ ...presentCount(r), totals: totalsOf(by.get(r.id) ?? []) })) };
}

// ---------------------------------------------------------------------------------------------
// Routes

const router = Router();
router.use(signedIn);
const view = requirePermission(PERMISSIONS.JEWELLERY_STOCK_VIEW, MODULE);
const manage = requirePermission(PERMISSIONS.JEWELLERY_STOCK_MANAGE, MODULE);

router.get('/', view, validate({ query: listQuery }), async (req, res) => res.json(await list(req.user, req.valid.query)));
router.get('/:id', view, validate({ params: idParams }), async (req, res) => res.json({ data: await get(req.user, req.valid.params.id) }));
router.post('/', manage, validate({ body: createBody }), async (req, res) => res.status(201).json({ data: await open(req.user, req.valid.body) }));
router.post('/:id/scan', manage, validate({ params: idParams, body: scanBody }), async (req, res) => res.json({ data: await scan(req.user, req.valid.params.id, req.valid.body) }));
router.put('/:id/lines/:lineId', manage, validate({ params: lineParams, body: lineBody }), async (req, res) =>
  res.json({ data: await setLine(req.user, req.valid.params.id, req.valid.params.lineId, req.valid.body) }),
);
router.post('/:id/submit', manage, validate({ params: idParams }), async (req, res) => res.json({ data: await submit(req.user, req.valid.params.id) }));
router.post('/:id/cancel', manage, validate({ params: idParams, body: z.object({ reason: z.string().trim().min(1).max(1000) }) }), async (req, res) =>
  res.json({ data: await cancel(req.user, req.valid.params.id, req.valid.body) }),
);

export default router;
