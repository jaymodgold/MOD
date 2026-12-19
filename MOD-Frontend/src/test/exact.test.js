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
