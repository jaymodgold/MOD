-- B2.4b (2026-12-11): optional agreed carat on a reception (ledger rule); new bars start with it.
BEGIN;
ALTER TABLE bullion_reception ADD COLUMN agreed_karat numeric(6,3);
ALTER TABLE bullion_reception ADD CONSTRAINT ck_bullion_reception_agreed_karat CHECK (agreed_karat IS NULL OR (agreed_karat > 0 AND agreed_karat <= 24));
COMMIT;
