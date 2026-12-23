ALTER TYPE "public"."notification_channel" ADD VALUE 'push';--> statement-breakpoint
CREATE TABLE "employee_push_subscriptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"employee_id" uuid NOT NULL,
	"endpoint" text NOT NULL,
	"p256dh" text NOT NULL,
	"auth" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "employee_push_subscriptions_endpoint_unique" UNIQUE("endpoint")
);
--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "assignment_version" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "contractor_phone" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "contractor_sms_consent" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "notifications" ADD COLUMN "contractor_id" uuid;--> statement-breakpoint
ALTER TABLE "notifications" ADD COLUMN "assignment_version" integer;--> statement-breakpoint
ALTER TABLE "employee_push_subscriptions" ADD CONSTRAINT "employee_push_subscriptions_employee_id_users_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "employee_push_subscription_owner" ON "employee_push_subscriptions" USING btree ("employee_id");--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_contractor_id_users_id_fk" FOREIGN KEY ("contractor_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;