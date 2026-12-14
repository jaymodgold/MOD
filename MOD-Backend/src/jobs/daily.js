// The daily job (runs at midnight, business time zone): swap charges for the day just ended
// (catching up missed days) and the automatic revaluation of unfixed invoices.
import { randomBytes } from 'node:crypto';
import { prisma } from '../config/prisma.js';
import { hashPassword } from '../utils/password.js';
import { autoRevalue } from '../modules/bullion/invoices/invoices.service.js';
import { chargeInvoices, chargeNetPositions, yesterday } from '../modules/bullion/swap/swap.service.js';

/**
 * The user that scheduled work is recorded under. It cannot sign in (inactive, no password)
 * and has no roles, so it never decides anything.
 */
export async function systemUser() {
  const found = await prisma.user.findUnique({ where: { username: 'system' }, select: { id: true } });
  if (found) return { id: found.id, roles: [] };
  const created = await prisma.user.create({
    data: { first_name: 'System', last_name: 'Jobs', username: 'system', password_hash: await hashPassword(randomBytes(32).toString('hex')), is_active: false, must_change_password: false },
    select: { id: true },
  });
  return { id: created.id, roles: [] };
}

/** `day` = the last business day to charge ('YYYY-MM-DD'); default: yesterday. */
export async function runDaily({ day = yesterday(), now = new Date() } = {}) {
  const actor = await systemUser();
  const swap = await chargeInvoices(actor, day);
  const net = await chargeNetPositions(actor, day);
  swap.net_position = net;
  const valuation = await autoRevalue(actor, now);
  // Jewellery instalments past their due date and not fully paid become overdue.
  const overdue = await prisma.jewellery_installment.updateMany({ where: { status: { in: ['due', 'partly_paid'] }, due_date: { lt: now } }, data: { status: 'overdue', updated_at: now } });
  return { day, swap, valuation, installments_overdue: overdue.count };
}
