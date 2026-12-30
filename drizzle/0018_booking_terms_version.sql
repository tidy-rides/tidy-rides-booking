ALTER TABLE "bookings" ADD COLUMN "terms_version" text;
--> statement-breakpoint
-- Recover versions only from historical built-in immutable terms routes.
UPDATE "bookings"
SET "terms_version" = substring("terms_url" from '/booking-terms/(v1|v2)/?$')
WHERE "terms_version" IS NULL AND "terms_url" ~ '/booking-terms/(v1|v2)/?$';
