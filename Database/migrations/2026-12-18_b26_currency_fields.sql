-- B26 (2026-12-18): currency master fields from the old system's Currency Master screen.
-- currency: symbol, decimals (how many decimals amounts show), rate_mode (multiply = 1 unit is X base;
-- divide = 1 base is X units, typed that way) and optional min_rate / max_rate in the typed terms.
-- exchange_rate: approval_status; a rate outside the range waits for Finance until approved.
BEGIN;

ALTER TABLE currency ADD COLUMN symbol text;
ALTER TABLE currency ADD COLUMN decimals smallint NOT NULL DEFAULT 2;
ALTER TABLE currency ADD COLUMN rate_mode text NOT NULL DEFAULT 'multiply';
ALTER TABLE currency ADD COLUMN min_rate numeric(20,8);
ALTER TABLE currency ADD COLUMN max_rate numeric(20,8);
ALTER TABLE currency ADD CONSTRAINT ck_currency_decimals CHECK (decimals BETWEEN 0 AND 6);
ALTER TABLE currency ADD CONSTRAINT ck_currency_rate_mode CHECK (rate_mode IN ('multiply', 'divide'));
ALTER TABLE currency ADD CONSTRAINT ck_currency_rate_range CHECK (
  (min_rate IS NULL OR min_rate > 0) AND (max_rate IS NULL OR max_rate > 0)
  AND (min_rate IS NULL OR max_rate IS NULL OR min_rate <= max_rate));

ALTER TABLE exchange_rate ADD COLUMN approval_status text NOT NULL DEFAULT 'approved';
ALTER TABLE exchange_rate ADD CONSTRAINT ck_exchange_rate_approval_status CHECK (approval_status IN ('pending', 'approved', 'rejected'));

COMMIT;
