import { sql } from "drizzle-orm";
import { check, customType, date, index, integer, pgEnum, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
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

// ISO weekday (Monday=1), local wall-clock minutes. End minutes may extend into the following day.
export const weeklyAvailability = pgTable("weekly_availability", {
  employeeId: uuid("employee_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  weekday: integer().notNull(),
  startMinute: integer("start_minute").notNull(),
  endMinute: integer("end_minute").notNull(),
}, (t) => [
  primaryKey({ columns: [t.employeeId, t.weekday] }),
  check("weekly_availability_weekday", sql`${t.weekday} between 1 and 7`),
  check("weekly_availability_minutes", sql`${t.startMinute} between 0 and 1439 and ${t.endMinute} > ${t.startMinute} and ${t.endMinute} <= ${t.startMinute} + 1440`),
]);

export const availabilityExceptions = pgTable("availability_exceptions", {
  id: uuid().defaultRandom().primaryKey(),
  employeeId: uuid("employee_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  kind: text().$type<"unavailable" | "modified">().notNull(),
  startsOn: date("starts_on").notNull(),
  endsOn: date("ends_on").notNull(),
  startMinute: integer("start_minute"),
  endMinute: integer("end_minute"),
}, (t) => [
  index("availability_exceptions_employee_dates").on(t.employeeId, t.startsOn, t.endsOn),
  check("availability_exception_dates", sql`${t.endsOn} >= ${t.startsOn}`),
  check("availability_exception_kind", sql`(${t.kind} = 'unavailable' and ${t.startMinute} is null and ${t.endMinute} is null)
    or (${t.kind} = 'modified' and ${t.startsOn} = ${t.endsOn} and ${t.startMinute} is not null and ${t.endMinute} is not null
      and ${t.startMinute} between 0 and 1439 and ${t.endMinute} > ${t.startMinute} and ${t.endMinute} <= ${t.startMinute} + 1440)`),
]);

// A date-specific schedule overrides recurring and one-off availability for that local day.
export const dailyAvailability = pgTable("daily_availability", {
  employeeId: uuid("employee_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  day: date().notNull(),
  hourMask: integer("hour_mask").notNull(),
  maxBookings: integer("max_bookings").notNull(),
}, (t) => [
  primaryKey({ columns: [t.employeeId, t.day] }),
  check("daily_availability_hours", sql`${t.hourMask} between 0 and 16383`),
  check("daily_availability_capacity", sql`${t.maxBookings} in (1, 2)`),
]);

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

export const jobPhotos = pgTable("job_photos", {
  id: uuid().defaultRandom().primaryKey(),
  bookingId: uuid("booking_id").notNull().references(() => bookings.id, { onDelete: "cascade" }),
  kind: text().$type<"cleaning" | "dropoff">().notNull(),
  position: integer().notNull(),
  jpeg: bytea("jpeg").notNull(),
}, (t) => [
  uniqueIndex("job_photos_position").on(t.bookingId, t.kind, t.position),
  check("job_photos_kind", sql`${t.kind} in ('cleaning', 'dropoff')`),
  check("job_photos_position_range", sql`${t.position} between 1 and 10`),
  check("job_photos_size", sql`octet_length(${t.jpeg}) between 4 and 65000`),
]);
