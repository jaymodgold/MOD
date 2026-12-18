// Bullion lab lots (B2.4, decided 2026-12-11, from the Gold Settlement Ledger the ERP replaces).
// A lot sends pieces of one office and one metal to one lab; it can mix receptions and
// suppliers/customers. A retest lot takes pieces that already have a report, to a lab that has
// not tested them yet. Open (pieces can change) → sent (pieces at the lab) → completed (every
// piece has its result). Open or sent lots can be cancelled. Single reports without a lot stay
// possible (POST /bullion/lab/reports).
import { Router } from 'express';
import { prisma } from '../../../config/prisma.js';
import { signedIn } from '../../../middlewares/auth.js';
import { requirePermission } from '../../../middlewares/permission.js';
import { validate } from '../../../middlewares/validate.js';
import { can, PERMISSIONS } from '../../../permissions/permissions.js';
import { assertOfficeAccess, officeForNew, officeWhere } from '../../../permissions/scope.js';
import { writeAudit } from '../../../utils/audit.js';
import { nextDocNo } from '../../../utils/docNumbers.js';
import { badRequest, notFound } from '../../../utils/errors.js';
import { aiLimiter, readFilesFrom } from '../../../utils/ai.js';
import { idParams } from '../../../utils/validation.js';
import { registerAttachable } from '../../shared/attachments/attachments.service.js';
import { refreshStatus } from '../receptions/receptions.service.js';
import { buildCertificateDraft, readCertificateFiles } from './certificate-reader.js';
import { createInTx } from './lab.service.js';
import * as v from './lab.validation.js';

const MODULE = 'bullion';
const TABLE = 'bullion_lab_lot';
const ACTIVE = ['open', 'sent'];

// ---- reading --------------------------------------------------------------------------------

const itemSelect = {
  id: true,
  line_no: true,
  reception_item_id: true,
  inventory_id: true,
  lab_report_id: true,
  bullion_reception_item: {
    select: {
      id: true,
      line_no: true,
      item_type: true,
      description: true,
      status: true,
      declared_gross_weight_g: true,
      declared_purity_pct: true,
      declared_karat: true,
      declared_fine_weight_g: true,
      office_gross_weight_g: true,
      office_net_weight_g: true,
      office_purity_pct: true,
      office_fine_weight_g: true,
      bullion_reception: { select: { id: true, reception_no: true, party: { select: { id: true, party_code: true, name: true } } } },
      // Where the bar went on: the invoices and the purity reports that carry it (not cancelled ones).
      bullion_invoice_item: { where: { bullion_invoice: { status: { not: 'cancelled' } } }, select: { bullion_invoice: { select: { id: true, invoice_no: true, invoice_type: true, status: true } } } },
      bullion_purity_report_item: { where: { bullion_purity_report: { status: { not: 'cancelled' } } }, select: { bullion_purity_report: { select: { id: true, report_no: true, status: true, report_sent_at: true } } } },
    },
  },
  bullion_inventory: { select: { id: true, stock_code: true, item_type: true, gross_weight_g: true, net_weight_g: true, purity_pct: true, fine_weight_g: true, status: true } },
  bullion_lab_report_bullion_lab_lot_item_lab_report_idTobullion_lab_report: {
    select: { id: true, report_no: true, lab_ref: true, purity_ppt: true, purity_pct: true, net_weight_g: true, fine_weight_g: true, certificate_attachment_id: true, certificate_page: true },
  },
};

const select = {
  id: true,
  lot_no: true,
  ledger_ref: true,
  lot_type: true,
  metal: true,
  status: true,
  sent_at: true,
  completed_at: true,
  cancelled_at: true,
  cancel_reason: true,
  remarks: true,
  created_at: true,
  location: { select: { id: true, code: true, name: true } },
  lab: { select: { id: true, code: true, name: true } },
  user_bullion_lab_lot_created_byTouser: { select: { id: true, first_name: true, last_name: true } },
};

function presentItem({ bullion_reception_item: piece, bullion_inventory: stock, bullion_lab_report_bullion_lab_lot_item_lab_report_idTobullion_lab_report: report, ...rest }) {
  const reception = piece?.bullion_reception;
  const { bullion_invoice_item: invoiceItems = [], bullion_purity_report_item: purityItems = [], ...pieceRest } = piece ?? {};
  const unique = (list) => [...new Map(list.map((x) => [x.id, x])).values()];
  return {
    ...rest,
    piece: piece ? { ...pieceRest, bullion_reception: undefined } : null,
    invoices: unique(invoiceItems.map((i) => i.bullion_invoice)),
    purity_reports: unique(purityItems.map((i) => i.bullion_purity_report)),
    reception: reception ?? null,
    stock: stock ?? null,
    report: report ?? null,
  };
}

function present({ user_bullion_lab_lot_created_byTouser: created_by, bullion_lab_lot_item: items, ...rest }) {
  return { ...rest, created_by, ...(items && { items: items.map(presentItem) }) };
}

export async function get(user, id, db = prisma) {
  const row = await db.bullion_lab_lot.findUnique({ where: { id }, select: { ...select, bullion_lab_lot_item: { select: itemSelect, orderBy: { line_no: 'asc' } } } });
  if (!row) throw notFound('Lab lot not found.');
  assertOfficeAccess(user, MODULE, row.location.id, 'Lab lot');
  return present(row);
}

export async function list(user, { status, lot_type, lab_id, metal, search, page, page_size }) {
  const where = {
    AND: [
      officeWhere(user, MODULE),
      status ? { status } : {},
      lot_type ? { lot_type } : {},
      lab_id ? { lab_id } : {},
      metal ? { metal } : {},
      search ? { OR: [{ lot_no: { contains: search, mode: 'insensitive' } }, { ledger_ref: { contains: search, mode: 'insensitive' } }, { lab: { name: { contains: search, mode: 'insensitive' } } }] } : {},
    ],
  };
  const [total, rows] = await prisma.$transaction([
    prisma.bullion_lab_lot.count({ where }),
    prisma.bullion_lab_lot.findMany({
      where,
      select: { ...select, bullion_lab_lot_item: { select: { lab_report_id: true } } },
      orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * page_size,
      take: page_size,
    }),
  ]);
  return {
    total,
    page,
    page_size,
    data: rows.map(({ bullion_lab_lot_item: items, ...r }) => ({
      ...present(r),
      piece_count: items.length,
      result_count: items.filter((i) => i.lab_report_id).length,
    })),
  };
}

// ---- checks ---------------------------------------------------------------------------------

/** The lot, checked for office access and status. */
async function lotFor(tx, user, id, statuses) {
  const lot = await tx.bullion_lab_lot.findUnique({ where: { id } });
  if (!lot) throw notFound('Lab lot not found.');
  assertOfficeAccess(user, MODULE, lot.location_id, 'Lab lot');
  if (statuses && !statuses.includes(lot.status)) throw badRequest('LOT_STATUS', `This lot is ${lot.status}.`);
  return lot;
}

/**
 * Checks one piece (received piece or stock record) can join the lot: same office and metal,
 * not in another open or sent lot, untested for a lot, tested elsewhere for a retest.
 */
async function checkPiece(tx, lot, p, exceptLotId) {
  const key = p.reception_item_id ? { reception_item_id: p.reception_item_id } : { inventory_id: p.inventory_id };
  let label;
  let locationId;
  let metal;
  if (p.reception_item_id) {
    const item = await tx.bullion_reception_item.findUnique({ where: { id: p.reception_item_id }, include: { bullion_reception: true } });
    if (!item) throw notFound('Piece not found.');
    label = `${item.bullion_reception.reception_no} piece ${item.line_no}`;
    ({ location_id: locationId, metal } = item.bullion_reception);
    if (item.bullion_reception.status === 'cancelled' || item.status === 'returned') throw badRequest('PIECE_RETURNED', `${label} was returned.`);
  } else {
    const stock = await tx.bullion_inventory.findUnique({ where: { id: p.inventory_id } });
    if (!stock) throw notFound('Stock record not found.');
    label = stock.stock_code;
    ({ location_id: locationId, metal } = stock);
    if (stock.reception_item_id) throw badRequest('TEST_THE_PIECE', `${label} came from a reception: add its received piece instead.`);
    if (!['in_stock', 'in_process'].includes(stock.status)) throw badRequest('STOCK_STATUS', `${label} is ${stock.status}.`);
  }
  if (locationId !== lot.location_id) throw badRequest('OTHER_OFFICE', `${label} is in another office.`);
  if (metal !== lot.metal) throw badRequest('OTHER_METAL', `${label} is ${metal}; this lot is ${lot.metal}.`);

  const busy = await tx.bullion_lab_lot_item.findFirst({
    where: { ...key, lab_report_id: null, bullion_lab_lot: { status: { in: ACTIVE }, ...(exceptLotId && { id: { not: exceptLotId } }) } },
    select: { bullion_lab_lot: { select: { lot_no: true } } },
  });
  if (busy) throw badRequest('IN_OTHER_LOT', `${label} is already in lot ${busy.bullion_lab_lot.lot_no}.`);

  const reports = await tx.bullion_lab_report.findMany({ where: key, select: { lab_id: true } });
  if (lot.lot_type === 'lot' && reports.length) throw badRequest('ALREADY_TESTED', `${label} already has a lab report: use a retest lot.`);
  if (lot.lot_type === 'retest') {
    if (!reports.length) throw badRequest('NOT_TESTED', `${label} has no lab report yet: use a normal lot.`);
    if (reports.some((r) => r.lab_id === lot.lab_id)) throw badRequest('SAME_LAB', `${label} was already tested by this lab: a retest goes to a different lab.`);
  }
}

async function addPieces(tx, user, lot, pieces) {
  const seen = new Set();
  const last = await tx.bullion_lab_lot_item.aggregate({ where: { lot_id: lot.id }, _max: { line_no: true } });
  let line = last._max.line_no ?? 0;
  for (const p of pieces) {
    const k = p.reception_item_id ? `r${p.reception_item_id}` : `s${p.inventory_id}`;
    if (seen.has(k)) throw badRequest('DUPLICATE_PIECE', 'A piece is listed twice.');
    seen.add(k);
    const already = await tx.bullion_lab_lot_item.findFirst({ where: { lot_id: lot.id, reception_item_id: p.reception_item_id ?? undefined, inventory_id: p.inventory_id ?? undefined }, select: { id: true } });
    if (already) throw badRequest('DUPLICATE_PIECE', 'A piece is already in this lot.');
    await checkPiece(tx, lot, p, lot.id);
    await tx.bullion_lab_lot_item.create({
      data: { lot_id: lot.id, line_no: ++line, reception_item_id: p.reception_item_id ?? null, inventory_id: p.inventory_id ?? null, created_by: user.id },
    });
  }
}

/** Receptions touched by a lot's pieces (their status follows the pieces). */
async function receptionIds(tx, lotId) {
  const items = await tx.bullion_lab_lot_item.findMany({ where: { lot_id: lotId, reception_item_id: { not: null } }, select: { bullion_reception_item: { select: { reception_id: true } } } });
  return [...new Set(items.map((i) => i.bullion_reception_item.reception_id))];
}

// ---- writing --------------------------------------------------------------------------------

export async function create(user, body) {
  const id = await prisma.$transaction(async (tx) => {
    const locationId = officeForNew(user, MODULE, body.location_id);
    const lab = await tx.lab.findUnique({ where: { id: body.lab_id } });
    if (!lab) throw badRequest('BAD_REFERENCE', 'Lab not found.');
    if (!lab.is_active) throw badRequest('LAB_INACTIVE', 'This lab is not active.');
    const lot = await tx.bullion_lab_lot.create({
      data: {
        lot_no: await nextDocNo(tx, { docType: body.lot_type === 'retest' ? 'RT' : 'LOT', locationId }),
        lot_type: body.lot_type,
        location_id: locationId,
        lab_id: lab.id,
        metal: body.metal,
        status: 'open',
        remarks: body.remarks ?? null,
        created_by: user.id,
        updated_by: user.id,
      },
    });
    await addPieces(tx, user, lot, body.items);
    await writeAudit(tx, { userId: user.id, action: 'create', tableName: TABLE, recordId: lot.id, changes: { lot_no: lot.lot_no, lot_type: lot.lot_type, lab_id: lab.id, pieces: body.items.length } });
    return lot.id;
  });
  return get(user, id);
}

export async function update(user, id, body) {
  await prisma.$transaction(async (tx) => {
    const lot = await lotFor(tx, user, id, ['open', 'sent', 'completed']);
    if ((lot.remarks ?? null) === (body.remarks ?? null)) return;
    await tx.bullion_lab_lot.update({ where: { id }, data: { remarks: body.remarks ?? null, updated_at: new Date(), updated_by: user.id } });
    await writeAudit(tx, { userId: user.id, action: 'update', tableName: TABLE, recordId: id, changes: { remarks: [lot.remarks, body.remarks ?? null] } });
  });
  return get(user, id);
}

export async function addItems(user, id, { items }) {
  await prisma.$transaction(async (tx) => {
    const lot = await lotFor(tx, user, id, ['open']);
    await addPieces(tx, user, lot, items);
    await writeAudit(tx, { userId: user.id, action: 'add_pieces', tableName: TABLE, recordId: id, changes: { pieces: items.length } });
  });
  return get(user, id);
}

export async function removeItem(user, id, itemId) {
  await prisma.$transaction(async (tx) => {
    await lotFor(tx, user, id, ['open']);
    const item = await tx.bullion_lab_lot_item.findFirst({ where: { id: itemId, lot_id: id } });
    if (!item) throw notFound('Piece not found in this lot.');
    if ((await tx.bullion_lab_lot_item.count({ where: { lot_id: id } })) === 1) {
      throw badRequest('LAST_PIECE', 'A lot needs at least one piece. Cancel the lot instead.');
    }
    await tx.bullion_lab_lot_item.delete({ where: { id: itemId } });
    await writeAudit(tx, { userId: user.id, action: 'remove_piece', tableName: TABLE, recordId: id, changes: { line_no: item.line_no } });
  });
  return get(user, id);
}

/** Hands the lot to the lab: waiting received pieces are now "at the lab". */
export async function send(user, id) {
  await prisma.$transaction(async (tx) => {
    await lotFor(tx, user, id, ['open']);
    const items = await tx.bullion_lab_lot_item.findMany({ where: { lot_id: id, reception_item_id: { not: null } }, select: { reception_item_id: true } });
    await tx.bullion_reception_item.updateMany({
      where: { id: { in: items.map((i) => i.reception_item_id) }, status: 'received' },
      data: { status: 'in_lab', updated_at: new Date(), updated_by: user.id },
    });
    for (const rid of await receptionIds(tx, id)) await refreshStatus(tx, rid, user);
    await tx.bullion_lab_lot.update({ where: { id }, data: { status: 'sent', sent_at: new Date(), updated_at: new Date(), updated_by: user.id } });
    await writeAudit(tx, { userId: user.id, action: 'send', tableName: TABLE, recordId: id, changes: { pieces: items.length } });
  });
  return get(user, id);
}

/** Cancels an open or sent lot; pieces still at the lab without any report wait again. */
export async function cancel(user, id, { reason }) {
  await prisma.$transaction(async (tx) => {
    const lot = await lotFor(tx, user, id, ACTIVE);
    if (lot.status === 'sent') {
      const items = await tx.bullion_lab_lot_item.findMany({ where: { lot_id: id, lab_report_id: null, reception_item_id: { not: null } }, select: { reception_item_id: true } });
      for (const { reception_item_id: rid } of items) {
        const tested = await tx.bullion_lab_report.count({ where: { reception_item_id: rid } });
        if (!tested) await tx.bullion_reception_item.updateMany({ where: { id: rid, status: 'in_lab' }, data: { status: 'received', updated_at: new Date(), updated_by: user.id } });
      }
      for (const rid of await receptionIds(tx, id)) await refreshStatus(tx, rid, user);
    }
    const now = new Date();
    await tx.bullion_lab_lot.update({ where: { id }, data: { status: 'cancelled', cancelled_at: now, cancel_reason: reason, updated_at: now, updated_by: user.id } });
    await writeAudit(tx, { userId: user.id, action: 'cancel', tableName: TABLE, recordId: id, changes: { reason } });
  });
  return get(user, id);
}

/** The lab's result for one piece of a sent lot: a new lab report. The lot completes with its last result. */
async function resultInTx(tx, user, lot, itemId, body, labName) {
  const item = await tx.bullion_lab_lot_item.findFirst({ where: { id: itemId, lot_id: lot.id } });
  if (!item) throw notFound('Piece not found in this lot.');
  if (item.lab_report_id) throw badRequest('HAS_RESULT', 'This piece already has its result in this lot. A new test needs a retest lot.');
  const reportId = await createInTx(
    tx,
    user,
    { ...body, reception_item_id: item.reception_item_id ?? undefined, inventory_id: item.inventory_id ?? undefined, external_lab_name: body.external_lab_name ?? labName },
    { lot, lotItem: item },
  );
  await tx.bullion_lab_lot_item.update({ where: { id: itemId }, data: { lab_report_id: reportId } });
  return reportId;
}

/** The lot completes with its last result. */
async function completeIfDone(tx, user, id) {
  const open = await tx.bullion_lab_lot_item.count({ where: { lot_id: id, lab_report_id: null } });
  if (!open) await tx.bullion_lab_lot.update({ where: { id }, data: { status: 'completed', completed_at: new Date(), updated_at: new Date(), updated_by: user.id } });
}

export async function recordResult(user, id, itemId, body) {
  const reportId = await prisma.$transaction(async (tx) => {
    const lot = await lotFor(tx, user, id, ['sent']);
    const lab = await tx.lab.findUnique({ where: { id: lot.lab_id }, select: { name: true } });
    const reportId = await resultInTx(tx, user, lot, itemId, body, lab.name);
    await completeIfDone(tx, user, id);
    return reportId;
  });
  return { lot: await get(user, id), report_id: reportId };
}

/**
 * Results imported from the lab's certificate (B14): shared method, date and certificate file,
 * one row per piece. All or nothing; an error names the row (1-based) that failed.
 */
export async function recordResults(user, id, { results, ...shared }) {
  const ids = results.map((r) => r.item_id);
  if (new Set(ids).size !== ids.length) throw badRequest('DUPLICATE_PIECE', 'A piece appears twice in the import.');
  const reportIds = await prisma.$transaction(async (tx) => {
    const lot = await lotFor(tx, user, id, ['sent']);
    const lab = await tx.lab.findUnique({ where: { id: lot.lab_id }, select: { name: true } });
    const out = [];
    for (const [i, { item_id, ...row }] of results.entries()) {
      try {
        out.push(await resultInTx(tx, user, lot, item_id, { ...shared, ...row }, lab.name));
      } catch (e) {
        e.message = `Row ${i + 1}: ${e.message}`;
        throw e;
      }
    }
    await completeIfDone(tx, user, id);
    await writeAudit(tx, { userId: user.id, action: 'import_results', tableName: TABLE, recordId: id, changes: { lot_no: lot.lot_no, results: results.length } });
    return out;
  });
  return { lot: await get(user, id), report_ids: reportIds };
}

// Files on a lab lot (the lab's certificate PDF): same visibility as the lot.
registerAttachable(TABLE, async (db, recordId, user) => {
  if (!can(user, PERMISSIONS.BULLION_RECEPTION_VIEW, MODULE)) return { canView: false };
  const lot = await db.bullion_lab_lot.findUnique({ where: { id: recordId }, select: { location_id: true, status: true } });
  const scope = officeWhere(user, MODULE);
  if (!lot || ('location_id' in scope && scope.location_id !== lot.location_id)) return { canView: false };
  return { canView: true, canEdit: can(user, PERMISSIONS.BULLION_RECEPTION_MANAGE, MODULE) && lot.status !== 'cancelled' };
});

// ---- routes (mounted at /bullion/lab/lots) --------------------------------------------------

const router = Router();
router.use(signedIn);
const view = requirePermission(PERMISSIONS.BULLION_RECEPTION_VIEW, MODULE);
const manage = requirePermission(PERMISSIONS.BULLION_RECEPTION_MANAGE, MODULE);

router.get('/', view, validate({ query: v.lotListQuery }), async (req, res) => res.json(await list(req.user, req.valid.query)));
router.get('/:id', view, validate({ params: idParams }), async (req, res) => res.json({ data: await get(req.user, req.valid.params.id) }));
router.post('/', manage, validate({ body: v.lotCreateBody }), async (req, res) => res.status(201).json({ data: await create(req.user, req.valid.body) }));
router.patch('/:id', manage, validate({ params: idParams, body: v.lotUpdateBody }), async (req, res) => res.json({ data: await update(req.user, req.valid.params.id, req.valid.body) }));
router.post('/:id/items', manage, validate({ params: idParams, body: v.lotItemsBody }), async (req, res) => res.json({ data: await addItems(req.user, req.valid.params.id, req.valid.body) }));
router.delete('/:id/items/:itemId', manage, validate({ params: v.lotItemParams }), async (req, res) => res.json({ data: await removeItem(req.user, req.valid.params.id, req.valid.params.itemId) }));
router.post('/:id/send', manage, validate({ params: idParams }), async (req, res) => res.json({ data: await send(req.user, req.valid.params.id) }));
router.post('/:id/cancel', manage, validate({ params: idParams, body: v.lotCancelBody }), async (req, res) => res.json({ data: await cancel(req.user, req.valid.params.id, req.valid.body) }));
router.post('/:id/results', manage, validate({ params: idParams, body: v.lotResultsBody }), async (req, res) =>
  res.status(201).json({ data: await recordResults(req.user, req.valid.params.id, req.valid.body) }),
);
// Read the lab's certificate (PDF or pictures) into a DRAFT of the rows of "Import results" (B25). Nothing is saved.
router.post('/:id/read-certificate', manage, validate({ params: idParams }), aiLimiter(), ...readFilesFrom({ maxFiles: 10, maxPdfMb: 20 }), async (req, res) => {
  const lot = await get(req.user, req.valid.params.id);
  if (lot.status !== 'sent') throw badRequest('LOT_NOT_SENT', 'Certificates can be read only for a lot that has been sent to the lab.');
  const { reading, usage, model } = await readCertificateFiles(req.readFiles);
  const draft = buildCertificateDraft(reading, lot);
  await writeAudit(prisma, {
    userId: req.user.id,
    action: 'ai_read_certificate',
    tableName: TABLE,
    recordId: lot.id,
    changes: { lot_no: lot.lot_no, files: req.readFiles.length, model, certificates: draft.certificate_count, input_tokens: usage?.input_tokens ?? null, output_tokens: usage?.output_tokens ?? null },
  });
  res.json({ data: draft });
});
router.post('/:id/items/:itemId/result', manage, validate({ params: v.lotItemParams, body: v.lotResultBody }), async (req, res) =>
  res.status(201).json({ data: await recordResult(req.user, req.valid.params.id, req.valid.params.itemId, req.valid.body) }),
);

export default router;
