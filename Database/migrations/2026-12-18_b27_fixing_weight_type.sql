-- B27 (2026-12-18): a bullion price fixing can be quoted for a weight type (Setup > Weight types),
-- for example "8,500,000 for the 100 g bar". The typed rate and the grams are copied onto the fixing,
-- so a later change to the weight type never changes it. rate_per_g stays the rate used everywhere
-- (typed rate / grams, 4 decimals). Old fixings have no weight type.
BEGIN;

ALTER TABLE bullion_fixing ADD COLUMN weight_type_id integer;
ALTER TABLE bullion_fixing ADD COLUMN rate_weight_g numeric(14,4);
ALTER TABLE bullion_fixing ADD COLUMN rate_typed numeric(18,4);

ALTER TABLE bullion_fixing ADD CONSTRAINT fk_bullion_fixing_weight_type_id FOREIGN KEY (weight_type_id) REFERENCES weight_type (id);
ALTER TABLE bullion_fixing ADD CONSTRAINT ck_bullion_fixing_weight CHECK (rate_weight_g IS NULL OR rate_weight_g > 0);
ALTER TABLE bullion_fixing ADD CONSTRAINT ck_bullion_fixing_weight_trio CHECK ((weight_type_id IS NULL) = (rate_weight_g IS NULL) AND (weight_type_id IS NULL) = (rate_typed IS NULL));

COMMIT;
