// Categorical series colours (dataviz reference palette, fixed order; dark steps chosen, not flipped).
export const SERIES = [
  { light: '#257de0', dark: '#338ced' }, // blue
  { light: '#f47230', dark: '#e76624' }, // orange
  { light: '#00b894', dark: '#00a888' }, // aqua
  { light: '#f2a600', dark: '#d28e05' }, // yellow
  { light: '#ee7fac', dark: '#e24d8b' }, // magenta
  { light: '#008a17', dark: '#0aac23' }, // green
  { light: '#6a4ce2', dark: '#9887ef' }, // violet
  { light: '#ec4647', dark: '#eb6263' }, // red
];

export const GRAMS_PER_UNIT = { gram: 1, ounce: 31.1034768, tola: 11.6638, kg: 1000 };

const DAY = 86_400_000;
export const since = (days) => new Date(Date.now() - days * DAY).toISOString();
