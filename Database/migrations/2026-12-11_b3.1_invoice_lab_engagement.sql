-- B3.1 (2026-12-11): ledger "engagement" on an invoice. true = the agreed carat is provisional
-- and the invoice is settled on the lab result (relicat); false = the agreed carat is final.
BEGIN;
ALTER TABLE bullion_invoice ADD COLUMN lab_engagement boolean NOT NULL DEFAULT true;
COMMIT;
