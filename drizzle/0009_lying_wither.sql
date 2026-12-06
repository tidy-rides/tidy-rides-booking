CREATE TABLE "pickup_photos" (
	"booking_id" uuid PRIMARY KEY NOT NULL,
	"jpeg" "bytea" NOT NULL
);
--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "job_step" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "pickup_photos" ADD CONSTRAINT "pickup_photos_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "booking_job_step_valid" CHECK ("bookings"."job_step" between 0 and 7);