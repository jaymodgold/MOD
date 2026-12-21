-- B32 (2026-12-19): a bullion invoice can keep the weight type its rate was typed for (Setup > Weight types),
-- like a price fixing (B27): the base rate of a fixed invoice, or the provisional rate of an unfixed one, for
-- example "8,500,000 for the 100 g bar". The typed rate and the grams are copied onto the invoice, so a later
-- change to the weight type never changes it. The rates per gram on the lines stay what every total uses.
-- Old invoices have no weight type.
BEGIN;

ALTER TABLE bullion_invoice ADD COLUMN weight_type_id integer;
ALTER TABLE bullion_invoice ADD COLUMN rate_weight_g numeric(14,4);
ALTER TABLE bullion_invoice ADD COLUMN rate_typed numeric(18,4);

ALTER TABLE bullion_invoice ADD CONSTRAINT fk_bullion_invoice_weight_type_id FOREIGN KEY (weight_type_id) REFERENCES weight_type (id);
ALTER TABLE bullion_invoice ADD CONSTRAINT ck_bullion_invoice_rate_weight CHECK (rate_weight_g IS NULL OR rate_weight_g > 0);
ALTER TABLE bullion_invoice ADD CONSTRAINT ck_bullion_invoice_rate_weight_trio CHECK ((weight_type_id IS NULL) = (rate_weight_g IS NULL) AND (weight_type_id IS NULL) = (rate_typed IS NULL));

COMMIT;
