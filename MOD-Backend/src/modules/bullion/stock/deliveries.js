// Bullion deliveries (B16, decided 2026-12-12, from the ledger's "Delivery LIV-…").
// A delivery ships company stock pieces of one office and metal, "delivered by" a carrier and
// "delivered to" a recipient from the Setup list. The pieces become `delivered`: out of the
// office, still company stock, until a sale invoice takes them (they can be sold, not moved,
// tested or used otherwise). Each piece gets a `delivery_out` movement. Cancelling (with a reason)
// needs every piece still delivered; they go back in stock with `delivery_return`.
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
import { D } from '../../../utils/weights.js';
import { idParams, optionalText, paging } from '../../../utils/validation.js';
import { usableStock } from './stock.service.js';

const MODULE = 'bullion';
const TABLE = 'bullion_delivery';
const s = (v) => (v == null ? null : String(v));
const id = z.coerce.number().int().positive();

// ---- validation -----------------------------------------------------------------------------

export const createBody = z.object({
  location_id: id.optional(),
  metal: z.enum(['gold', 'silver']),
  delivered_at: z.coerce.date().optional(),
  delivered_by_id: id,
  delivered_to_id: id,
  remarks: optionalText(1000),
  inventory_ids: z
    .array(id)
    .min(1, 'Pick at least one piece.')
    .max(500)
    .refine((a) => new Set(a).size === a.length, 'A piece is listed twice.'),
});
const listQuery = z.object({ status: z.enum(['delivered', 'cancelled']).optional(), search: z.string().trim().max(100).optional(), ...paging });
const availableQuery = z.object({ location_id: id.optional(), metal: z.enum(['gold', 'silver']) });
const cancelBody = z.object({ reason: z.string().trim().min(1, 'Give a reason.').max(500) });

// ---- reading --------------------------------------------------------------------------------

const party = { select: { id: true, name: true, phone: true, kind: true } };
const stockSelect = {
  id: true,
  stock_code: true,
  serial_no: true,
  item_type: true,
  status: true,
  gross_weight_g: true,
  net_weight_g: true,
  purity_pct: true,
  fine_weight_g: true,
  bullion_reception_item: { select: { line_no: true, bullion_reception: { select: { id: true, reception_no: true, party: { select: { id: true, name: true } } } } } },
};
const select = {
  id: true,
  delivery_no: true,
  ledger_ref: true,
  metal: true,
  delivered_at: true,
  status: true,
  cancelled_at: true,
  cancel_reason: true,
  remarks: true,
  created_at: true,
  location: { select: { id: true, code: true, name: true, address: true } },
  delivery_party_bullion_delivery_delivered_by_idTodelivery_party: party,
  delivery_party_bullion_delivery_delivered_to_idTodelivery_party: party,
  user_bullion_delivery_created_byTouser: { select: { id: true, first_name: true, last_name: true } },
};

function presentStock({ bullion_reception_item: ri, ...st }) {
  return {
    ...st,
    gross_weight_g: s(st.gross_weight_g),
    net_weight_g: s(st.net_weight_g),
    purity_pct: s(st.purity_pct),
    fine_weight_g: s(st.fine_weight_g),
    reception: ri ? { ...ri.bullion_reception, line_no: ri.line_no } : null,
  };
}

function present(row) {
  const {
    delivery_party_bullion_delivery_delivered_by_idTodelivery_party: delivered_by,
    delivery_party_bullion_delivery_delivered_to_idTodelivery_party: delivered_to,
    user_bullion_delivery_created_byTouser: created_by,
    bullion_delivery_item: items,
    ...rest
  } = row;
  const out = { ...rest, delivered_by, delivered_to, created_by };
  if (!items) return out;
  const pieces = items.map((i) => ({ id: i.id, line_no: i.line_no, stock: presentStock(i.bullion_inventory) }));
  const sum = (f) => s(pieces.reduce((t, p) => t.plus(p.stock[f] ?? 0), D(0)));
  return { ...out, items: pieces, totals: { pieces: pieces.length, gross_weight_g: sum('gross_weight_g'), net_weight_g: sum('net_weight_g'), fine_weight_g: sum('fine_weight_g') } };
}

const withItems = { ...select, bullion_delivery_item: { orderBy: { line_no: 'asc' }, select: { id: true, line_no: true, bullion_inventory: { select: stockSelect } } } };

export async function get(user, deliveryId, db = prisma) {
  const row = await db.bullion_delivery.findUnique({ where: { id: deliveryId }, select: withItems });
  if (!row) throw notFound('Delivery not found.');
  assertOfficeAccess(user, MODULE, row.location.id, 'Delivery');
  return present(row);
}

export async function list(user, { status, search, page, page_size }) {
  const where = {
    AND: [
      officeWhere(user, MODULE),
      status ? { status } : {},
      search
        ? {
            OR: [
              { delivery_no: { contains: search, mode: 'insensitive' } },
              { ledger_ref: { contains: search, mode: 'insensitive' } },
              { delivery_party_bullion_delivery_delivered_to_idTodelivery_party: { name: { contains: search, mode: 'insensitive' } } },
              { delivery_party_bullion_delivery_delivered_by_idTodelivery_party: { name: { contains: search, mode: 'insensitive' } } },
            ],
          }
        : {},
    ],
  };
  const [total, rows] = await prisma.$transaction([
    prisma.bullion_delivery.count({ where }),
    prisma.bullion_delivery.findMany({
      where,
      select: { ...select, bullion_delivery_item: { select: { bullion_inventory: { select: { gross_weight_g: true, fine_weight_g: true } } } } },
      orderBy: [{ delivered_at: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * page_size,
      take: page_size,
    }),
  ]);
  return {
    total,
    page,
    page_size,
    data: rows.map(({ bullion_delivery_item: items, ...r }) => ({
      ...present(r),
      piece_count: items.length,
      gross_weight_g: s(items.reduce((t, i) => t.plus(i.bullion_inventory.gross_weight_g ?? 0), D(0))),
      fine_weight_g: s(items.reduce((t, i) => t.plus(i.bullion_inventory.fine_weight_g ?? 0), D(0))),
    })),
  };
}

/** Company stock of the office and metal that can be delivered: in stock, nothing waiting. */
export async function available(user, { location_id, metal }) {
  const office = officeForNew(user, MODULE, location_id ?? user.location_id ?? undefined);
  const rows = await prisma.bullion_inventory.findMany({
    where: { location_id: office, metal, owner_party_id: null, status: 'in_stock', bullion_inventory_movement: { none: { status: 'pending' } } },
    select: stockSelect,
    orderBy: [{ stock_code: 'asc' }],
    take: 2000,
  });
  return { data: rows.map(presentStock) };
}

// ---- writing --------------------------------------------------------------------------------

async function checkParty(tx, partyId, role) {
  const p = await tx.delivery_party.findUnique({ where: { id: partyId } });
  const kind = role === 'by' ? 'carrier' : 'recipient';
  if (!p || !p.is_active) throw badRequest(role === 'by' ? 'DELIVERED_BY' : 'DELIVERED_TO', `Choose an active ${kind}.`);
  if (![kind, 'both'].includes(p.kind)) throw badRequest(role === 'by' ? 'DELIVERED_BY' : 'DELIVERED_TO', `${p.name} is not a ${kind}.`);
}

export async function create(user, body) {
  const location_id = officeForNew(user, MODULE, body.location_id ?? user.location_id ?? undefined);
  const deliveryId = await prisma.$transaction(async (tx) => {
    await checkParty(tx, body.delivered_by_id, 'by');
    await checkParty(tx, body.delivered_to_id, 'to');
    const stocks = [];
    for (const sid of body.inventory_ids) {
      const st = await usableStock(tx, user, sid);
      if (st.location_id !== location_id) throw badRequest('OTHER_OFFICE', `Stock ${st.stock_code} is in another office.`);
      if (st.metal !== body.metal) throw badRequest('METAL_MISMATCH', `Stock ${st.stock_code} is ${st.metal}.`);
      if (st.owner_party_id) throw badRequest('NOT_COMPANY_STOCK', `Stock ${st.stock_code} belongs to a supplier/customer.`);
      stocks.push(st);
    }
    const at = body.delivered_at ?? new Date();
    const now = new Date();
    const d = await tx.bullion_delivery.create({
      data: {
        delivery_no: await nextDocNo(tx, { docType: 'DL', locationId: location_id, at }),
        location_id,
        metal: body.metal,
        delivered_at: at,
        delivered_by_id: body.delivered_by_id,
        delivered_to_id: body.delivered_to_id,
        status: 'delivered',
        remarks: body.remarks ?? null,
        created_by: user.id,
        updated_by: user.id,
        bullion_delivery_item: { create: stocks.map((st, n) => ({ line_no: n + 1, inventory_id: st.id })) },
      },
    });
    for (const st of stocks) {
      await tx.bullion_inventory.update({ where: { id: st.id }, data: { status: 'delivered', updated_at: now, updated_by: user.id } });
      await tx.bullion_inventory_movement.create({
        data: { inventory_id: st.id, movement_type: 'delivery_out', delivery_id: d.id, from_location_id: location_id, weight_g: st.net_weight_g, moved_at: at, status: 'completed', approved_by: user.id, approved_at: now, created_by: user.id, updated_by: user.id },
      });
    }
    await writeAudit(tx, { userId: user.id, action: 'create', tableName: TABLE, recordId: d.id, changes: { delivery_no: d.delivery_no, pieces: stocks.map((x) => x.stock_code) } });
    return d.id;
  });
  return get(user, deliveryId);
}

export async function cancel(user, deliveryId, { reason }) {
  await prisma.$transaction(async (tx) => {
    const d = await tx.bullion_delivery.findUnique({ where: { id: deliveryId }, include: { bullion_delivery_item: { include: { bullion_inventory: true } } } });
    if (!d) throw notFound('Delivery not found.');
    assertOfficeAccess(user, MODULE, d.location_id, 'Delivery');
    if (d.status !== 'delivered') throw badRequest('DELIVERY_STATUS', 'This delivery is already cancelled.');
    const gone = d.bullion_delivery_item.map((i) => i.bullion_inventory).filter((st) => st.status !== 'delivered');
    if (gone.length) throw badRequest('PIECES_USED', `Already ${gone[0].status}: ${gone.map((st) => st.stock_code).join(', ')}. Cancel the sale first.`);
    const now = new Date();
    for (const { bullion_inventory: st } of d.bullion_delivery_item) {
      await tx.bullion_inventory.update({ where: { id: st.id }, data: { status: 'in_stock', updated_at: now, updated_by: user.id } });
      await tx.bullion_inventory_movement.create({
        data: { inventory_id: st.id, movement_type: 'delivery_return', delivery_id: d.id, to_location_id: d.location_id, weight_g: st.net_weight_g, moved_at: now, status: 'completed', approved_by: user.id, approved_at: now, remarks: reason, created_by: user.id, updated_by: user.id },
      });
    }
    await tx.bullion_delivery.update({ where: { id: deliveryId }, data: { status: 'cancelled', cancelled_at: now, cancel_reason: reason, updated_at: now, updated_by: user.id } });
    await writeAudit(tx, { userId: user.id, action: 'cancel', tableName: TABLE, recordId: deliveryId, changes: { reason } });
  });
  return get(user, deliveryId);
}

/** The status a piece goes back to when a sale releases it: delivered if on an active delivery. */
export async function releasedStatus(tx, inventoryId) {
  const onDelivery = await tx.bullion_delivery_item.count({ where: { inventory_id: inventoryId, bullion_delivery: { status: 'delivered' } } });
  return onDelivery ? 'delivered' : 'in_stock';
}

// ---- routes (mounted at /bullion/deliveries) ------------------------------------------------

const router = Router();
router.use(signedIn);
const view = requirePermission(PERMISSIONS.BULLION_STOCK_VIEW, MODULE);
const manage = requirePermission(PERMISSIONS.BULLION_STOCK_MANAGE, MODULE);

router.get('/', view, validate({ query: listQuery }), async (req, res) => res.json(await list(req.user, req.valid.query)));
router.get('/available', manage, validate({ query: availableQuery }), async (req, res) => res.json(await available(req.user, req.valid.query)));
router.get('/:id', view, validate({ params: idParams }), async (req, res) => res.json({ data: await get(req.user, req.valid.params.id) }));
router.post('/', manage, validate({ body: createBody }), async (req, res) => res.status(201).json({ data: await create(req.user, req.valid.body) }));
router.post('/:id/cancel', manage, validate({ params: idParams, body: cancelBody }), async (req, res) => res.json({ data: await cancel(req.user, req.valid.params.id, req.valid.body) }));

export default router;
