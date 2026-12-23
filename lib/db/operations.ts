import { sql } from "drizzle-orm";
import { check, customType, index, integer, pgEnum, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { appointmentWindows, bookings, users } from "./schema";

const bytea = customType<{ data: Buffer }>({ dataType: () => "bytea" });

// Private capability storage, queried only by authorized admin views and notification generation.
export const bookingLinkTokens = pgTable("booking_link_tokens", {
  bookingId: uuid("booking_id").primaryKey().references(() => bookings.id, { onDelete: "cascade" }),
  token: text().notNull().unique(),
});

export const pickupPhotos = pgTable("pickup_photos", {
  bookingId: uuid("booking_id").primaryKey().references(() => bookings.id, { onDelete: "cascade" }),
  jpeg: bytea("jpeg").notNull(),
});

export const contractorZips = pgTable("contractor_zips", {
  employeeId: uuid("employee_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  zip: text().notNull(),
}, (t) => [
  primaryKey({ columns: [t.employeeId, t.zip] }),
  index("contractor_zips_lookup").on(t.zip, t.employeeId),
  check("contractor_zip_format", sql`${t.zip} ~ '^[0-9]{5}$' and ${t.zip} <> '00000'`),
]);

export const shifts = pgTable("shifts", {
  id: uuid().defaultRandom().primaryKey(),
  employeeId: uuid("employee_id").notNull().references(() => users.id),
  startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
  endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
}, (t) => [index("shifts_employee").on(t.employeeId, t.startsAt),
  check("shift_chronological", sql`${t.endsAt} > ${t.startsAt}`)]);

export const changeStatus = pgEnum("change_status", ["pending", "approved", "declined"]);
export const changes = pgTable("booking_changes", {
  id: uuid().defaultRandom().primaryKey(),
  bookingId: uuid("booking_id").notNull().references(() => bookings.id),
  windowId: uuid("window_id").references(() => appointmentWindows.id),
  reason: text().notNull(),
  status: changeStatus().notNull().default("pending"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("one_pending_change").on(t.bookingId).where(sql`${t.status} = 'pending'`)]);

export const employeePushSubscriptions = pgTable("employee_push_subscriptions", {
  id: uuid().defaultRandom().primaryKey(),
  employeeId: uuid("employee_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  endpoint: text().notNull().unique(),
  p256dh: text().notNull(),
  auth: text().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("employee_push_subscription_owner").on(t.employeeId)]);

export const notificationChannel = pgEnum("notification_channel", ["email", "sms", "push"]);
export const notifications = pgTable("notifications", {
  id: uuid().defaultRandom().primaryKey(),
  bookingId: uuid("booking_id").notNull().references(() => bookings.id),
  event: text().notNull(),
  channel: notificationChannel().notNull(),
  recipient: text().notNull(),
  contractorId: uuid("contractor_id").references(() => users.id),
  assignmentVersion: integer("assignment_version"),
  subject: text().notNull(),
  body: text().notNull(),
  attempts: integer().notNull().default(0),
  availableAt: timestamp("available_at", { withTimezone: true }).notNull().defaultNow(),
  leaseUntil: timestamp("lease_until", { withTimezone: true }),
  deliveredAt: timestamp("delivered_at", { withTimezone: true }),
  failedAt: timestamp("failed_at", { withTimezone: true }),
}, (t) => [
  uniqueIndex("notification_event_channel").on(t.bookingId, t.event, t.channel),
  index("notification_available").on(t.availableAt).where(sql`${t.deliveredAt} is null and ${t.failedAt} is null`),
]);
