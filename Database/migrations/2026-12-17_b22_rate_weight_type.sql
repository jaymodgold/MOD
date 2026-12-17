-- B22 (2026-12-17): a bullion metal rate can be quoted for a weight type (Setup > Weight types), for
-- example "8,500,000 for the 100 g bar". The weight in grams is copied onto the rate, so a later
-- change to the weight type never changes an old rate. The rate per gram is rate / grams. Old rates
-- (no weight type) keep using rate_unit.
BEGIN;

ALTER TABLE bullion_metal_rate ADD COLUMN weight_type_id integer;
ALTER TABLE bullion_metal_rate ADD COLUMN rate_weight_g numeric(14,4);

ALTER TABLE bullion_metal_rate ADD CONSTRAINT fk_bullion_metal_rate_weight_type_id FOREIGN KEY (weight_type_id) REFERENCES weight_type (id);
ALTER TABLE bullion_metal_rate ADD CONSTRAINT ck_bullion_metal_rate_weight CHECK (rate_weight_g IS NULL OR rate_weight_g > 0);
ALTER TABLE bullion_metal_rate ADD CONSTRAINT ck_bullion_metal_rate_weight_pair CHECK ((weight_type_id IS NULL) = (rate_weight_g IS NULL));

COMMIT;
