-- B29 (2026-12-19): exchange rates keep 18 decimals instead of 8. A currency typed "1 base = 165 units"
-- is stored as 1/165; with 8 decimals 100,000,000 units came out 0.39 off. Widening is lossless.
BEGIN;

ALTER TABLE exchange_rate ALTER COLUMN rate_to_base TYPE numeric(28,18);
ALTER TABLE bullion_party_exchange_rate ALTER COLUMN rate_to_base TYPE numeric(28,18);
ALTER TABLE bullion_payment_allocation ALTER COLUMN exchange_rate TYPE numeric(28,18);
COMMIT;
