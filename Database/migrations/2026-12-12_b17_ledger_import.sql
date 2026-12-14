-- B17 (decided 2026-12-12): import from the Gold Settlement Ledger's backup file.
-- Imported records get new ERP numbers; the ledger's own number is kept in ledger_ref (shown and
-- searchable). A record whose ledger_ref is already present is skipped on a later import.
BEGIN;

ALTER TABLE bullion_reception ADD COLUMN ledger_ref text;
ALTER TABLE bullion_reception_item ADD COLUMN ledger_ref text;
ALTER TABLE bullion_lab_lot ADD COLUMN ledger_ref text;
ALTER TABLE bullion_invoice ADD COLUMN ledger_ref text;
ALTER TABLE bullion_payment ADD COLUMN ledger_ref text;
ALTER TABLE bullion_purity_report ADD COLUMN ledger_ref text;
ALTER TABLE bullion_delivery ADD COLUMN ledger_ref text;

CREATE UNIQUE INDEX uq_bullion_reception_ledger_ref ON bullion_reception (ledger_ref) WHERE ledger_ref IS NOT NULL;
CREATE UNIQUE INDEX uq_bullion_reception_item_ledger_ref ON bullion_reception_item (ledger_ref) WHERE ledger_ref IS NOT NULL;
CREATE UNIQUE INDEX uq_bullion_lab_lot_ledger_ref ON bullion_lab_lot (ledger_ref) WHERE ledger_ref IS NOT NULL;
CREATE UNIQUE INDEX uq_bullion_invoice_ledger_ref ON bullion_invoice (ledger_ref) WHERE ledger_ref IS NOT NULL;
CREATE UNIQUE INDEX uq_bullion_payment_ledger_ref ON bullion_payment (ledger_ref) WHERE ledger_ref IS NOT NULL;
CREATE UNIQUE INDEX uq_bullion_purity_report_ledger_ref ON bullion_purity_report (ledger_ref) WHERE ledger_ref IS NOT NULL;
CREATE UNIQUE INDEX uq_bullion_delivery_ledger_ref ON bullion_delivery (ledger_ref) WHERE ledger_ref IS NOT NULL;

COMMIT;
