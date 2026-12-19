import { afterEach, describe, expect, it } from 'vitest';
import { money, setCurrencyDecimals, ppt, pptText, pctFromPpt, rateText } from '@/lib/format';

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

describe('purity in per mille', () => {
  it('shows the stored percentage times 10 with 2 decimals', () => {
    expect(pptText('91.675')).toBe('916.75');
    expect(pptText('99.9')).toBe('999.00');
    expect(pptText(null)).toBe('—');
    expect(ppt('')).toBeNull();
    expect(ppt('99.95')).toBe(999.5);
  });

  it('turns a typed per mille back into the stored percentage', () => {
    expect(pctFromPpt('916.75')).toBe('91.675');
    expect(pctFromPpt('999')).toBe('99.9');
    expect(pctFromPpt('1000')).toBe('100');
    expect(pctFromPpt('0.01')).toBe('0.001');
  });
});

describe('rates are not rounded to the currency decimals', () => {
  it('keeps up to 4 decimals for a rate and the currency decimals for an amount', () => {
    setCurrencyDecimals([{ code: 'XOF', decimals: 0 }, { code: 'USD', decimals: 2 }]);
    expect(money('51432.75', 'XOF')).toBe('XOF 51,433'); // an amount follows the currency
    expect(rateText('51432.75', 'XOF')).toBe('XOF 51,432.75'); // a rate per gram does not
    expect(rateText('51000', 'XOF')).toBe('XOF 51,000');
    expect(rateText('88.1523', 'USD')).toBe('USD 88.1523');
    expect(rateText('88', 'USD')).toBe('USD 88.00');
    expect(rateText('85.2')).toBe('85.20');
  });
});
