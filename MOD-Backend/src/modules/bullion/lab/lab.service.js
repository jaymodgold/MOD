import { prisma } from '../../../config/prisma.js';
import { can, PERMISSIONS } from '../../../permissions/permissions.js';
import { assertOfficeAccess, officeWhere } from '../../../permissions/scope.js';
import { writeAudit } from '../../../utils/audit.js';
import { nextDocNo } from '../../../utils/docNumbers.js';
import { badRequest, notFound } from '../../../utils/errors.js';
import { D, fineWeight, purityFromPpt } from '../../../utils/weights.js';
import { registerAttachable } from '../../shared/attachments/attachments.service.js';
import { fillTest } from '../receptions/pieces.js';
import { refreshStatus, syncStock } from '../receptions/receptions.service.js';

/*
 * Lab reports. One report per test; a retest is a new report and the latest one counts.
 * Reports are never edited: a mistake is fixed by a new report. No approval step.
 */
const MODULE = 'bullion';
const TABLE = 'bullion_lab_report';
const RESULT_FIELDS = ['gross_weight_g', 'net_weight_g', 'fine_weight_g', 'purity_pct', 'karat', 'water_weight_g', 'density'];

/** Works out empty values the same way as the office test (karat, density, purity, fine). */
function completeResult(metal, body) {
  const asLab = Object.fromEntries(RESULT_FIELDS.map((f) => [`lab_${f}`, body[f]]));
  const filled = { ...asLab, ...fillTest(metal, asLab, 'lab', { cut: true }) };
  return Object.fromEntries(RESULT_FIELDS.map((f) => [f, filled[`lab_${f}`] ?? null]));
}

/** The piece or stock record being tested, its office and metal. */
export async function subject(tx, user, { reception_item_id, inventory_id }) {
  if (reception_item_id) {
    const item = await tx.bullion_reception_item.findUnique({ where: { id: reception_item_id }, include: { bullion_reception: true } });
    if (!item) throw notFound('Piece not found.');
    assertOfficeAccess(user, MODULE, item.bullion_reception.location_id, 'Piece');
    if (item.bullion_reception.status === 'cancelled' || item.status === 'returned') {
      throw badRequest('PIECE_RETURNED', 'This piece was returned; it cannot be tested.');
    }
    return { item, reception: item.bullion_reception, metal: item.bullion_reception.metal, locationId: item.bullion_reception.location_id };
  }
  const stock = await tx.bullion_inventory.findUnique({ where: { id: inventory_id } });
  if (!stock) throw notFound('Stock record not found.');
  assertOfficeAccess(user, MODULE, stock.location_id, 'Stock record');
  if (stock.reception_item_id) throw badRequest('TEST_THE_PIECE', 'This stock came from a reception: add the report on the received piece.');
  if (!['in_stock', 'in_process'].includes(stock.status)) throw badRequest('STOCK_STATUS', `This stock is ${stock.status}.`);
  return { stock, metal: stock.metal, locationId: stock.location_id };
}

export async function create(user, body) {
  const id = await prisma.$transaction(async (tx) => createInTx(tx, user, body));
  return get(user, id);
}

/**
 * Saves one report inside a transaction and returns its id. `lot` and `lotItem` are given when
 * the result is entered on a lab lot: the lab is the lot's, and a certificate file must be one
 * attached to that lot.
 */
export async function createInTx(tx, user, body, { lot, lotItem } = {}) {
  {
    const s = await subject(tx, user, body);
    const labId = lot ? lot.lab_id : (body.lab_id ?? null);
    if (labId && !lot) {
      const lab = await tx.lab.findUnique({ where: { id: labId }, select: { is_active: true } });
      if (!lab) throw badRequest('BAD_REFERENCE', 'Lab not found.');
      if (!lab.is_active) throw badRequest('LAB_INACTIVE', 'This lab is not active.');
    }
    // Purity in parts per thousand (as on the certificate) → %, cut to 3 decimals.
    if (body.purity_ppt != null) {
      const fromPpt = purityFromPpt(body.purity_ppt);
      if (body.purity_pct != null && !D(body.purity_pct).eq(fromPpt)) {
        throw badRequest('PPT_MISMATCH', `${body.purity_ppt} ppt is ${fromPpt}%, not ${body.purity_pct}%. Enter one of them.`);
      }
      body = { ...body, purity_pct: fromPpt.toString() };
    }
    if (body.certificate_page != null && !body.certificate_attachment_id) {
      throw badRequest('CERTIFICATE_FILE', 'Choose the certificate file for the page.');
    }
    if (body.certificate_attachment_id) {
      const file = await tx.attachment.findUnique({ where: { id: body.certificate_attachment_id }, select: { table_name: true, record_id: true } });
      if (!file || !lot || file.table_name !== 'bullion_lab_lot' || file.record_id !== lot.id) {
        throw badRequest('CERTIFICATE_FILE', "The certificate must be a file attached to this piece's lab lot.");
      }
    }
    if (s.metal === 'silver' && body.silver_pct != null) {
      throw badRequest('SILVER_PCT', 'For silver, the purity is the silver %; leave "silver %" empty.');
    }
    const result = completeResult(s.metal, body);
    const total = [result.purity_pct, body.silver_pct, body.copper_pct, body.other_metals_pct]
      .reduce((sum, v) => (v == null ? sum : sum.plus(v)), D(0));
    if (total.gt('100.001')) {
      throw badRequest('PCT_TOTAL', `Purity and metal percentages add up to ${total}%; they cannot pass 100%.`);
    }
    const tested_at = body.tested_at ?? new Date();
    const report = await tx.bullion_lab_report.create({
      data: {
        report_no: await nextDocNo(tx, { docType: 'LAB', locationId: s.locationId, at: tested_at }),
        reception_item_id: body.reception_item_id ?? null,
        inventory_id: body.inventory_id ?? null,
        test_method: body.test_method,
        tested_by: user.id,
        tested_at,
        external_lab_name: body.external_lab_name ?? null,
        lab_id: labId,
        lot_item_id: lotItem?.id ?? null,
        lab_ref: body.lab_ref ?? null,
        purity_ppt: body.purity_ppt ?? null,
        certificate_attachment_id: body.certificate_attachment_id ?? null,
        certificate_page: body.certificate_page ?? null,
        ...result,
        silver_pct: body.silver_pct ?? null,
        copper_pct: body.copper_pct ?? null,
        other_metals_pct: body.other_metals_pct ?? null,
        remarks: body.remarks ?? null,
        created_by: user.id,
        updated_by: user.id,
      },
    });

    if (s.item) {
      // The piece is tested; its stock now carries the best known values (this report).
      let item = s.item;
      if (item.status !== 'invoiced') {
        item = await tx.bullion_reception_item.update({ where: { id: item.id }, data: { status: 'tested', updated_at: new Date(), updated_by: user.id } });
      }
      await syncStock(tx, s.reception, item, user);
      await refreshStatus(tx, s.reception.id, user);
    } else if (s.stock.status === 'in_stock') {
      // A stock record without a reception (e.g. a refined bar) takes the result directly.
      const purity = result.purity_pct ?? s.stock.purity_pct;
      const net = result.net_weight_g ?? s.stock.net_weight_g;
      await tx.bullion_inventory.update({
        where: { id: s.stock.id },
        data: {
          gross_weight_g: result.gross_weight_g ?? s.stock.gross_weight_g,
          net_weight_g: net,
          purity_pct: purity,
          fine_weight_g: net != null && purity != null ? fineWeight(net, purity).toString() : s.stock.fine_weight_g,
          updated_at: new Date(),
          updated_by: user.id,
        },
      });
    }
    await writeAudit(tx, {
      userId: user.id,
      action: 'create',
      tableName: TABLE,
      recordId: report.id,
      changes: { report_no: report.report_no, reception_item_id: report.reception_item_id, inventory_id: report.inventory_id, purity_pct: report.purity_pct?.toString() },
    });
    return report.id;
  }
}

// ---- reading --------------------------------------------------------------------------------

const select = {
  id: true,
  report_no: true,
  reception_item_id: true,
  inventory_id: true,
  test_method: true,
  tested_at: true,
  external_lab_name: true,
  lab_ref: true,
  purity_ppt: true,
  certificate_attachment_id: true,
  certificate_page: true,
  lab: { select: { id: true, code: true, name: true } },
  bullion_lab_lot_item_bullion_lab_report_lot_item_idTobullion_lab_lot_item: { select: { id: true, bullion_lab_lot: { select: { id: true, lot_no: true, lot_type: true } } } },
  gross_weight_g: true,
  net_weight_g: true,
  fine_weight_g: true,
  purity_pct: true,
  karat: true,
  water_weight_g: true,
  density: true,
  silver_pct: true,
  copper_pct: true,
  other_metals_pct: true,
  remarks: true,
  created_at: true,
  user_bullion_lab_report_tested_byTouser: { select: { id: true, first_name: true, last_name: true } },
  bullion_reception_item: {
    select: {
      id: true,
      line_no: true,
      item_type: true,
      description: true,
      office_purity_pct: true,
      office_fine_weight_g: true,
      bullion_reception: { select: { id: true, reception_no: true, metal: true, location_id: true, location: { select: { id: true, code: true, name: true, address: true, city: true, country: true, phone: true } }, party: { select: { id: true, party_code: true, name: true } } } },
    },
  },
  bullion_inventory: { select: { id: true, stock_code: true, metal: true, location_id: true, location: { select: { id: true, code: true, name: true, address: true, city: true, country: true, phone: true } } } },
};

function present(row) {
  const {
    user_bullion_lab_report_tested_byTouser: tested_by,
    bullion_reception_item: piece,
    bullion_inventory: stock,
    bullion_lab_lot_item_bullion_lab_report_lot_item_idTobullion_lab_lot_item: lotItem,
    ...rest
  } = row;
  const reception = piece?.bullion_reception;
  return {
    ...rest,
    tested_by,
    lot: lotItem?.bullion_lab_lot ?? null,
    piece: piece
      ? { id: piece.id, line_no: piece.line_no, item_type: piece.item_type, description: piece.description, office_purity_pct: piece.office_purity_pct, office_fine_weight_g: piece.office_fine_weight_g }
      : null,
    reception: reception ? { id: reception.id, reception_no: reception.reception_no, party: reception.party } : null,
    stock: stock ? { id: stock.id, stock_code: stock.stock_code } : null,
    metal: reception?.metal ?? stock?.metal,
    location_id: reception?.location_id ?? stock?.location_id,
    location: reception?.location ?? stock?.location ?? null,
  };
}

/** Lab reports in the user's offices (through the piece's reception or the stock record). */
function scopeWhere(user) {
  const w = officeWhere(user, MODULE);
  if (!('location_id' in w)) return {};
  return {
    OR: [{ bullion_reception_item: { bullion_reception: { location_id: w.location_id } } }, { bullion_inventory: { location_id: w.location_id } }],
  };
}

export async function get(user, id) {
  const row = await prisma.bullion_lab_report.findFirst({ where: { AND: [{ id }, scopeWhere(user)] }, select });
  if (!row) throw notFound('Lab report not found.');
  return present(row);
}

export async function list(user, { reception_item_id, inventory_id, reception_id, test_method, from, to, search, page, page_size }) {
  const where = {
    AND: [
      scopeWhere(user),
      reception_item_id ? { reception_item_id } : {},
      inventory_id ? { inventory_id } : {},
      reception_id ? { bullion_reception_item: { reception_id } } : {},
      test_method ? { test_method } : {},
      from || to ? { tested_at: { ...(from && { gte: from }), ...(to && { lte: to }) } } : {},
      search
        ? {
            OR: [
              { report_no: { contains: search, mode: 'insensitive' } },
              { bullion_reception_item: { bullion_reception: { reception_no: { contains: search, mode: 'insensitive' } } } },
            ],
          }
        : {},
    ],
  };
  const [total, rows] = await prisma.$transaction([
    prisma.bullion_lab_report.count({ where }),
    prisma.bullion_lab_report.findMany({ where, select, orderBy: [{ tested_at: 'desc' }, { id: 'desc' }], skip: (page - 1) * page_size, take: page_size }),
  ]);
  return { total, page, page_size, data: rows.map(present) };
}

/** The lab work queue: pieces waiting for a test or at the lab, oldest reception first. */
export async function queue(user, { status, location_id, page, page_size }) {
  const scope = officeWhere(user, MODULE);
  const where = {
    status: status ? status : { in: ['received', 'in_lab'] },
    bullion_reception: {
      status: { notIn: ['cancelled', 'closed'] },
      ...('location_id' in scope ? { location_id: scope.location_id } : location_id ? { location_id } : {}),
    },
  };
  const [total, rows] = await prisma.$transaction([
    prisma.bullion_reception_item.count({ where }),
    prisma.bullion_reception_item.findMany({
      where,
      orderBy: [{ bullion_reception: { received_at: 'asc' } }, { line_no: 'asc' }],
      skip: (page - 1) * page_size,
      take: page_size,
      select: {
        id: true,
        line_no: true,
        item_type: true,
        status: true,
        description: true,
        declared_gross_weight_g: true,
        declared_net_weight_g: true,
        declared_purity_pct: true,
        declared_fine_weight_g: true,
        office_gross_weight_g: true,
        office_net_weight_g: true,
        office_purity_pct: true,
        office_fine_weight_g: true,
        _count: { select: { bullion_lab_report: true } },
        // The open or sent lot the piece is in, if any.
        bullion_lab_lot_item: {
          where: { lab_report_id: null, bullion_lab_lot: { status: { in: ['open', 'sent'] } } },
          select: { bullion_lab_lot: { select: { id: true, lot_no: true, status: true, lab: { select: { id: true, name: true } } } } },
          take: 1,
        },
        bullion_reception: {
          select: { id: true, reception_no: true, metal: true, received_at: true, location: { select: { id: true, code: true } }, party: { select: { id: true, name: true } } },
        },
      },
    }),
  ]);
  return {
    total,
    page,
    page_size,
    data: rows.map(({ bullion_reception: reception, _count, bullion_lab_lot_item: lots, ...piece }) => ({
      ...piece,
      report_count: _count.bullion_lab_report,
      lot: lots[0]?.bullion_lab_lot ?? null,
      reception,
    })),
  };
}

// Files on a lab report (certificate, photos): same visibility as the report.
registerAttachable(TABLE, async (db, recordId, user) => {
  if (!can(user, PERMISSIONS.BULLION_RECEPTION_VIEW, MODULE)) return { canView: false };
  const row = await db.bullion_lab_report.findFirst({ where: { AND: [{ id: recordId }, scopeWhere(user)] }, select: { id: true } });
  if (!row) return { canView: false };
  return { canView: true, canEdit: can(user, PERMISSIONS.BULLION_RECEPTION_MANAGE, MODULE) };
});
