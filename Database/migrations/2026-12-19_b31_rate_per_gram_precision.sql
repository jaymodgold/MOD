-- B31 (2026-12-19): a bullion rate per gram keeps 8 decimals instead of 4. A rate typed for a weight type
-- (an ounce, a tola, a bar) is divided by its grams; cut to 4 decimals it was a little off (2650.5 per ounce
-- is 85.21555378 per gram, not 85.2156). Widening is lossless; old rates keep their values.
BEGIN;

ALTER TABLE bullion_invoice ALTER COLUMN provisional_rate_per_g TYPE numeric(18,8);
ALTER TABLE bullion_invoice_item ALTER COLUMN rate_per_g TYPE numeric(18,8);
ALTER TABLE bullion_invoice_valuation ALTER COLUMN provisional_rate_per_g TYPE numeric(18,8);
ALTER TABLE bullion_fixing ALTER COLUMN rate_per_g TYPE numeric(18,8);
ALTER TABLE bullion_swap_charge ALTER COLUMN rate_per_g TYPE numeric(18,8);

COMMIT;
