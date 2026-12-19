-- B28 (2026-12-19): a stock transfer names its shipping party (Setup > Delivery parties, kind carrier or both).
-- Stored on each transfer movement; old transfers have none. The API requires it for new transfers.
BEGIN;

ALTER TABLE bullion_inventory_movement ADD COLUMN carrier_id integer;
ALTER TABLE bullion_inventory_movement ADD CONSTRAINT fk_bullion_inventory_movement_carrier_id FOREIGN KEY (carrier_id) REFERENCES delivery_party (id);
CREATE INDEX ix_bullion_inventory_movement_carrier_id ON bullion_inventory_movement (carrier_id);

COMMIT;
