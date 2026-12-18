ALTER TABLE "bookings" ADD COLUMN "transport_fee" integer;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "tip" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "catalog" ADD COLUMN "quantity_prices" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "catalog" ADD COLUMN "requires_make_model" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "catalog" ADD COLUMN "tip_presets" jsonb DEFAULT '[1000,1500,2000]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "booking_transport_tip_valid" CHECK (coalesce("bookings"."transport_fee", 0) >= 0 and "bookings"."tip" >= 0 and coalesce("bookings"."transport_fee", 0) + "bookings"."tip" <= "bookings"."total");--> statement-breakpoint
-- Keep historical catalog IDs and booking snapshots; only replace public offerings.
UPDATE catalog SET active = false WHERE kind IN ('item', 'extra');
--> statement-breakpoint
UPDATE catalog SET price = 4000 WHERE kind = 'service' AND lower(trim(name)) IN ('pickup & delivery', 'pickup and delivery');
--> statement-breakpoint
INSERT INTO catalog (kind, name, price)
SELECT 'service', 'Pickup & Delivery', 4000
WHERE NOT EXISTS (SELECT 1 FROM catalog WHERE kind = 'service' AND active AND lower(trim(name)) IN ('pickup & delivery', 'pickup and delivery'));
--> statement-breakpoint
WITH items AS (
  INSERT INTO catalog (kind, name, price, max_quantity, sort_order, requires_make_model, quantity_prices)
  VALUES
    ('item', 'Doona', 10000, 4, 10, true, '[]'),
    ('item', 'Car Seat', 9000, 4, 20, true, '[{"quantity":2,"total":15500},{"quantity":3,"total":21000},{"quantity":4,"total":27000}]'),
    ('item', 'High Back Booster (does not have 5 point harness)', 6000, 4, 30, true, '[]'),
    ('item', 'Single Stroller', 11000, 4, 40, true, '[]'),
    ('item', 'Double Stroller', 14000, 4, 50, true, '[]'),
    ('item', 'Stroller Bassinet', 5000, 4, 60, true, '[]')
  RETURNING id
), extra AS (
  INSERT INTO catalog (kind, name, price, sort_order)
  VALUES ('extra', 'Biohazard - urine, vomit, blowout', 2000, 70)
  RETURNING id
)
INSERT INTO catalog_item_extras (item_id, extra_id)
SELECT items.id, extra.id FROM items CROSS JOIN extra;
