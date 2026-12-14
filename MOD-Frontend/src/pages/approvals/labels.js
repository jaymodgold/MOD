import { grams, money } from '@/lib/format';

export const typeLabel = (t, table) => t(`approvalTypes.${table}`, { defaultValue: table.replace(/_/g, ' ') });
export const personName = (p) => (p ? `${p.first_name} ${p.last_name}` : '—');

/** "USD 148,500.00" or "1,250.000 g" (or both), from the request's described subject. */
export function amountText(subject) {
  if (!subject) return '—';
  const parts = [];
  if (subject.amount != null) parts.push(money(subject.amount, subject.currency));
  if (subject.weight_g != null) parts.push(`${grams(subject.weight_g)} g`);
  return parts.join(' · ') || '—';
}
