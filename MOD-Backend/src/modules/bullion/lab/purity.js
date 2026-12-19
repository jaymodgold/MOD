// Bullion purity reports (B15, decided 2026-12-12, the ledger's "purity report only" invoices).
// A purity report tells a customer the purity of bars, on the buyer's weight; it has no money,
// no ledger rows and no payments. Bars come from receptions of one office and metal (any
// supplier; the customer's own are offered first). A bar is on at most one open report.
// Purity = the lab report that counts (ppt ÷ 1000, cut to 3 decimals); pure g = buyer weight ×
// purity; ounces = pure g ÷ the ounce (the weight type marked as the ounce, else 31.1034768 g). While a bar lacks its lab result or buyer weight, the
// agreed purity (report's, else the bar's declared) gives provisional columns. "Sent" needs every
// bar complete and can be undone; a sent report cannot be edited or cancelled.
import { Router } from 'express';
import { readFile } from 'node:fs/promises';
import { PDFDocument } from 'pdf-lib';
import { z } from 'zod';
import { prisma } from '../../../config/prisma.js';
import { signedIn } from '../../../middlewares/auth.js';
import { requirePermission } from '../../../middlewares/permission.js';
import { validate } from '../../../middlewares/validate.js';
import { PERMISSIONS } from '../../../permissions/permissions.js';
import { assertOfficeAccess, officeForNew, officeWhere } from '../../../permissions/scope.js';
import { diff, writeAudit } from '../../../utils/audit.js';
import { nextDocNo } from '../../../utils/docNumbers.js';
import { badRequest, notFound } from '../../../utils/errors.js';
import { D, ounceGrams } from '../../../utils/weights.js';
import { decimal, idParams, optionalText, paging } from '../../../utils/validation.js';
import { pathOf } from '../../shared/attachments/attachments.service.js';
import { latestLab } from '../receptions/receptions.service.js';

const MODULE = 'bullion';
const TABLE = 'bullion_purity_report';
const s = (v) => (v == null ? null : String(v));

// ---- validation -----------------------------------------------------------------------------

const buyerWeight = decimal({ places: 3 })
  .refine((v) => Number(v) > 0, 'More than 0.')
  .nullish();
const items = z
  .array(z.object({ reception_item_id: z.coerce.number().int().positive(), buyer_weight_g: buyerWeight }))
  .min(1, 'Add at least one bar.')
  .max(500)
  .refine((a) => new Set(a.map((i) => i.reception_item_id)).size === a.length, 'A bar is listed twice.');
const header = {
  party_id: z.coerce.number().int().positive(),
  report_date: z.coerce.date().optional(),
  agreed_purity_pct: decimal({ places: 3 })
    .refine((v) => Number(v) > 0 && Number(v) <= 100, 'Between 0 and 100.')
    .nullish(),
  remarks: optionalText(1000),
};
export const createBody = z.object({ ...header, metal: z.enum(['gold', 'silver']), location_id: z.coerce.number().int().positive().optional(), items });
export const updateBody = z.object({ ...header, items });
const listQuery = z.object({
  ...paging,
  party_id: z.coerce.number().int().positive().optional(),
  status: z.enum(['open', 'cancelled']).optional(),
  sent: z.enum(['yes', 'no']).optional(),
  search: z.string().trim().max(100).optional(),
});
const barsQuery = z.object({
  location_id: z.coerce.number().int().positive().optional(),
  metal: z.enum(['gold', 'silver']),
  except_report_id: z.coerce.number().int().positive().optional(),
});
const cancelBody = z.object({ reason: z.string().trim().min(1, 'Give a reason.').max(500) });

// ---- reading --------------------------------------------------------------------------------

const pieceSelect = {
  id: true,
  line_no: true,
  item_type: true,
  status: true,
  declared_gross_weight_g: true,
  declared_karat: true,
  declared_purity_pct: true,
  bullion_reception: { select: { id: true, reception_no: true, received_at: true, agreed_karat: true, party: { select: { id: true, party_code: true, name: true } } } },
};

const select = {
  id: true,
  report_no: true,
  ledger_ref: true,
  metal: true,
  report_date: true,
  agreed_purity_pct: true,
  status: true,
  report_sent_at: true,
  cancelled_at: true,
  cancel_reason: true,
  remarks: true,
  created_at: true,
  location: { select: { id: true, code: true, name: true, address: true } },
  party: { select: { id: true, party_code: true, name: true } },
  user_bullion_purity_report_report_sent_byTouser: { select: { id: true, first_name: true, last_name: true } },
  user_bullion_purity_report_created_byTouser: { select: { id: true, first_name: true, last_name: true } },
};

/** One bar's values: lab purity (the report that counts), buyer weight, pure g, ounces, provisional. */
async function barOf(db, row, agreed, oz) {
  const piece = row.bullion_reception_item;
  const lab = await latestLab(db, piece.id);
  const labInfo = lab
    ? {
        report_id: lab.id,
        report_no: lab.report_no,
        lab_ref: lab.lab_ref,
        lab: lab.lab_id ? (await db.lab.findUnique({ where: { id: lab.lab_id }, select: { id: true, code: true, name: true } })) : null,
        purity_ppt: s(lab.purity_ppt),
        purity_pct: s(lab.purity_pct),
        net_weight_g: s(lab.net_weight_g),
        certificate_attachment_id: lab.certificate_attachment_id,
        certificate_page: lab.certificate_page,
      }
    : null;
  const purity = lab?.purity_pct != null ? D(lab.purity_pct) : null;
  const w = row.buyer_weight_g == null ? null : D(row.buyer_weight_g);
  const pure = purity && w ? w.mul(purity).div(100).toDecimalPlaces(3) : null;
  const provPurity = agreed ?? (piece.declared_purity_pct == null ? null : D(piece.declared_purity_pct));
  const provWeight = w ?? (piece.declared_gross_weight_g == null ? null : D(piece.declared_gross_weight_g));
  const provPure = provPurity && provWeight ? provWeight.mul(provPurity).div(100).toDecimalPlaces(3) : null;
  const { bullion_reception: reception, ...p } = piece;
  return {
    id: row.id,
    line_no: row.line_no,
    reception_item_id: piece.id,
    piece: p,
    reception,
    buyer_weight_g: s(row.buyer_weight_g),
    lab: labInfo,
    purity_pct: s(purity),
    pure_weight_g: s(pure),
    ounces: pure ? s(pure.div(oz).toDecimalPlaces(3)) : null,
    provisional: { purity_pct: s(provPurity), pure_weight_g: s(provPure) },
    complete: !!pure,
  };
}

async function present(db, row) {
  const {
    user_bullion_purity_report_report_sent_byTouser: sent_by,
    user_bullion_purity_report_created_byTouser: created_by,
    bullion_purity_report_item: rows,
    ...rest
  } = row;
  const agreed = rest.agreed_purity_pct == null ? null : D(rest.agreed_purity_pct);
  const out = { ...rest, agreed_purity_pct: s(rest.agreed_purity_pct), sent_by, created_by };
  if (!rows) return out;
  const oz = await ounceGrams(db);
  const bars = [];
  for (const r of rows) bars.push(await barOf(db, r, agreed, oz));
  const sum = (f) => bars.reduce((t, b) => (b[f] == null ? t : t.plus(b[f])), D(0));
  const complete = bars.length > 0 && bars.every((b) => b.complete);
  const pure = sum('pure_weight_g');
  const weight = sum('buyer_weight_g');
  return {
    ...out,
    items: bars,
    totals: {
      bars: bars.length,
      complete_bars: bars.filter((b) => b.complete).length,
      buyer_weight_g: s(weight.toDecimalPlaces(3)),
      pure_weight_g: s(pure.toDecimalPlaces(3)),
      ounces: s(pure.div(oz).toDecimalPlaces(3)),
      ounce_g: s(oz),
      purity_pct: weight.gt(0) && complete ? s(pure.div(weight).mul(100).toDecimalPlaces(3, 1)) : null,
      provisional_pure_weight_g: s(bars.reduce((t, b) => (b.provisional.pure_weight_g == null ? t : t.plus(b.provisional.pure_weight_g)), D(0))),
    },
    complete,
  };
}

const withItems = { ...select, bullion_purity_report_item: { orderBy: { line_no: 'asc' }, select: { id: true, line_no: true, buyer_weight_g: true, bullion_reception_item: { select: pieceSelect } } } };

export async function get(user, id, db = prisma) {
  const row = await db.bullion_purity_report.findUnique({ where: { id }, select: withItems });
  if (!row) throw notFound('Purity report not found.');
  assertOfficeAccess(user, MODULE, row.location.id, 'Purity report');
  return present(db, row);
}

export async function list(user, { party_id, status, sent, search, page, page_size }) {
  const where = {
    AND: [
      officeWhere(user, MODULE),
      party_id ? { party_id } : {},
      status ? { status } : {},
      sent === 'yes' ? { report_sent_at: { not: null } } : sent === 'no' ? { report_sent_at: null, status: 'open' } : {},
      search ? { OR: [{ report_no: { contains: search, mode: 'insensitive' } }, { ledger_ref: { contains: search, mode: 'insensitive' } }, { party: { name: { contains: search, mode: 'insensitive' } } }] } : {},
    ],
  };
  const [total, rows] = await prisma.$transaction([
    prisma.bullion_purity_report.count({ where }),
    prisma.bullion_purity_report.findMany({
      where,
      select: { ...select, bullion_purity_report_item: { select: { buyer_weight_g: true } } },
      orderBy: [{ report_date: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * page_size,
      take: page_size,
    }),
  ]);
  const data = [];
  for (const { bullion_purity_report_item: items, ...r } of rows) {
    data.push({
      ...(await present(prisma, r)),
      bar_count: items.length,
      buyer_weight_g: s(items.reduce((t, i) => (i.buyer_weight_g == null ? t : t.plus(i.buyer_weight_g)), D(0))),
      missing_buyer_weights: items.filter((i) => i.buyer_weight_g == null).length,
    });
  }
  return { total, page, page_size, data };
}

/** Bars that can go on a report: pieces of the office and metal, not returned, not on another open report. */
export async function bars(user, { location_id, metal, except_report_id }) {
  const office = officeForNew(user, MODULE, location_id ?? user.location_id ?? undefined);
  const rows = await prisma.bullion_reception_item.findMany({
    where: {
      status: { not: 'returned' },
      bullion_reception: { location_id: office, metal, status: { not: 'cancelled' } },
      bullion_purity_report_item: { none: { bullion_purity_report: { status: 'open', ...(except_report_id && { id: { not: except_report_id } }) } } },
    },
    select: pieceSelect,
    orderBy: [{ bullion_reception: { received_at: 'desc' } }, { line_no: 'asc' }],
    take: 2000,
  });
  const data = [];
  for (const r of rows) {
    const lab = await latestLab(prisma, r.id);
    data.push({ ...r, reception: r.bullion_reception, bullion_reception: undefined, lab: lab ? { report_no: lab.report_no, purity_pct: s(lab.purity_pct) } : null });
  }
  return { data };
}

// ---- writing --------------------------------------------------------------------------------

async function checkBars(tx, { location_id, metal }, list, exceptId) {
  for (const i of list) {
    const piece = await tx.bullion_reception_item.findUnique({ where: { id: i.reception_item_id }, include: { bullion_reception: true } });
    if (!piece) throw notFound('Bar not found.');
    const label = `${piece.bullion_reception.reception_no} bar ${piece.line_no}`;
    if (piece.bullion_reception.location_id !== location_id) throw badRequest('OTHER_OFFICE', `${label} is in another office.`);
    if (piece.bullion_reception.metal !== metal) throw badRequest('OTHER_METAL', `${label} is ${piece.bullion_reception.metal}.`);
    if (piece.status === 'returned' || piece.bullion_reception.status === 'cancelled') throw badRequest('PIECE_RETURNED', `${label} was returned.`);
    const busy = await tx.bullion_purity_report_item.findFirst({
      where: { reception_item_id: piece.id, bullion_purity_report: { status: 'open', ...(exceptId && { id: { not: exceptId } }) } },
      select: { bullion_purity_report: { select: { report_no: true } } },
    });
    if (busy) throw badRequest('ON_OTHER_REPORT', `${label} is already on purity report ${busy.bullion_purity_report.report_no}.`);
  }
}

async function checkParty(tx, partyId) {
  const party = await tx.party.findUnique({ where: { id: partyId }, select: { id: true, is_active: true, party_type: true } });
  if (!party || !party.is_active) throw badRequest('PARTY', 'Choose an active customer.');
  if (party.party_type === 'supplier') throw badRequest('PARTY_TYPE', 'A purity report goes to a customer (or a party that is both).');
}

export async function create(user, body) {
  const location_id = officeForNew(user, MODULE, body.location_id ?? user.location_id ?? undefined);
  const id = await prisma.$transaction(async (tx) => {
    await checkParty(tx, body.party_id);
    await checkBars(tx, { location_id, metal: body.metal }, body.items);
    const at = body.report_date ?? new Date();
    const row = await tx.bullion_purity_report.create({
      data: {
        report_no: await nextDocNo(tx, { docType: 'PR', locationId: location_id, at }),
        location_id,
        party_id: body.party_id,
        metal: body.metal,
        report_date: at,
        agreed_purity_pct: body.agreed_purity_pct ?? null,
        status: 'open',
        remarks: body.remarks ?? null,
        created_by: user.id,
        updated_by: user.id,
        bullion_purity_report_item: {
          create: body.items.map((i, n) => ({ line_no: n + 1, reception_item_id: i.reception_item_id, buyer_weight_g: i.buyer_weight_g ?? null, created_by: user.id, updated_by: user.id })),
        },
      },
    });
    await writeAudit(tx, { userId: user.id, action: 'create', tableName: TABLE, recordId: row.id, changes: { report_no: row.report_no, bars: body.items.length } });
    return row.id;
  });
  return get(user, id);
}

async function openReport(tx, user, id) {
  const r = await tx.bullion_purity_report.findUnique({ where: { id }, include: { bullion_purity_report_item: true } });
  if (!r) throw notFound('Purity report not found.');
  assertOfficeAccess(user, MODULE, r.location_id, 'Purity report');
  if (r.status !== 'open') throw badRequest('REPORT_STATUS', 'This purity report is cancelled.');
  return r;
}

/** Header and bars (with buyer weights) replace the old ones; only before the report is sent. */
export async function update(user, id, body) {
  await prisma.$transaction(async (tx) => {
    const r = await openReport(tx, user, id);
    if (r.report_sent_at) throw badRequest('REPORT_SENT', 'This report was sent: undo "sent" to change it.');
    await checkParty(tx, body.party_id);
    await checkBars(tx, r, body.items, id);
    const before = { party_id: r.party_id, agreed_purity_pct: s(r.agreed_purity_pct), remarks: r.remarks, bars: r.bullion_purity_report_item.map((i) => [i.reception_item_id, s(i.buyer_weight_g)]) };
    const after = { party_id: body.party_id, agreed_purity_pct: body.agreed_purity_pct ?? null, remarks: body.remarks ?? null, bars: body.items.map((i) => [i.reception_item_id, i.buyer_weight_g ?? null]) };
    await tx.bullion_purity_report_item.deleteMany({ where: { report_id: id } });
    await tx.bullion_purity_report.update({
      where: { id },
      data: {
        party_id: body.party_id,
        ...(body.report_date && { report_date: body.report_date }),
        agreed_purity_pct: body.agreed_purity_pct ?? null,
        remarks: body.remarks ?? null,
        updated_by: user.id,
        updated_at: new Date(),
        bullion_purity_report_item: {
          create: body.items.map((i, n) => ({ line_no: n + 1, reception_item_id: i.reception_item_id, buyer_weight_g: i.buyer_weight_g ?? null, created_by: user.id, updated_by: user.id })),
        },
      },
    });
    await writeAudit(tx, { userId: user.id, action: 'update', tableName: TABLE, recordId: id, changes: diff(before, after) });
  });
  return get(user, id);
}

export async function markSent(user, id, sent) {
  await prisma.$transaction(async (tx) => {
    const r = await openReport(tx, user, id);
    if (sent) {
      if (r.report_sent_at) throw badRequest('REPORT_SENT', 'This report is already marked sent.');
      const full = await get(user, id, tx);
      if (full.items.some((b) => !b.buyer_weight_g)) throw badRequest('BUYER_WEIGHT_MISSING', 'Enter every buyer weight before sending.');
      if (!full.complete) throw badRequest('LAB_PENDING', 'Every bar needs its lab result before sending.');
    } else if (!r.report_sent_at) throw badRequest('NOT_SENT', 'This report is not marked sent.');
    await tx.bullion_purity_report.update({ where: { id }, data: { report_sent_at: sent ? new Date() : null, report_sent_by: sent ? user.id : null, updated_by: user.id, updated_at: new Date() } });
    await writeAudit(tx, { userId: user.id, action: sent ? 'report_sent' : 'report_unsent', tableName: TABLE, recordId: id, changes: {} });
  });
  return get(user, id);
}

export async function cancel(user, id, { reason }) {
  await prisma.$transaction(async (tx) => {
    const r = await openReport(tx, user, id);
    if (r.report_sent_at) throw badRequest('REPORT_SENT', 'This report was sent: undo "sent" before cancelling.');
    await tx.bullion_purity_report.update({ where: { id }, data: { status: 'cancelled', cancelled_at: new Date(), cancel_reason: reason, updated_by: user.id, updated_at: new Date() } });
    await writeAudit(tx, { userId: user.id, action: 'cancel', tableName: TABLE, recordId: id, changes: { reason } });
  });
  return get(user, id);
}

/** One PDF of each bar's certificate page, in bar order (bars without a page are skipped). */
export async function certificates(user, id) {
  const report = await get(user, id);
  const out = await PDFDocument.create();
  const files = new Map();
  for (const b of report.items) {
    const fileId = b.lab?.certificate_attachment_id;
    const page = b.lab?.certificate_page;
    if (!fileId || !page) continue;
    if (!files.has(fileId)) {
      const f = await prisma.attachment.findUnique({ where: { id: fileId } });
      files.set(fileId, f?.mime_type === 'application/pdf' ? await PDFDocument.load(await readFile(pathOf(f.stored_name)), { ignoreEncryption: true }).catch(() => null) : null);
    }
    const doc = files.get(fileId);
    if (!doc || page > doc.getPageCount()) continue;
    const [copy] = await out.copyPages(doc, [page - 1]);
    out.addPage(copy);
  }
  if (!out.getPageCount()) throw badRequest('NO_CERTIFICATES', 'No bar of this report has a certificate page.');
  return { file_name: `${report.report_no}-certificates.pdf`, bytes: await out.save() };
}

// ---- routes (mounted at /bullion/lab/purity-reports) ----------------------------------------

const router = Router();
router.use(signedIn);
const view = requirePermission(PERMISSIONS.BULLION_RECEPTION_VIEW, MODULE);
const manage = requirePermission(PERMISSIONS.BULLION_RECEPTION_MANAGE, MODULE);

router.get('/', view, validate({ query: listQuery }), async (req, res) => res.json(await list(req.user, req.valid.query)));
router.get('/bars', manage, validate({ query: barsQuery }), async (req, res) => res.json(await bars(req.user, req.valid.query)));
router.get('/:id', view, validate({ params: idParams }), async (req, res) => res.json({ data: await get(req.user, req.valid.params.id) }));
router.get('/:id/certificates', view, validate({ params: idParams }), async (req, res) => {
  const f = await certificates(req.user, req.valid.params.id);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${f.file_name}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.end(Buffer.from(f.bytes));
});
router.post('/', manage, validate({ body: createBody }), async (req, res) => res.status(201).json({ data: await create(req.user, req.valid.body) }));
router.put('/:id', manage, validate({ params: idParams, body: updateBody }), async (req, res) => res.json({ data: await update(req.user, req.valid.params.id, req.valid.body) }));
router.post('/:id/sent', manage, validate({ params: idParams }), async (req, res) => res.json({ data: await markSent(req.user, req.valid.params.id, true) }));
router.delete('/:id/sent', manage, validate({ params: idParams }), async (req, res) => res.json({ data: await markSent(req.user, req.valid.params.id, false) }));
router.post('/:id/cancel', manage, validate({ params: idParams, body: cancelBody }), async (req, res) => res.json({ data: await cancel(req.user, req.valid.params.id, req.valid.body) }));

export default router;
