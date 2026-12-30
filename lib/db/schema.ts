import { sql } from "drizzle-orm";
import { boolean, char, check, date, index, integer, jsonb, pgEnum, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";

export const catalogKind = pgEnum("catalog_kind", ["service", "frequency", "item", "extra"]);
export const role = pgEnum("role", ["admin", "employee", "customer"]);
export const bookingStatus = pgEnum("booking_status", ["awaiting_payment", "confirmed", "in_progress", "completed", "cancelled"]);

export const paymentMethod = pgEnum("payment_method", ["cash", "card"]);
export const paymentStatus = pgEnum("payment_status", ["due", "pending", "paid", "expired", "partially_refunded", "refunded"]);

export const users = pgTable("users", {
  id: uuid().defaultRandom().primaryKey(),
  email: text().notNull().unique(),
  role: role().notNull().default("customer"),
  dispatchPriority: integer("dispatch_priority"),
  payoutBasisPoints: integer("payout_basis_points"),
  passwordHash: text("password_hash"),
  contractorDisplayName: text("contractor_display_name"),
  contractorPhone: text("contractor_phone"),
  contractorSmsConsent: boolean("contractor_sms_consent").notNull().default(false),
  active: boolean().notNull().default(true),
  emailVerifiedAt: timestamp("email_verified_at", { withTimezone: true }),
}, (t) => [
  check("employee_dispatch_priority_positive", sql`${t.dispatchPriority} > 0`),
  check("employee_payout_rate_valid", sql`${t.payoutBasisPoints} between 0 and 10000`),
]);

export type QuantityPrice = { quantity: number; total: number };

export const catalog = pgTable("catalog", {
  id: uuid().defaultRandom().primaryKey(),
  kind: catalogKind().notNull(),
  name: text().notNull(),
  price: integer().notNull(),
  maxQuantity: integer("max_quantity").notNull().default(1),
  active: boolean().notNull().default(true),
  repeatMonths: integer("repeat_months").notNull().default(0),
  sortOrder: integer("sort_order").notNull().default(0),
  quantityPrices: jsonb("quantity_prices").$type<QuantityPrice[]>().notNull().default([]),
  requiresMakeModel: boolean("requires_make_model").notNull().default(false),
  tipPresets: jsonb("tip_presets").$type<number[]>().notNull().default([1000, 1500, 2000]),
}, (table) => [
  check("catalog_price_nonnegative", sql`${table.price} >= 0`),
  check("catalog_repeat_months", sql`${table.repeatMonths} between 0 and 120 and (${table.kind} = 'frequency' or ${table.repeatMonths} = 0)`),
  check("catalog_quantity_positive", sql`${table.maxQuantity} > 0`),
]);

export const catalogItemExtras = pgTable("catalog_item_extras", {
  itemId: uuid("item_id").notNull().references(() => catalog.id, { onDelete: "cascade" }),
  extraId: uuid("extra_id").notNull().references(() => catalog.id, { onDelete: "cascade" }),
}, (table) => [
  primaryKey({ columns: [table.itemId, table.extraId] }),
  index("catalog_item_extras_by_extra").on(table.extraId),
]);

export const serviceAreas = pgTable("service_areas", {
  zip: char({ length: 5 }).primaryKey(),
  active: boolean().notNull().default(true),
}, (table) => [check("service_area_zip_format", sql`${table.zip} ~ '^[0-9]{5}$'`)]);

export const appointmentWindows = pgTable("appointment_windows", {
  id: uuid().defaultRandom().primaryKey(),
  zip: char({ length: 5 }).notNull().references(() => serviceAreas.zip),
  serviceId: uuid("service_id").notNull().references(() => catalog.id),
  startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
  endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
  capacity: integer().notNull(),
  active: boolean().notNull().default(true),
}, (table) => [
  index("window_availability").on(table.zip, table.serviceId, table.startsAt),
  check("window_capacity_positive", sql`${table.capacity} > 0`),
  check("window_chronological", sql`${table.endsAt} > ${table.startsAt}`),
]);

export type BookingLine = {
  id: string;
  name: string;
  quantity: number;
  unitPrice: number;
  lineTotal?: number;
  makeModels?: string[];
  attachedTo?: { itemId: string; itemName: string; unit: number };
};

export const promoCodes = pgTable("promo_codes", {
  id: uuid().defaultRandom().primaryKey(),
  code: text().notNull().unique(),
  kind: text().$type<"fixed" | "percentage">().notNull(),
  value: integer().notNull(),
  currency: char({ length: 3 }).notNull(),
  maxUses: integer("max_uses"),
  startsOn: date("starts_on"),
  endsOn: date("ends_on"),
  active: boolean().notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  check("promo_code_format", sql`${t.code} ~ '^[A-Z0-9][A-Z0-9_-]{0,39}$'`),
  check("promo_value_valid", sql`${t.value} > 0 and (${t.kind} = 'fixed' or (${t.kind} = 'percentage' and ${t.value} <= 10000))`),
  check("promo_limit_valid", sql`${t.maxUses} is null or ${t.maxUses} > 0`),
  check("promo_dates_valid", sql`${t.startsOn} is null or ${t.endsOn} is null or ${t.startsOn} <= ${t.endsOn}`),
]);

export const bookings = pgTable("bookings", {
  id: uuid().defaultRandom().primaryKey(),
  requestId: uuid("request_id").notNull().unique(),
  requestHash: text("request_hash").notNull(),
  windowId: uuid("window_id").notNull().references(() => appointmentWindows.id),
  serviceZip: char("service_zip", { length: 5 }),
  customerId: uuid("customer_id").references(() => users.id),
  employeeId: uuid("employee_id").references(() => users.id),
  adminCreated: boolean("admin_created").notNull().default(false),
  termsAcceptedAt: timestamp("terms_accepted_at", { withTimezone: true }),
  adminPaymentStartedAt: timestamp("admin_payment_started_at", { withTimezone: true }),
  managementDigest: text("management_digest").unique(),
  scheduleVersion: integer("schedule_version").notNull().default(0),
  assignmentVersion: integer("assignment_version").notNull().default(0),
  name: text().notNull(),
  email: text().notNull(),
  phone: text().notNull(),
  address: text().notNull(),
  additionalContact: jsonb("additional_contact").$type<{ secondaryEmail?: string; secondaryPhone?: string; apartment?: string }>(),
  notes: text().notNull(),
  lines: jsonb().$type<BookingLine[]>().notNull(),
  currency: char({ length: 3 }).notNull(),
  total: integer().notNull(),
  tax: integer().notNull().default(0),
  promoCodeId: uuid("promo_code_id").references(() => promoCodes.id),
  promoCode: text("promo_code"),
  promoKind: text("promo_kind").$type<"fixed" | "percentage">(),
  promoValue: integer("promo_value"),
  discountAmount: integer("discount_amount").notNull().default(0),
  transportFee: integer("transport_fee"),
  tip: integer().notNull().default(0),
  repeatMonths: integer("repeat_months").notNull().default(0),
  nextCleaningAt: timestamp("next_cleaning_at", { withTimezone: true }),
  paymentMethod: paymentMethod("payment_method").notNull().default("cash"),
  paymentStatus: paymentStatus("payment_status").notNull().default("due"),
  jobStep: integer("job_step").notNull().default(0),
  completedAt: timestamp("completed_at", { withTimezone: true }),
  completedPayoutBasisPoints: integer("completed_payout_basis_points"),
  paidAt: timestamp("paid_at", { withTimezone: true }),
  refundedAmount: integer("refunded_amount").notNull().default(0),
  checkoutExpiresAt: timestamp("checkout_expires_at", { withTimezone: true }),
  stripeSessionId: text("stripe_session_id").unique(),
  stripePaymentIntent: text("stripe_payment_intent").unique(),
  termsUrl: text("terms_url").notNull(),
  termsVersion: text("terms_version"),
  smsConsent: boolean("sms_consent").notNull(),
  status: bookingStatus().notNull().default("confirmed"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  check("booking_job_step_valid", sql`${table.jobStep} between 0 and 7`),
  index("booking_window_status").on(table.windowId, table.status),
  index("booking_customer").on(table.customerId),
  index("booking_employee").on(table.employeeId),
  check("booking_transport_tip_valid", sql`coalesce(${table.transportFee}, 0) >= 0 and ${table.tip} >= 0 and coalesce(${table.transportFee}, 0)::bigint + ${table.tip} <= ${table.total}::bigint + ${table.discountAmount}`),
  index("booking_promo").on(table.promoCodeId),
  check("booking_promo_valid", sql`${table.discountAmount} >= 0 and (
    (${table.promoCodeId} is null and ${table.promoCode} is null and ${table.promoKind} is null and ${table.promoValue} is null and ${table.discountAmount} = 0)
    or (${table.promoCodeId} is not null and ${table.promoCode} is not null and ${table.promoKind} is not null and ${table.promoValue} is not null and ${table.promoValue} > 0 and (${table.promoKind} = 'fixed' or (${table.promoKind} = 'percentage' and ${table.promoValue} <= 10000)) and ${table.total} >= ${table.tip}::bigint + ${table.tax})
  )`),
  check("booking_total_nonnegative", sql`${table.total} >= 0`),
]);

