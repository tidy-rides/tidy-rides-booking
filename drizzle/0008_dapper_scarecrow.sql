ALTER TABLE "bookings" ADD COLUMN "completed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "completed_payout_basis_points" integer;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "dispatch_priority" integer;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "payout_basis_points" integer;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "employee_dispatch_priority_positive" CHECK ("users"."dispatch_priority" > 0);--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "employee_payout_rate_valid" CHECK ("users"."payout_basis_points" between 0 and 10000);