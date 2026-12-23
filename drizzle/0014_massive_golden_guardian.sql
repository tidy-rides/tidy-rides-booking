CREATE TABLE "booking_link_tokens" (
	"booking_id" uuid PRIMARY KEY NOT NULL,
	"token" text NOT NULL,
	CONSTRAINT "booking_link_tokens_token_unique" UNIQUE("token")
);
--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "admin_created" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "terms_accepted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "admin_payment_started_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "booking_link_tokens" ADD CONSTRAINT "booking_link_tokens_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
INSERT INTO booking_link_tokens (booking_id, token)
SELECT DISTINCT ON (b.id) b.id, substring(n.body from '/manage-booking#([A-Za-z0-9_-]{43})')
FROM bookings b
JOIN notifications n ON n.booking_id = b.id AND n.event = 'confirmed'
WHERE encode(sha256(convert_to(substring(n.body from '/manage-booking#([A-Za-z0-9_-]{43})'), 'UTF8')), 'hex') = b.management_digest
ORDER BY b.id
ON CONFLICT DO NOTHING;
