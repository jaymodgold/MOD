import { grams } from '@/lib/format';

// Lab report values in display order, with their units.
export const REPORT_ROWS = [
  ['gross_weight_g', 'g'],
  ['net_weight_g', 'g'],
  ['water_weight_g', 'g'],
  ['density', 'g/cm³'],
  ['purity_pct', '%'],
  ['karat', 'K'],
  ['fine_weight_g', 'g'],
  ['silver_pct', '%'],
  ['copper_pct', '%'],
  ['other_metals_pct', '%'],
];
export const fmtValue = (v, unit) => (v == null ? '—' : unit === 'g' ? `${grams(v)} g` : `${Number(v).toLocaleString(undefined, { maximumFractionDigits: 4 })} ${unit}`);
