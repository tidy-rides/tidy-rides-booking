CREATE TABLE "contractor_zips" (
	"employee_id" uuid NOT NULL,
	"zip" text NOT NULL,
	CONSTRAINT "contractor_zips_employee_id_zip_pk" PRIMARY KEY("employee_id","zip"),
	CONSTRAINT "contractor_zip_format" CHECK ("contractor_zips"."zip" ~ '^[0-9]{5}$' and "contractor_zips"."zip" <> '00000')
);
--> statement-breakpoint
ALTER TABLE "contractor_zips" ADD CONSTRAINT "contractor_zips_employee_id_users_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "contractor_zips_lookup" ON "contractor_zips" USING btree ("zip","employee_id");