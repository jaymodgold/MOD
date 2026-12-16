// Series colours from the Stitch palette, fixed order: first two are Buy (navy) and Sell (steel blue)
// as in the Stitch rate chart; the rest (jewellery karats) stay apart by hue.
export const SERIES = [
  { light: '#131b2e', dark: '#eaf1ff' }, // navy
  { light: '#515f74', dark: '#9fb0c8' }, // steel blue
  { light: '#98805d', dark: '#dec29a' }, // gold
  { light: '#7c839b', dark: '#bec6e0' }, // dusk
  { light: '#574425', dark: '#c9a772' }, // brown
  { light: '#ba1a1a', dark: '#ffb4ab' }, // red
  { light: '#3f6b8c', dark: '#7fb2d8' }, // sea blue
  { light: '#6f5b8f', dark: '#b8a6d9' }, // plum
];

export const GRAMS_PER_UNIT = { gram: 1, ounce: 31.1034768, tola: 11.6638, kg: 1000 };

const DAY = 86_400_000;
export const since = (days) => new Date(Date.now() - days * DAY).toISOString();
