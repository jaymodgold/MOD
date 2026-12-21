-- B34 (2026-12-21): a jewellery sales return gives back the agent's commission on the returned goods. The amount
-- is worked out when the return is approved and kept on it; the agent's ledger gets the opposite entry.
-- Old returns have 0 (their commission was not reversed).
BEGIN;

ALTER TABLE jewellery_sale_return ADD COLUMN commission_reversed_amount numeric(18,2) NOT NULL DEFAULT 0;

COMMIT;
