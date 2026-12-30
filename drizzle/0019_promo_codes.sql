CREATE TABLE "promo_codes" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "code" text NOT NULL,
  "kind" text NOT NULL,
  "value" integer NOT NULL,
  "currency" char(3) NOT NULL,
  "max_uses" integer,
  "starts_on" date,
  "ends_on" date,
  "active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "promo_codes_code_unique" UNIQUE("code"),
  CONSTRAINT "promo_code_format" CHECK ("promo_codes"."code" ~ '^[A-Z0-9][A-Z0-9_-]{0,39}$'),
  CONSTRAINT "promo_value_valid" CHECK ("promo_codes"."value" > 0 and ("promo_codes"."kind" = 'fixed' or ("promo_codes"."kind" = 'percentage' and "promo_codes"."value" <= 10000))),
  CONSTRAINT "promo_limit_valid" CHECK ("promo_codes"."max_uses" is null or "promo_codes"."max_uses" > 0),
  CONSTRAINT "promo_dates_valid" CHECK ("promo_codes"."starts_on" is null or "promo_codes"."ends_on" is null or "promo_codes"."starts_on" <= "promo_codes"."ends_on")
);
--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "promo_code_id" uuid;
--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "promo_code" text;
--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "promo_kind" text;
--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "promo_value" integer;
--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "discount_amount" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_promo_code_id_promo_codes_id_fk" FOREIGN KEY ("promo_code_id") REFERENCES "public"."promo_codes"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "booking_promo" ON "bookings" USING btree ("promo_code_id");
--> statement-breakpoint
ALTER TABLE "bookings" DROP CONSTRAINT "booking_transport_tip_valid";
--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "booking_promo_valid" CHECK ("bookings"."discount_amount" >= 0 and (
    ("bookings"."promo_code_id" is null and "bookings"."promo_code" is null and "bookings"."promo_kind" is null and "bookings"."promo_value" is null and "bookings"."discount_amount" = 0)
    or ("bookings"."promo_code_id" is not null and "bookings"."promo_code" is not null and "bookings"."promo_kind" is not null and "bookings"."promo_value" is not null and "bookings"."promo_value" > 0 and ("bookings"."promo_kind" = 'fixed' or ("bookings"."promo_kind" = 'percentage' and "bookings"."promo_value" <= 10000)) and "bookings"."total" >= "bookings"."tip"::bigint + "bookings"."tax")
  ));
--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "booking_transport_tip_valid" CHECK (coalesce("bookings"."transport_fee", 0) >= 0 and "bookings"."tip" >= 0 and coalesce("bookings"."transport_fee", 0)::bigint + "bookings"."tip" <= "bookings"."total"::bigint + "bookings"."discount_amount");
