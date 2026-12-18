import { afterEach, describe, expect, it } from 'vitest';
import { money, setCurrencyDecimals } from '@/lib/format';

afterEach(() => setCurrencyDecimals([]));

describe('money follows the currency Decimals setting', () => {
  it('shows 2 decimals for an unknown currency or none', () => {
    expect(money('1234.5', 'XOF')).toBe('XOF 1,234.50');
    expect(money('1234.5')).toBe('1,234.50');
  });

  it('uses the decimals of each listed currency', () => {
    setCurrencyDecimals([{ code: 'XOF', decimals: 0 }, { code: 'BHD', decimals: 3 }, { code: 'USD', decimals: 2 }]);
    expect(money('1234.5', 'XOF')).toBe('XOF 1,235');
    expect(money('1234.5', 'BHD')).toBe('BHD 1,234.500');
    expect(money('1234.5', 'USD')).toBe('USD 1,234.50');
    expect(money('1234.5', 'GBP')).toBe('GBP 1,234.50');
  });

  it('forgets a currency that leaves the list', () => {
    setCurrencyDecimals([{ code: 'XOF', decimals: 0 }]);
    setCurrencyDecimals([]);
    expect(money('10', 'XOF')).toBe('XOF 10.00');
  });
});
