-- B2.7 (2026-12-16): the agreed purity on a reception is in parts per thousand (e.g. 995), not percent.
-- Renames agreed_purity_pct to agreed_purity_ppt and turns any value already saved from % into per mille.
BEGIN;
ALTER TABLE bullion_reception DROP CONSTRAINT ck_bullion_reception_agreed_purity;
ALTER TABLE bullion_reception RENAME COLUMN agreed_purity_pct TO agreed_purity_ppt;
ALTER TABLE bullion_reception ALTER COLUMN agreed_purity_ppt TYPE numeric(7,3);
UPDATE bullion_reception SET agreed_purity_ppt = agreed_purity_ppt * 10 WHERE agreed_purity_ppt IS NOT NULL;
ALTER TABLE bullion_reception ADD CONSTRAINT ck_bullion_reception_agreed_purity CHECK (agreed_purity_ppt IS NULL OR (agreed_purity_ppt > 0 AND agreed_purity_ppt <= 1000));
COMMIT;
