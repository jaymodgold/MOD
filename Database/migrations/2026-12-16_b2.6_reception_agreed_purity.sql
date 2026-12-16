-- B2.6 (2026-12-16): optional agreed purity (%) on a reception. Stored and shown only; a different
-- thing from the agreed carat, no calculation uses it yet.
BEGIN;
ALTER TABLE bullion_reception ADD COLUMN agreed_purity_pct numeric(6,3);
ALTER TABLE bullion_reception ADD CONSTRAINT ck_bullion_reception_agreed_purity CHECK (agreed_purity_pct IS NULL OR (agreed_purity_pct > 0 AND agreed_purity_pct <= 100));
COMMIT;
