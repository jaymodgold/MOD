import { Prisma } from '@prisma/client';
import { prisma } from '../../../config/prisma.js';
import { env } from '../../../config/env.js';
import { diff, writeAudit } from '../../../utils/audit.js';
import { badRequest, conflict, notFound } from '../../../utils/errors.js';
import { dayRange, localDate } from '../../../utils/time.js';
import { isUsed } from '../../../utils/usage.js';
import { AREAS, ROLES } from '../../../permissions/permissions.js';
import { registerApprovalHandler, requestApproval } from '../approvals/approvals.service.js';

// ---- currencies -----------------------------------------------------------------------------

const currencySelect = {
  id: true,
  code: true,
  name: true,
  symbol: true,
  decimals: true,
  rate_mode: true,
  min_rate: true,
  max_rate: true,
  is_base: true,
  is_active: true,
  created_at: true,
  updated_at: true,
};

export async function listCurrencies({ status }) {
  const rows = await prisma.currency.findMany({
    where: status === 'active' ? { is_active: true } : status === 'inactive' ? { is_active: false } : {},
    orderBy: [{ is_base: 'desc' }, { code: 'asc' }],
    select: currencySelect,
  });
  const out = [];
  for (const r of rows) out.push({ ...r, can_delete: await canDelete(r) }); // few rows; one at a time
  return out;
}

async function findCurrency(db, id) {
  const row = await db.currency.findUnique({ where: { id } });
  if (!row) throw notFound('Currency not found.');
  return row;
}

/** Other modules call this to check a currency code they are about to save. */
export async function assertCurrency(db, code, { activeOnly = true } = {}) {
  if (!code) return;
  const row = await db.currency.findUnique({ where: { code }, select: { is_active: true } });
  if (!row) throw badRequest('UNKNOWN_CURRENCY', `Currency ${code} does not exist. Add it first.`);
  if (activeOnly && !row.is_active) throw badRequest('CURRENCY_INACTIVE', `Currency ${code} is not active.`);
}

export async function createCurrency(actor, data) {
  return prisma.$transaction(async (tx) => {
    // The first currency becomes the base currency.
    const is_base = (await tx.currency.count()) === 0;
    const row = await tx.currency.create({ data: { ...data, is_base, created_by: actor.id, updated_by: actor.id } });
    await writeAudit(tx, { userId: actor.id, action: 'create', tableName: 'currency', recordId: row.id, changes: { ...data, is_base } });
    return row;
  });
}

export async function updateCurrency(actor, id, data) {
  return prisma.$transaction(async (tx) => {
    const before = await findCurrency(tx, id);
    if (before.is_base && data.is_active === false) {
      throw badRequest('BASE_CURRENCY', 'The base currency cannot be made inactive.');
    }
    const min = data.min_rate !== undefined ? data.min_rate : before.min_rate;
    const max = data.max_rate !== undefined ? data.max_rate : before.max_rate;
    if (min != null && max != null && Number(min) > Number(max)) {
      throw badRequest('BAD_RATE_RANGE', 'The minimum rate cannot be above the maximum.');
    }
    const changes = diff(before, data);
    if (!Object.keys(changes).length) return before;
    const row = await tx.currency.update({ where: { id }, data: { ...data, updated_at: new Date(), updated_by: actor.id } });
    await writeAudit(tx, { userId: actor.id, action: 'update', tableName: 'currency', recordId: id, changes });
    return row;
  });
}

// ---- delete ---------------------------------------------------------------------------------
// A currency can be deleted only if nothing has ever used it: not the base, and no office, exchange
// rate (past ones included), metal rate or document points at its code. Otherwise it can only be
// made inactive. The database's foreign keys are the full list of users, so "is it used?" is a
// delete tried inside a transaction that is always rolled back.

const DRY_RUN = Symbol('dry-run');
const isFkError = (err) => err?.code === 'P2003' || err?.code === 'P2014' || /foreign key|23503/i.test(`${err?.message} ${err?.cause?.code ?? ''}`);

async function usedAnywhere(id) {
  try {
    await prisma.$transaction(async (tx) => {
      await tx.currency.delete({ where: { id } });
      throw DRY_RUN;
    });
  } catch (err) {
    if (err === DRY_RUN) return false;
    if (isFkError(err)) return true;
    throw err;
  }
  return true;
}

/** Whether the screen offers Delete (unused) or only Deactivate. */
export async function canDelete(row) {
  return !row.is_base && !(await usedAnywhere(row.id));
}

export async function deleteCurrency(actor, id) {
  try {
    await prisma.$transaction(async (tx) => {
      const before = await findCurrency(tx, id);
      if (before.is_base) throw badRequest('BASE_CURRENCY', 'The base currency cannot be deleted.');
      await tx.currency.delete({ where: { id } });
      await writeAudit(tx, { userId: actor.id, action: 'delete', tableName: 'currency', recordId: id, changes: { code: before.code, name: before.name } });
    });
  } catch (err) {
    if (isFkError(err)) throw conflict('CURRENCY_USED', 'This currency has been used (office, exchange rate or document). Make it inactive instead.');
    throw err;
  }
}

/** The base currency is locked once any exchange rate or document uses it. */
async function baseLocked(db) {
  return (await db.exchange_rate.count()) > 0 || (await isUsed('base_currency', db));
}

export async function makeBase(actor, id) {
  return prisma.$transaction(async (tx) => {
    const target = await findCurrency(tx, id);
    if (target.is_base) return target;
    if (!target.is_active) throw badRequest('CURRENCY_INACTIVE', 'Make the currency active first.');
    if (await baseLocked(tx)) {
      throw badRequest('BASE_LOCKED', 'The base currency cannot change once exchange rates or documents exist.');
    }
    const old = await tx.currency.findFirst({ where: { is_base: true } });
    if (old) await tx.currency.update({ where: { id: old.id }, data: { is_base: false, updated_at: new Date(), updated_by: actor.id } });
    const row = await tx.currency.update({ where: { id }, data: { is_base: true, updated_at: new Date(), updated_by: actor.id } });
    await writeAudit(tx, {
      userId: actor.id,
      action: 'make_base',
      tableName: 'currency',
      recordId: id,
      changes: { base: { from: old?.code ?? null, to: target.code } },
    });
    return row;
  });
}

export async function baseCurrency(db = prisma) {
  return db.currency.findFirst({ where: { is_base: true } });
}

// ---- exchange rates -------------------------------------------------------------------------

// A rate outside the currency's min/max range is saved but waits for Finance. Until approved it is
// never used (see lookupRate). The range is in typed terms: for divide mode, 1 / rate_to_base.
registerApprovalHandler('exchange_rate', {
  approve: (tx, req, actor) => setRateApproval(tx, req, actor, 'approved'),
  reject: (tx, req, actor) => setRateApproval(tx, req, actor, 'rejected'),
  cancel: (tx, req, actor) => setRateApproval(tx, req, actor, 'rejected'),
  // taking a decision back: an approved rate stops being used until it is approved again; a rejected one waits again
  canReopen: async (db, req) => {
    const r = await db.exchange_rate.findUnique({ where: { id: req.record_id }, select: { approval_status: true } });
    return r?.approval_status === (req.status === 'approved' ? 'approved' : 'rejected');
  },
  reopenApproved: (tx, req, actor) => tx.exchange_rate.updateMany({ where: { id: req.record_id, approval_status: 'approved' }, data: { approval_status: 'pending', updated_at: new Date(), updated_by: actor.id } }),
  reopen: (tx, req, actor) => tx.exchange_rate.updateMany({ where: { id: req.record_id, approval_status: 'rejected' }, data: { approval_status: 'pending', updated_at: new Date(), updated_by: actor.id } }),
});
async function setRateApproval(tx, request, actor, approval_status) {
  await tx.exchange_rate.update({
    where: { id: request.record_id },
    data: { approval_status, updated_at: new Date(), updated_by: actor.id },
  });
}

/** The rate as people type it for this currency: "1 unit = X base", or for divide "1 base = X units". */
export const typedRateOf = (currency, rate_to_base) =>
  currency.rate_mode === 'divide' ? 1 / Number(rate_to_base) : Number(rate_to_base);

function toRateToBase(currency, data) {
  if (data.typed_rate === undefined) return data.rate_to_base;
  return (currency.rate_mode === 'divide' ? new Prisma.Decimal(1).div(data.typed_rate) : new Prisma.Decimal(data.typed_rate)).toDecimalPlaces(18).toFixed();
}

function outOfRange(currency, rate_to_base) {
  const typed = typedRateOf(currency, rate_to_base);
  const eps = 1e-7; // the stored rate has 8 places; do not flag the rounding
  if (currency.min_rate != null && typed < Number(currency.min_rate) * (1 - eps)) return true;
  if (currency.max_rate != null && typed > Number(currency.max_rate) * (1 + eps)) return true;
  return false;
}

const rateSelect = {
  id: true,
  currency_code: true,
  rate_to_base: true,
  effective_at: true,
  approval_status: true,
  created_at: true,
  updated_at: true,
  user_exchange_rate_created_byTouser: { select: { id: true, first_name: true, last_name: true } },
};
const presentRate = ({ user_exchange_rate_created_byTouser: created_by, ...r }) => ({ ...r, created_by });

export async function listRates({ currency_code, from, to, page, page_size }) {
  const where = {
    ...(currency_code && { currency_code }),
    ...((from || to) && { effective_at: { ...(from && { gte: from }), ...(to && { lte: to }) } }),
  };
  const [total, rows] = await prisma.$transaction([
    prisma.exchange_rate.count({ where }),
    prisma.exchange_rate.findMany({
      where,
      select: rateSelect,
      orderBy: [{ effective_at: 'desc' }, { currency_code: 'asc' }],
      skip: (page - 1) * page_size,
      take: page_size,
    }),
  ]);
  return { total, page, page_size, data: rows.map(presentRate) };
}

async function checkRateCurrency(db, code) {
  await assertCurrency(db, code);
  const base = await baseCurrency(db);
  if (!base) throw badRequest('NO_BASE_CURRENCY', 'Add the base currency first.');
  if (base.code === code) throw badRequest('BASE_RATE', 'The base currency always has rate 1; no rate is needed.');
}

export async function createRate(actor, input) {
  const id = await prisma.$transaction(async (tx) => {
    await checkRateCurrency(tx, input.currency_code);
    const currency = await tx.currency.findUnique({ where: { code: input.currency_code } });
    const data = { currency_code: input.currency_code, rate_to_base: toRateToBase(currency, input), effective_at: input.effective_at };
    const waits = outOfRange(currency, data.rate_to_base);
    const row = await tx.exchange_rate.create({
      data: { ...data, approval_status: waits ? 'pending' : 'approved', created_by: actor.id, updated_by: actor.id },
    });
    await writeAudit(tx, { userId: actor.id, action: 'create', tableName: 'exchange_rate', recordId: row.id, changes: data });
    if (waits) {
      await requestApproval(tx, actor, {
        module: 'shared',
        tableName: 'exchange_rate',
        recordId: row.id,
        action: 'create',
        proposedChanges: {
          currency_code: data.currency_code,
          rate: typedRateOf(currency, data.rate_to_base).toString(),
          rate_mode: currency.rate_mode,
          min_rate: currency.min_rate?.toString() ?? null,
          max_rate: currency.max_rate?.toString() ?? null,
        },
        area: AREAS.MONEY,
        always: ROLES.FINANCE_MANAGER,
      });
    }
    return row.id;
  });
  return getRate(id);
}

export async function getRate(id) {
  const row = await prisma.exchange_rate.findUnique({ where: { id }, select: rateSelect });
  if (!row) throw notFound('Exchange rate not found.');
  return { ...presentRate(row), used: await isUsed('exchange_rate', prisma, row) };
}

async function editableRate(tx, id) {
  const row = await tx.exchange_rate.findUnique({ where: { id } });
  if (!row) throw notFound('Exchange rate not found.');
  if (row.approval_status === 'pending') {
    throw badRequest('RATE_PENDING', 'This rate is waiting for approval. Wait for the decision, or cancel the request.');
  }
  if (await isUsed('exchange_rate', tx, row)) {
    throw badRequest('RATE_USED', 'A document already used this rate. Add a new rate instead.');
  }
  return row;
}

export async function updateRate(actor, id, input) {
  await prisma.$transaction(async (tx) => {
    const before = await editableRate(tx, id);
    const currency = await tx.currency.findUnique({ where: { code: before.currency_code } });
    const { typed_rate: _typed, ...rest } = input;
    const data = { ...rest, ...(input.typed_rate !== undefined || input.rate_to_base !== undefined ? { rate_to_base: toRateToBase(currency, input) } : {}) };
    if (data.rate_to_base !== undefined && outOfRange(currency, data.rate_to_base)) {
      throw badRequest('RATE_OUT_OF_RANGE', 'This rate is outside the currency range. Delete this rate and add a new one, so it can be approved.');
    }
    const changes = diff(before, data);
    if (!Object.keys(changes).length) return;
    await tx.exchange_rate.update({ where: { id }, data: { ...data, updated_at: new Date(), updated_by: actor.id } });
    await writeAudit(tx, { userId: actor.id, action: 'update', tableName: 'exchange_rate', recordId: id, changes });
  });
  return getRate(id);
}

export async function deleteRate(actor, id) {
  await prisma.$transaction(async (tx) => {
    const before = await editableRate(tx, id);
    await tx.exchange_rate.delete({ where: { id } });
    await writeAudit(tx, {
      userId: actor.id,
      action: 'delete',
      tableName: 'exchange_rate',
      recordId: id,
      changes: { currency_code: before.currency_code, rate_to_base: before.rate_to_base, effective_at: before.effective_at },
    });
  });
}

/**
 * The default rate for a document: the base currency is always 1; otherwise the newest rate
 * entered on the same business day, up to the document's time. No rate that day → rate null,
 * and the user types one on the document.
 */
export async function lookupRate({ currency_code, at = new Date() }, db = prisma) {
  const base = await baseCurrency(db);
  if (!base) throw badRequest('NO_BASE_CURRENCY', 'Add the base currency first.');
  const day = localDate(at);
  if (base.code === currency_code) {
    return { currency_code, base_currency: base.code, rate_to_base: '1', exchange_rate_id: null, day, timezone: env.APP_TIMEZONE };
  }
  await assertCurrency(db, currency_code, { activeOnly: false });
  const { start } = dayRange(at);
  const row = await db.exchange_rate.findFirst({
    where: { currency_code, approval_status: 'approved', effective_at: { gte: start, lte: at } },
    orderBy: { effective_at: 'desc' },
    select: { id: true, rate_to_base: true, effective_at: true },
  });
  return {
    currency_code,
    base_currency: base.code,
    rate_to_base: row ? row.rate_to_base.toString() : null,
    exchange_rate_id: row?.id ?? null,
    effective_at: row?.effective_at ?? null,
    day,
    timezone: env.APP_TIMEZONE,
  };
}
