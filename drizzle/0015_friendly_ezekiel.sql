CREATE TABLE "availability_exceptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"employee_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date NOT NULL,
	"start_minute" integer,
	"end_minute" integer,
	CONSTRAINT "availability_exception_dates" CHECK ("availability_exceptions"."ends_on" >= "availability_exceptions"."starts_on"),
	CONSTRAINT "availability_exception_kind" CHECK (("availability_exceptions"."kind" = 'unavailable' and "availability_exceptions"."start_minute" is null and "availability_exceptions"."end_minute" is null)
    or ("availability_exceptions"."kind" = 'modified' and "availability_exceptions"."starts_on" = "availability_exceptions"."ends_on" and "availability_exceptions"."start_minute" is not null and "availability_exceptions"."end_minute" is not null
      and "availability_exceptions"."start_minute" between 0 and 1439 and "availability_exceptions"."end_minute" > "availability_exceptions"."start_minute" and "availability_exceptions"."end_minute" <= "availability_exceptions"."start_minute" + 1440))
);
--> statement-breakpoint
CREATE TABLE "weekly_availability" (
	"employee_id" uuid NOT NULL,
	"weekday" integer NOT NULL,
	"start_minute" integer NOT NULL,
	"end_minute" integer NOT NULL,
	CONSTRAINT "weekly_availability_employee_id_weekday_pk" PRIMARY KEY("employee_id","weekday"),
	CONSTRAINT "weekly_availability_weekday" CHECK ("weekly_availability"."weekday" between 1 and 7),
	CONSTRAINT "weekly_availability_minutes" CHECK ("weekly_availability"."start_minute" between 0 and 1439 and "weekly_availability"."end_minute" > "weekly_availability"."start_minute" and "weekly_availability"."end_minute" <= "weekly_availability"."start_minute" + 1440)
);
--> statement-breakpoint
ALTER TABLE "availability_exceptions" ADD CONSTRAINT "availability_exceptions_employee_id_users_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "weekly_availability" ADD CONSTRAINT "weekly_availability_employee_id_users_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "availability_exceptions_employee_dates" ON "availability_exceptions" USING btree ("employee_id","starts_on","ends_on");