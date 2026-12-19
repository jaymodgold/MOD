// Bullion melting, refining and silver separation (A8.2): validation, service and routes.
//
// - Started by the Inventory Manager (or Admin) with company stock of one office and one metal
//   (silver separation: gold in, gold and silver out). No approval. Inputs leave stock as
//   `in_process`; on completion they become `melted` and the outputs are new stock records.
// - Cost of the inputs is shared over the outputs: by market value (fine x today's buy rate) for
//   silver separation, by fine weight otherwise. The refinery fee is an expense, not stock cost:
//   Accounts makes a fee-only invoice and links it to the process.
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../../config/prisma.js';
import { signedIn } from '../../../middlewares/auth.js';
import { requirePermission } from '../../../middlewares/permission.js';
import { validate } from '../../../middlewares/validate.js';
import { can, PERMISSIONS } from '../../../permissions/permissions.js';
import { assertOfficeAccess, officeForNew, officeWhere } from '../../../permissions/scope.js';
import { writeAudit } from '../../../utils/audit.js';
import { nextDocNo } from '../../../utils/docNumbers.js';
import { badRequest, forbidden, notFound } from '../../../utils/errors.js';
import { decimal, idParams, optionalText, paging } from '../../../utils/validation.js';
import { D, fineWeight } from '../../../utils/weights.js';
import { lookup as lookupMetalRate } from '../rates/rates.service.js';
import { latestLab } from '../receptions/receptions.service.js';
import { usableStock } from '../stock/stock.service.js';
import { placesOf } from '../../../utils/places.js';

const MODULE = 'bullion';
const TABLE = 'bullion_process';
const s = (v) => (v == null ? null : v.toString());
const sum = (rows, k) => rows.reduce((t, r) => t.plus(r[k] ?? 0), D(0));

// ---------------------------------------------------------------------------------------------
// Validation

const id = z.coerce.number().int().positive();
const weight = decimal({ places: 3 }).refine((v) => Number(v) > 0, 'More than 0.');

const createBody = z.object({
  location_id: id.optional(),
  process_type: z.enum(['melting', 'refining', 'silver_separation']),
  refinery_party_id: id.nullish(), // outside refinery, if any
  started_at: z.coerce.date().optional(),
  inventory_ids: z.array(id).min(1).max(200),
  remarks: optionalText(1000),
});

const output = z.object({
  metal: z.enum(['gold', 'silver']),
  item_type: z.enum(['bar', 'scrap']),
  gross_weight_g: weight,
  net_weight_g: weight.nullish(), // empty → gross
  purity_pct: decimal({ places: 3 }).refine((v) => Number(v) > 0 && Number(v) <= 100, 'Between 0 and 100.'),
  serial_no: optionalText(100),
  refiner_name: optionalText(200),
});
const completeBody = z.object({ completed_at: z.coerce.date().optional(), outputs: z.array(output).min(1).max(200), remarks: optionalText(1000) });
const linkBody = z.object({ service_invoice_id: id.nullable(), refinery_party_id: id.nullish() });
const cancelBody = z.object({ reason: z.string().trim().min(1, 'Give a reason.').max(1000) });
const listQuery = z.object({
  process_type: z.enum(['melting', 'refining', 'silver_separation']).optional(),
  status: z.enum(['open', 'completed', 'cancelled']).optional(),
  location_id: id.optional(),
  ...paging,
});

// ---------------------------------------------------------------------------------------------
// Service

async function load(tx, user, pid) {
  const p = await tx.bullion_process.findUnique({ where: { id: pid } });
  if (!p) throw notFound('Process not found.');
  assertOfficeAccess(user, MODULE, p.location_id, 'Process');
  return p;
}

async function create(user, body) {
  const pid = await prisma.$transaction(async (tx) => {
    const location_id = officeForNew(user, MODULE, body.location_id);
    const stocks = [];
    for (const sid of new Set(body.inventory_ids)) {
      const st = await usableStock(tx, user, sid);
      if (st.location_id !== location_id) throw badRequest('OTHER_OFFICE', `Stock ${st.stock_code} is in another office.`);
      if (st.owner_party_id) throw badRequest('NOT_COMPANY_STOCK', `Stock ${st.stock_code} belongs to a supplier/customer.`);
      if (st.reception_item_id) {
        const item = await tx.bullion_reception_item.findUnique({ where: { id: st.reception_item_id }, select: { status: true } });
        if (item.status !== 'invoiced') throw badRequest('NOT_INVOICED', `Stock ${st.stock_code} is not bought yet (its piece is not invoiced).`);
      }
      stocks.push(st);
    }
    const metals = new Set(stocks.map((x) => x.metal));
    if (metals.size > 1) throw badRequest('ONE_METAL', 'A process takes one metal.');
    if (body.process_type === 'silver_separation' && !metals.has('gold')) throw badRequest('SEPARATION_GOLD', 'Silver separation takes gold.');
    const started_at = body.started_at ?? new Date();
    const p = await tx.bullion_process.create({
      data: {
        process_no: await nextDocNo(tx, { docType: 'PR', locationId: location_id, at: started_at }),
        process_type: body.process_type,
        location_id,
        refinery_party_id: body.refinery_party_id ?? null,
        started_at,
        input_weight_g: s(sum(stocks, 'net_weight_g')),
        input_fine_weight_g: s(sum(stocks, 'fine_weight_g')),
        status: 'open',
        remarks: body.remarks ?? null,
        created_by: user.id,
        updated_by: user.id,
      },
    });
    for (const st of stocks) {
      await tx.bullion_process_input.create({ data: { process_id: p.id, inventory_id: st.id, weight_g: s(st.net_weight_g ?? 0), fine_weight_g: s(st.fine_weight_g), created_by: user.id, updated_by: user.id } });
      await tx.bullion_inventory.update({ where: { id: st.id }, data: { status: 'in_process', updated_at: new Date(), updated_by: user.id } });
      await tx.bullion_inventory_movement.create({
        data: { inventory_id: st.id, movement_type: 'process_out', from_location_id: location_id, process_id: p.id, weight_g: s(st.net_weight_g), moved_at: started_at, status: 'completed', approved_by: user.id, approved_at: new Date(), created_by: user.id, updated_by: user.id },
      });
    }
    await writeAudit(tx, { userId: user.id, action: 'create', tableName: TABLE, recordId: p.id, changes: { process_no: p.process_no, process_type: p.process_type, inputs: stocks.map((x) => x.stock_code) } });
    return p.id;
  });
  return get(user, pid);
}

/** Shares a cost over outputs by weights (`basis` per output); the last takes the remainder. */
export function shareCost(total, basis, places = 2) {
  const all = basis.reduce((t, b) => t.plus(b), D(0));
  if (all.lte(0)) return basis.map(() => null);
  let left = D(total);
  return basis.map((b, i) => {
    if (i === basis.length - 1) return s(left);
    const part = D(total).mul(b).div(all).toDecimalPlaces(places);
    left = left.minus(part);
    return s(part);
  });
}

async function complete(user, pid, { completed_at, outputs, remarks }) {
  await prisma.$transaction(async (tx) => {
    const p = await load(tx, user, pid);
    if (p.status !== 'open') throw badRequest('PROCESS_STATUS', `This process is ${p.status}.`);
    const inputs = await tx.bullion_process_input.findMany({ where: { process_id: pid }, include: { bullion_inventory: true } });
    const metal = inputs[0].bullion_inventory.metal;
    const at = completed_at ?? new Date();
    const outs = outputs.map((o) => {
      if (p.process_type !== 'silver_separation' && o.metal !== metal) throw badRequest('METAL_MISMATCH', `This process gives ${metal}.`);
      const net = o.net_weight_g ?? o.gross_weight_g;
      if (D(net).gt(o.gross_weight_g)) throw badRequest('NET_ABOVE_GROSS', 'Net weight cannot be more than gross weight.');
      return { ...o, net_weight_g: net, fine_weight_g: s(fineWeight(net, o.purity_pct)) };
    });
    const main = outs.filter((o) => o.metal === metal);
    const silverOut = outs.filter((o) => o.metal === 'silver' && metal === 'gold');
    const inFine = D(p.input_fine_weight_g ?? 0);
    const outFine = sum(main, 'fine_weight_g');
    if (outFine.gt(inFine)) throw badRequest('OUTPUT_ABOVE_INPUT', `Output fine ${outFine} g is more than input fine ${inFine} g.`);

    // Silver inside the gold inputs, when their lab reports give it.
    let silverIn = null;
    if (metal === 'gold') {
      let known = true;
      let total = D(0);
      for (const i of inputs) {
        const st = i.bullion_inventory;
        const lab = st.reception_item_id ? await latestLab(tx, st.reception_item_id) : await tx.bullion_lab_report.findFirst({ where: { inventory_id: st.id }, orderBy: [{ tested_at: 'desc' }, { id: 'desc' }] });
        if (lab?.silver_pct == null) known = false;
        else total = total.plus(D(i.weight_g).mul(lab.silver_pct).div(100));
      }
      silverIn = known ? total.toDecimalPlaces(3) : null;
    }

    // Cost: shared by market value for separation, by fine weight otherwise. Any input without
    // cost (unfixed metal) leaves the outputs without cost.
    const costs = inputs.map((i) => i.bullion_inventory);
    const currencies = new Set(costs.map((c) => c.cost_currency_code));
    const costKnown = costs.every((c) => c.cost_amount != null) && currencies.size === 1;
    let shares = outs.map(() => null);
    if (costKnown) {
      let basis = outs.map((o) => D(o.fine_weight_g));
      if (p.process_type === 'silver_separation') {
        const rates = {};
        for (const m of new Set(outs.map((o) => o.metal))) {
          const { rate } = await lookupMetalRate({ metal: m, location_id: p.location_id, at, fallbackToLatest: true }, tx);
          rates[m] = rate ? D(rate.buy_per_gram) : null;
        }
        if (Object.values(rates).every(Boolean)) basis = outs.map((o) => D(o.fine_weight_g).mul(rates[o.metal]));
      }
      // The outputs carry the cost of the fine grams that came out; the cost of the grams lost is expensed
      // now (Profit and losses, "weight loss"), so it must not stay in the stock cost as well (it would be
      // counted again when the output is sold). Same expression as the report: loss × (input cost ÷ input fine).
      const totalCost = sum(costs, 'cost_amount');
      const places = await placesOf(tx, [...currencies][0]);
      const lossCost = inFine.gt(0) ? D(inFine.minus(outFine)).mul(totalCost.div(inFine)).toDecimalPlaces(places) : D(0);
      shares = shareCost(totalCost.minus(lossCost), basis, places);
    }

    for (const [i, o] of outs.entries()) {
      const st = await tx.bullion_inventory.create({
        data: {
          stock_code: await nextDocNo(tx, { docType: 'ST', locationId: p.location_id, at }),
          metal: o.metal,
          location_id: p.location_id,
          source_process_id: pid,
          item_type: o.item_type,
          serial_no: o.serial_no ?? null,
          refiner_name: o.refiner_name ?? null,
          gross_weight_g: o.gross_weight_g,
          net_weight_g: o.net_weight_g,
          purity_pct: o.purity_pct,
          fine_weight_g: o.fine_weight_g,
          cost_amount: shares[i],
          cost_currency_code: shares[i] == null ? null : [...currencies][0],
          status: 'in_stock',
          created_by: user.id,
          updated_by: user.id,
        },
      });
      await tx.bullion_inventory_movement.create({
        data: { inventory_id: st.id, movement_type: 'process_in', to_location_id: p.location_id, process_id: pid, weight_g: o.net_weight_g, moved_at: at, status: 'completed', approved_by: user.id, approved_at: new Date(), created_by: user.id, updated_by: user.id },
      });
    }
    await tx.bullion_inventory.updateMany({ where: { id: { in: inputs.map((i) => i.inventory_id) } }, data: { status: 'melted', updated_at: new Date(), updated_by: user.id } });

    const outWeight = sum(main, 'net_weight_g');
    const silverOutFine = silverOut.length ? sum(silverOut, 'fine_weight_g') : null;
    await tx.bullion_process.update({
      where: { id: pid },
      data: {
        status: 'completed',
        completed_at: at,
        output_weight_g: s(outWeight),
        loss_weight_g: s(D(p.input_weight_g ?? 0).minus(outWeight)),
        output_fine_weight_g: s(outFine),
        loss_fine_weight_g: s(inFine.minus(outFine)),
        silver_input_fine_g: s(silverIn),
        silver_output_fine_g: s(silverOutFine),
        silver_loss_fine_g: silverIn != null && silverOutFine != null ? s(silverIn.minus(silverOutFine)) : null,
        ...(remarks && { remarks }),
        updated_at: new Date(),
        updated_by: user.id,
      },
    });
    await writeAudit(tx, { userId: user.id, action: 'complete', tableName: TABLE, recordId: pid, changes: { outputs: outs.length, output_fine_weight_g: s(outFine), loss_fine_weight_g: s(inFine.minus(outFine)) } });
  });
  return get(user, pid);
}

/** An open process can be cancelled: the inputs go back to stock. */
async function cancel(user, pid, { reason }) {
  await prisma.$transaction(async (tx) => {
    const p = await load(tx, user, pid);
    if (p.status !== 'open') throw badRequest('PROCESS_STATUS', `This process is ${p.status}.`);
    const inputs = await tx.bullion_process_input.findMany({ where: { process_id: pid }, include: { bullion_inventory: true } });
    for (const i of inputs) {
      await tx.bullion_inventory.update({ where: { id: i.inventory_id }, data: { status: 'in_stock', updated_at: new Date(), updated_by: user.id } });
      await tx.bullion_inventory_movement.create({
        data: { inventory_id: i.inventory_id, movement_type: 'process_in', to_location_id: p.location_id, process_id: pid, weight_g: s(i.weight_g), moved_at: new Date(), status: 'completed', approved_by: user.id, approved_at: new Date(), remarks: `Process cancelled: ${reason}`, created_by: user.id, updated_by: user.id },
      });
    }
    await tx.bullion_process.update({ where: { id: pid }, data: { status: 'cancelled', updated_at: new Date(), updated_by: user.id } });
    await writeAudit(tx, { userId: user.id, action: 'cancel', tableName: TABLE, recordId: pid, changes: { reason } });
  });
  return get(user, pid);
}

/** Accounts links the refinery's fee-only invoice (or removes the link). */
async function link(user, pid, { service_invoice_id, refinery_party_id }) {
  await prisma.$transaction(async (tx) => {
    const p = await load(tx, user, pid);
    if (p.status === 'cancelled') throw badRequest('PROCESS_STATUS', 'This process is cancelled.');
    if (service_invoice_id) {
      const inv = await tx.bullion_invoice.findUnique({ where: { id: service_invoice_id } });
      if (!inv || inv.status === 'cancelled') throw badRequest('BAD_REFERENCE', 'Invoice not found or cancelled.');
      if (inv.metal != null || inv.invoice_type !== 'purchase') throw badRequest('NOT_FEE_INVOICE', `Invoice ${inv.invoice_no} is not a fee-only purchase invoice.`);
      refinery_party_id ??= inv.party_id;
    }
    await tx.bullion_process.update({
      where: { id: pid },
      data: { service_invoice_id, ...(refinery_party_id !== undefined && { refinery_party_id }), updated_at: new Date(), updated_by: user.id },
    });
    await writeAudit(tx, { userId: user.id, action: 'link_fee', tableName: TABLE, recordId: pid, changes: { service_invoice_id, refinery_party_id } });
  });
  return get(user, pid);
}

const stockBrief = { id: true, stock_code: true, metal: true, item_type: true, net_weight_g: true, fine_weight_g: true, purity_pct: true, cost_amount: true, status: true };
const select = {
  id: true, process_no: true, process_type: true, started_at: true, completed_at: true, status: true, remarks: true,
  input_weight_g: true, output_weight_g: true, loss_weight_g: true, input_fine_weight_g: true, output_fine_weight_g: true, loss_fine_weight_g: true,
  silver_input_fine_g: true, silver_output_fine_g: true, silver_loss_fine_g: true,
  location: { select: { id: true, code: true, name: true } },
  party: { select: { id: true, party_code: true, name: true } },
  bullion_invoice: { select: { id: true, invoice_no: true, total_amount: true, currency_code: true } },
};

function present({ party: refinery, bullion_invoice: fee_invoice, bullion_process_input: inputs, bullion_inventory: outputs, ...p }) {
  const loss_pct = p.input_fine_weight_g && p.loss_fine_weight_g != null && D(p.input_fine_weight_g).gt(0) ? s(D(p.loss_fine_weight_g).div(p.input_fine_weight_g).mul(100).toDecimalPlaces(3)) : null;
  return { ...p, loss_pct, refinery, fee_invoice, ...(inputs && { inputs: inputs.map((i) => ({ ...i.bullion_inventory, weight_g: i.weight_g })) }), ...(outputs && { outputs }) };
}

async function get(user, pid) {
  const row = await prisma.bullion_process.findUnique({
    where: { id: pid },
    select: {
      ...select,
      bullion_process_input: { orderBy: { id: 'asc' }, select: { weight_g: true, bullion_inventory: { select: stockBrief } } },
      bullion_inventory: { orderBy: { id: 'asc' }, select: stockBrief },
    },
  });
  if (!row) throw notFound('Process not found.');
  assertOfficeAccess(user, MODULE, row.location.id, 'Process');
  return present(row);
}

async function list(user, { process_type, status, location_id, page, page_size }) {
  const where = { AND: [officeWhere(user, MODULE), process_type ? { process_type } : {}, status ? { status } : {}, location_id ? { location_id } : {}] };
  const [total, rows] = await prisma.$transaction([
    prisma.bullion_process.count({ where }),
    prisma.bullion_process.findMany({ where, select, orderBy: { id: 'desc' }, skip: (page - 1) * page_size, take: page_size }),
  ]);
  return { total, page, page_size, data: rows.map(present) };
}

// ---------------------------------------------------------------------------------------------
// Routes

const router = Router();
router.use(signedIn);
const view = requirePermission(PERMISSIONS.BULLION_PROCESS_VIEW, MODULE);
const manage = requirePermission(PERMISSIONS.BULLION_PROCESS_MANAGE, MODULE);
// The fee invoice is linked by whoever makes invoices (Accounts) or runs the process.
const linker = (req, _res, next) =>
  next(can(req.user, PERMISSIONS.BULLION_INVOICE_MANAGE, MODULE) || can(req.user, PERMISSIONS.BULLION_PROCESS_MANAGE, MODULE) ? undefined : forbidden());

router.get('/', view, validate({ query: listQuery }), async (req, res) => res.json(await list(req.user, req.valid.query)));
router.get('/:id', view, validate({ params: idParams }), async (req, res) => res.json({ data: await get(req.user, req.valid.params.id) }));
router.post('/', manage, validate({ body: createBody }), async (req, res) => res.status(201).json({ data: await create(req.user, req.valid.body) }));
router.post('/:id/complete', manage, validate({ params: idParams, body: completeBody }), async (req, res) =>
  res.json({ data: await complete(req.user, req.valid.params.id, req.valid.body) }),
);
router.post('/:id/cancel', manage, validate({ params: idParams, body: cancelBody }), async (req, res) =>
  res.json({ data: await cancel(req.user, req.valid.params.id, req.valid.body) }),
);
router.patch('/:id/fee-invoice', linker, validate({ params: idParams, body: linkBody }), async (req, res) =>
  res.json({ data: await link(req.user, req.valid.params.id, req.valid.body) }),
);

export default router;
