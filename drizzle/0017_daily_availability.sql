CREATE TABLE "daily_availability" (
	"employee_id" uuid NOT NULL,
	"day" date NOT NULL,
	"hour_mask" integer NOT NULL,
	"max_bookings" integer NOT NULL,
	CONSTRAINT "daily_availability_employee_id_day_pk" PRIMARY KEY("employee_id","day"),
	CONSTRAINT "daily_availability_hours" CHECK ("daily_availability"."hour_mask" between 0 and 16383),
	CONSTRAINT "daily_availability_capacity" CHECK ("daily_availability"."max_bookings" in (1, 2))
);
--> statement-breakpoint
ALTER TABLE "daily_availability" ADD CONSTRAINT "daily_availability_employee_id_users_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;