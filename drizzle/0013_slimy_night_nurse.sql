ALTER TABLE "bookings" ADD COLUMN "management_digest" text;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "schedule_version" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "contractor_display_name" text;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_management_digest_unique" UNIQUE("management_digest");