-- B30 (2026-12-19): one weight type can be marked as the ounce. Metal rates typed in ounces and the ounces
-- of purity reports take its grams (Setup > Weight types) instead of a number fixed in the program.
-- Only one active type is the ounce (the program keeps it so). None marked: 31.1034768 g, the troy ounce.
BEGIN;

ALTER TABLE weight_type ADD COLUMN is_ounce boolean NOT NULL DEFAULT false;

COMMIT;
