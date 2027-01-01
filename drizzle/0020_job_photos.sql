CREATE TABLE "job_photos" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "booking_id" uuid NOT NULL,
  "kind" text NOT NULL,
  "position" integer NOT NULL,
  "jpeg" bytea NOT NULL,
  CONSTRAINT "job_photos_kind" CHECK ("kind" in ('cleaning', 'dropoff')),
  CONSTRAINT "job_photos_position_range" CHECK ("position" between 1 and 10),
  CONSTRAINT "job_photos_size" CHECK (octet_length("jpeg") between 4 and 65000)
);
--> statement-breakpoint
ALTER TABLE "job_photos" ADD CONSTRAINT "job_photos_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "job_photos_position" ON "job_photos" USING btree ("booking_id","kind","position");
