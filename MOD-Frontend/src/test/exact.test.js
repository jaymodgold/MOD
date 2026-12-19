import { describe, expect, it } from 'vitest';
import { amountOf, mulRound, sumRound } from '@/lib/exact';

// Amounts shown before saving are worked out exactly, like the server's decimals (floats were a cent out now and then).
describe('exact amounts', () => {
  it('weight × rate to the cent', () => {
    expect(mulRound('3131', '63914.7950')).toBe(200117223.15); // a float product gives .14
    expect(mulRound('3943.75', '41866.4056')).toBe(165110637.09);
    expect(mulRound('1500', '88.15')).toBe(132225);
    expect(mulRound(0, '88.15')).toBe(0);
  });

  it('a priced bar: fine × (rate + premium) + charges, negatives rounded away from zero', () => {
    expect(amountOf('458.335', '50000', '-100', '25.5')).toBe(22870942);
    expect(amountOf('1', '0.005')).toBe(0.01);
    expect(amountOf('1', '-0.005')).toBe(-0.01);
  });

  it('sums of amounts stay exact', () => {
    expect(sumRound(0.1, 0.2)).toBe(0.3);
    expect(sumRound('10.005', 0)).toBe(10.01);
    expect(sumRound()).toBe(0);
  });
});

describe('amounts in a currency without decimals', () => {
  it('round to whole units, typed fees, discount and other charges first (as the server does)', async () => {
    const { totals, lineAmount, barRow } = await import('@/pages/invoices/lines');
    const bar = { id: 1, declared_gross_weight_g: '123.457', declared_net_weight_g: '123.457', declared_purity_pct: '90.417', lab: null };
    const row = barRow(bar, { id: 1 }, { rate: '49873.4567', premium: '-12.3456', charges: '33.33' });
    expect(Number.isInteger(lineAmount(row, '', 0))).toBe(true);
    const one = totals([row], [{ amount: '1500.75' }], '', { discount: '100.40', other: '-250.60', fixed: true, sale: false, places: 0 });
    expect(Number.isInteger(one.total)).toBe(true);
    // fee 1501, discount 100, other -251 (each rounded first), then the total
    expect(one.total).toBe(lineAmount(row, '', 0) - 1501 - 100 - 251);
    expect(amountOf('458.335', '50000', '-100.5', '25.5', 0)).toBe(22870713);
  });
});
