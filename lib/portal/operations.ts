import { dropoffAt, appointmentScheduleLabel } from "@/lib/booking/appointment-times";
import { and, asc, count, desc, eq, gt, gte, inArray, isNull, lt, lte, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { Temporal } from "@js-temporal/polyfill";
import { hashPassword, verifyEmployeeCurrentPassword } from "@/lib/auth/admin-password";
import { employeeInvitations, loginLinks, sessions } from "@/lib/auth/schema";
import { stageEmployeeInvitation, deliverEmployeeInvitation } from "@/lib/auth/employee-invitation";
import { pickupAndDeliveryService } from "@/lib/booking/fulfillment";
import { getDb } from "@/lib/db";
import { appointmentWindows, bookings, catalog, catalogItemExtras, serviceAreas, users } from "@/lib/db/schema";
import { maxTip, maxMoney } from "@/lib/booking/price";
import { promoCodeInput, consumesRedemption } from "@/lib/booking/promo";
import { bookingConfig } from "@/lib/booking/config";
import { promoCodes } from "@/lib/db/schema";
import { jobSteps, jobPhotoKind, jobPhotoMaxBytes, jobPhotoMaxCount } from "@/lib/booking/progress";
import { changes, contractorZips, jobPhotos, shifts, employeePushSubscriptions, weeklyAvailability, availabilityExceptions, dailyAvailability } from "@/lib/db/operations";
import { dispatchBookingNotifications, queueContractorAssignment, queueNotification, queueCustomerProgress, queueCustomerReminders, queueCustomerConfirmation } from "@/lib/integrations/notifications";
import { cancelAdminDraftPayment, DraftPaymentError } from "@/lib/integrations/payments";
import { allUsZipsEnabled, customerZip, nationwideWindowZip, windowMatchesZip } from "@/lib/booking/coverage";
import { staffCapacityEnabled, staffForWindow } from "@/lib/booking/staffing";
import { hourlyWindow, hoursFromMask, maskFromHours } from "@/lib/booking/daily-schedule";
import { availabilityCovers } from "@/lib/booking/availability";
import { nextCleaning } from "@/lib/booking/recurrence";
import { appOrigin } from "@/lib/integrations/providers";
import { ensureBookingLink } from "@/lib/booking/booking-links";
import { managementDigest, managementLinkActive } from "@/lib/booking/manage-token";
import { businessTime } from "./time";
import { normalizePhoneNumber, isSmsPhoneNumber } from "@/lib/booking/phone";

const uuid = z.uuid();
const zip = customerZip;
const quantity = z.coerce.number().int().min(1).max(2147483647);
const date = z.string().max(40).transform((value, ctx) => {
  try { return businessTime(value); } catch {
    ctx.addIssue({ code: "custom", message: "Choose a valid, unambiguous time." });
    return z.NEVER;
  }
});
const optionalPriority = z.union([z.literal("").transform(() => null), quantity]);
const optionalShare = z.union([
  z.literal("").transform(() => null),
  z.union([z.string(), z.number()]).transform(String).pipe(z.string().regex(/^\d{1,3}(\.\d{1,2})?$/))
    .transform((value) => Math.round(Number(value) * 100)).pipe(z.number().max(10000)),
]);
const tier = z.object({ quantity: z.number().int().min(2).max(100), total: z.number().int().min(0).max(2147483647) });
const quantityPrices = z.union([
  z.array(tier).max(99),
  z.string().max(3000).transform((value, ctx) => {
    const lines = value.split(/\n/).map((line) => line.trim()).filter(Boolean);
    if (lines.some((line) => !/^\d+\s*=\s*\d+$/.test(line))) {
      ctx.addIssue({ code: "custom", message: "Enter each tier as quantity=total in minor units." });
      return z.NEVER;
    }
    return lines.map((line) => { const [quantity, total] = line.split("=").map(Number); return { quantity, total }; });
  }).pipe(z.array(tier).max(99)),
]).default([]);
const tipPresets = z.union([
  z.array(z.number().int().positive().max(maxTip)).max(6),
  z.string().max(100).regex(/^\s*(?:\d+(?:\s*,\s*\d+)*)?\s*$/)
    .transform((value) => value.trim() ? value.split(",").map(Number) : [])
    .pipe(z.array(z.number().int().positive().max(maxTip)).max(6)),
]).default([1000, 1500, 2000]);
const contractorPhone = z.string().trim().max(32).transform(normalizePhoneNumber)
  .refine((value) => value === "" || isSmsPhoneNumber(value), "Enter a valid phone number.");
const contact = { displayName: z.string().trim().max(100).refine((value) => !value || /^[\p{L}\p{M}][\p{L}\p{M} .’'\-]*$/u.test(value)).optional(), phone: contractorPhone.default(""), smsConsent: z.boolean().default(false) };
const range = { startsAt: date, endsAt: date };
const minute = z.number().int().min(0).max(1439);
const endMinute = z.number().int().min(1).max(2879);
const weeklyRule = z.object({ weekday: z.number().int().min(1).max(7), startMinute: minute, endMinute })
  .refine((rule) => rule.endMinute > rule.startMinute && rule.endMinute <= rule.startMinute + 1440);
const scheduleOwner = { employeeId: uuid.optional() };
const calendarDate = z.iso.date().refine((value) => value >= "2000-01-01" && value <= "2099-12-31");
const schemas = z.discriminatedUnion("action", [
  z.object({ action: z.literal("promo"), id: uuid.or(z.literal("")).optional(), code: promoCodeInput,
    kind: z.enum(["fixed", "percentage"]), value: z.number().int().min(1).max(maxMoney),
    maxUses: z.union([z.literal(""), z.coerce.number().int().min(1).max(maxMoney)]).transform(value => value === "" ? null : value).nullable(),
    startsOn: calendarDate.or(z.literal("")).transform(value => value || null).nullable(),
    endsOn: calendarDate.or(z.literal("")).transform(value => value || null).nullable(), active: z.boolean() }),
  z.object({ action: z.literal("catalog"), id: uuid.or(z.literal("")).optional(),
    kind: z.enum(["service", "frequency", "item", "extra"]), name: z.string().trim().min(1).max(120),
    price: z.coerce.number().int().min(0).max(2147483647), maxQuantity: quantity, repeatMonths: z.coerce.number().int().min(0).max(120).default(0), sortOrder: z.coerce.number().int().min(0).max(2147483647), active: z.boolean(), quantityPrices, requiresMakeModel: z.boolean().default(false), tipPresets }),
  z.object({ action: z.literal("item-extras"), itemId: uuid, extraIds: z.array(uuid).max(250) }),
  z.object({ action: z.literal("window"), zip: zip, serviceId: uuid, capacity: quantity, ...range }),
  z.object({ action: z.literal("window-settings"), id: uuid, capacity: quantity, active: z.boolean() }),
  z.object({ action: z.literal("employee"), email: z.string().trim().toLowerCase().pipe(z.email().max(254)), ...contact }),
  z.object({ action: z.literal("employee-invite"), employeeId: uuid }),
  z.object({ action: z.literal("employee-contact"), employeeId: uuid, email: z.string().trim().toLowerCase().pipe(z.email().max(254)).optional(), ...contact }),
  z.object({ action: z.literal("my-notifications"), ...contact }),
  z.object({ action: z.literal("my-password"), currentPassword: z.string().max(256).default(""), password: z.string().min(14).max(256), confirmPassword: z.string().max(256) }),
  z.object({ action: z.literal("employee-password"), employeeId: uuid, password: z.string().min(14).max(256) }),
  z.object({ action: z.literal("employee-state"), employeeId: uuid, active: z.boolean() }),
  z.object({ action: z.literal("add-contractor-zips"), employeeId: uuid, zips: z.string().trim().min(1).max(1500)
    .transform((value) => [...new Set(value.split(/[\s,]+/).filter(Boolean))]).pipe(z.array(zip).min(1).max(250)) }),
  z.object({ action: z.literal("remove-contractor-zip"), employeeId: uuid, zip }),
  z.object({ action: z.literal("employee-settings"), employeeId: uuid, priority: optionalPriority, share: optionalShare }),
  z.object({ action: z.literal("daily-availability"), ...scheduleOwner, day: calendarDate,
    hours: z.array(z.number().int().min(7).max(20)).max(14).refine((values) => new Set(values).size === values.length),
    maxBookings: z.coerce.number().int().min(1).max(2) }),
  z.object({ action: z.literal("weekly-availability"), ...scheduleOwner, rules: z.array(weeklyRule).max(7)
    .refine((rules) => new Set(rules.map((rule) => rule.weekday)).size === rules.length) }),
  z.object({ action: z.literal("availability-exception"), ...scheduleOwner, id: uuid.optional(),
    kind: z.enum(["unavailable", "modified"]), startsOn: calendarDate, endsOn: calendarDate,
    startMinute: minute.nullable().default(null), endMinute: endMinute.nullable().default(null) }),
  z.object({ action: z.literal("remove-availability-exception"), ...scheduleOwner, id: uuid }),
  z.object({ action: z.literal("update-shift"), id: uuid, ...range }),
  z.object({ action: z.literal("add-availability"), ...range }),
  z.object({ action: z.literal("withdraw-shift"), id: uuid }),
  z.object({ action: z.literal("shift"), employeeId: uuid, ...range }),
  z.object({ action: z.literal("remove-shift"), id: uuid }),
  z.object({ action: z.literal("assign"), bookingId: uuid, employeeId: uuid.or(z.literal("")) }),
  z.object({ action: z.literal("progress"), bookingId: uuid, step: z.coerce.number().int().min(1).max(jobSteps.length), photos: z.array(z.string().max(4 * Math.ceil(jobPhotoMaxBytes / 3))).max(jobPhotoMaxCount).default([]) }),
  z.object({ action: z.literal("cash-received"), bookingId: uuid }),
  z.object({ action: z.literal("cancel-draft"), bookingId: uuid }),
  z.object({ action: z.literal("management-link"), bookingId: uuid }),
  z.object({ action: z.literal("cancel"), bookingId: uuid, reason: z.string().trim().min(1).max(500) }),
  z.object({ action: z.literal("reschedule"), bookingId: uuid, windowId: uuid, reason: z.string().trim().min(1).max(500) }),
  z.object({ action: z.literal("refund"), bookingId: uuid }),
  z.object({ action: z.literal("change"), bookingId: uuid, windowId: uuid.or(z.literal("")), reason: z.string().trim().min(1).max(500) }),
  z.object({ action: z.literal("decision"), id: uuid, decision: z.enum(["approved", "declined"]) }),
]);
export class PortalError extends Error {
  constructor(message: string, readonly status = 409) { super(message); }
}

type User = typeof users.$inferSelect;
const adminActions = new Set(["promo", "catalog", "item-extras", "window", "window-settings", "employee", "employee-invite", "employee-contact", "employee-password", "employee-state", "employee-settings", "shift", "remove-shift", "assign", "cash-received", "cancel-draft", "management-link", "refund", "decision", "add-contractor-zips", "remove-contractor-zip"]);

const employeeActions = new Set(["my-notifications", "my-password", "update-shift", "add-availability", "withdraw-shift", "progress"]);

const scheduleActions = new Set(["daily-availability", "weekly-availability", "availability-exception", "remove-availability-exception"]);

function ownedBy(user: User) {
  return or(eq(bookings.customerId, user.id), user.emailVerifiedAt
    ? and(isNull(bookings.customerId), eq(bookings.email, user.email)) : undefined);
}

export function portalBookings(user: User, limit = 50, offset = 0) {
  const filter = user.role === "employee" ? and(eq(bookings.employeeId, user.id), ne(bookings.status, "awaiting_payment"))
    : user.role === "customer" ? ownedBy(user) : undefined;
  return getDb().select({ booking: bookings, window: appointmentWindows }).from(bookings)
    .innerJoin(appointmentWindows, eq(bookings.windowId, appointmentWindows.id)).where(filter)
    .orderBy(desc(appointmentWindows.startsAt), asc(bookings.id)).limit(limit).offset(offset);
}

export function calendarBookings(user: User, from: Date, to: Date, employeeId?: string) {
  return getDb().select({ booking: bookings, window: appointmentWindows, rate: users.payoutBasisPoints })
    .from(bookings).innerJoin(appointmentWindows, eq(bookings.windowId, appointmentWindows.id))
    .leftJoin(users, eq(users.id, bookings.employeeId))
    .where(and(gte(appointmentWindows.startsAt, from), lt(appointmentWindows.startsAt, to),
      user.role === "employee" ? and(eq(bookings.employeeId, user.id), ne(bookings.status, "awaiting_payment")) :
      user.role === "admin" ? (employeeId ? eq(bookings.employeeId, employeeId) : undefined) : sql`false`))
    .orderBy(asc(appointmentWindows.startsAt), asc(bookings.id));
}

type Transaction = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];
// Publish hourly windows for explicit daily schedules. Do not reopen admin-closed
// windows or create overlapping windows; other contractors can share the same slot.
async function publishDailyWindows(db: Transaction, employeeId: string, day: string, mask: number) {
  if (!staffCapacityEnabled() || !mask) return;
  const zone = "America/Los_Angeles";
  const [service] = await db.select({ id: catalog.id }).from(catalog).where(and(eq(catalog.kind, "service"),
    eq(catalog.active, true), pickupAndDeliveryService)).orderBy(asc(catalog.sortOrder), asc(catalog.id)).limit(1);
  if (!service) return;
  const coverage = await db.select({ zip: contractorZips.zip }).from(contractorZips)
    .where(eq(contractorZips.employeeId, employeeId));
  if (!coverage.length) return;
  let zips: string[];
  if (allUsZipsEnabled()) {
    await db.insert(serviceAreas).values({ zip: nationwideWindowZip }).onConflictDoNothing();
    const [area] = await db.select().from(serviceAreas).where(and(eq(serviceAreas.zip, nationwideWindowZip), eq(serviceAreas.active, true)));
    zips = area ? [nationwideWindowZip] : [];
  } else {
    zips = (await db.select({ zip: serviceAreas.zip }).from(serviceAreas).where(and(eq(serviceAreas.active, true),
      inArray(serviceAreas.zip, coverage.map(({ zip }) => zip))))).map(({ zip }) => zip);
  }
  for (const zip of zips) {
    for (const hour of hoursFromMask(mask)) {
      const range = hourlyWindow(day, hour, zone);
      if (range.startsAt <= new Date()) continue;
      const [existing] = await db.select({ id: appointmentWindows.id }).from(appointmentWindows).where(and(
        eq(appointmentWindows.zip, zip), eq(appointmentWindows.serviceId, service.id),
        lt(appointmentWindows.startsAt, range.endsAt), gt(appointmentWindows.endsAt, range.startsAt))).limit(1);
      if (!existing) await db.insert(appointmentWindows).values({ ...range, zip, serviceId: service.id, capacity: 1 });
    }
  }
}

async function protectAssignedJobs(db: Transaction, employeeId: string) {
  const [job] = await db.select({ id: bookings.id }).from(bookings)
    .innerJoin(appointmentWindows, eq(appointmentWindows.id, bookings.windowId)).where(and(
      eq(bookings.employeeId, employeeId), inArray(bookings.status, ["awaiting_payment", "confirmed", "in_progress"]),
      gt(appointmentWindows.endsAt, new Date()),
      sql`not ${availabilityCovers(bookings.employeeId, appointmentWindows.startsAt, appointmentWindows.endsAt)}`,
    )).limit(1);
  if (job) throw new PortalError("This change would leave an assigned booking uncovered. Ask an admin to reassign it first.");
}

type ChangeInput = { windowId: string; reason: string };
async function submitBookingChange(db: Transaction, booking: typeof bookings.$inferSelect, input: ChangeInput) {
  const [original] = await db.select().from(appointmentWindows).where(eq(appointmentWindows.id, booking.windowId));
  if (original.startsAt <= new Date()) throw new PortalError("This appointment has already started.");
  if (input.windowId) {
    const [target] = await db.select().from(appointmentWindows).where(and(
      eq(appointmentWindows.id, input.windowId),
      eq(appointmentWindows.serviceId, original.serviceId), ne(appointmentWindows.id, original.id),
      eq(appointmentWindows.active, true), gt(appointmentWindows.startsAt, new Date()),
    ));
    if (!target || !windowMatchesZip(target.zip, booking.serviceZip ?? original.zip)) {
      throw new PortalError("Choose a different window for the same service.");
    }
  }
  const [created] = await db.insert(changes).values({ bookingId: booking.id, windowId: input.windowId || null, reason: input.reason })
    .onConflictDoNothing().returning();
  if (!created) throw new PortalError("This booking already has a pending request.");
}

export async function requestBookingLinkChange(token: string, raw: ChangeInput) {
  const input = z.object({ windowId: uuid.or(z.literal("")), reason: z.string().trim().min(1).max(500) }).safeParse(raw);
  if (!input.success) throw new PortalError("Check the submitted fields and try again.", 400);
  await getDb().transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended('tidy-operations', 0))`);
    const [booking] = await tx.select().from(bookings).where(eq(bookings.managementDigest, managementDigest(token))).for("update");
    if (!booking) throw new PortalError("This link is invalid or has expired.", 404);
    const [window] = await tx.select().from(appointmentWindows).where(eq(appointmentWindows.id, booking.windowId));
    if (!managementLinkActive(dropoffAt(window.startsAt))) throw new PortalError("This link is invalid or has expired.", 404);
    if (booking.status !== "confirmed" || booking.jobStep !== 0 || booking.paymentStatus === "refunded") throw new PortalError("This booking is unavailable for changes.");
    await submitBookingChange(tx, booking, input.data);
  });
}

export async function applyOperation(user: User, raw: unknown) {
  const parsed = schemas.safeParse(raw);
  if (!parsed.success) throw new PortalError("Check the submitted fields and try again.", 400);
  const input = parsed.data;
  if (adminActions.has(input.action) && user.role !== "admin" ||
      employeeActions.has(input.action) && user.role !== "employee" ||
      input.action === "change" && user.role !== "customer" ||
      ["cancel", "reschedule"].includes(input.action) && user.role === "customer") throw new PortalError("Access denied.", 403);
  if (scheduleActions.has(input.action) && (user.role === "customer" ||
      user.role === "employee" && "employeeId" in input && input.employeeId && input.employeeId !== user.id)) {
    throw new PortalError("Access denied.", 403);
  }
  if ("startsAt" in input && (input.startsAt >= input.endsAt || input.startsAt <= new Date())) {
    throw new PortalError("Choose a future start time and a later end time.", 400);
  }

  if ("smsConsent" in input && input.smsConsent && !input.phone) throw new PortalError("Enter a phone number before enabling SMS.", 422);
  let inviteToSend: Awaited<ReturnType<typeof stageEmployeeInvitation>> | undefined;
  let message: string | undefined;
  let assignmentToNotify: string | undefined;
  let customerToNotify: string | undefined;
  if (input.action === "my-password") {
    if (input.password !== input.confirmPassword) throw new PortalError("New passwords do not match.", 422);
    if (user.passwordHash) {
      if (!await verifyEmployeeCurrentPassword(user.email, user.passwordHash, input.currentPassword)) {
        throw new PortalError("Current password is incorrect, or too many attempts. Try again later.", 403);
      }
    } else if (!user.emailVerifiedAt) throw new PortalError("Ask an admin to set your initial password.", 403);
  }
  const passwordHash = input.action === "employee-password" || input.action === "my-password" ? await hashPassword(input.password) : null;
  await getDb().transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended('tidy-operations', 0))`);
    const [actor] = await tx.select({ role: users.role }).from(users).where(and(eq(users.id, user.id), eq(users.active, true))).for("share");
    if (!actor || actor.role !== user.role) throw new PortalError("Sign in again to continue.", 403);
    const db = tx;
    switch (input.action) {
      case "promo": {
        const config = bookingConfig();
        if (!config) throw new PortalError("Configure booking currency first.", 422);
        const { action: _, id, ...values } = input;
        if (values.kind === "percentage" && values.value > 10000) throw new PortalError("Percentage must be at most 100%.", 422);
        if (values.startsOn && values.endsOn && values.startsOn > values.endsOn) throw new PortalError("Choose a valid date range.", 422);
        if (id) {
          const [existing] = await db.select().from(promoCodes).where(eq(promoCodes.id, id)).for("update");
          if (!existing) throw new PortalError("Promo code not found.", 404);
          if (existing.code !== values.code) throw new PortalError("Create a new promo code instead of renaming one.", 422);
          if (existing.currency !== config.currency) throw new PortalError("This promo code belongs to a different booking currency.", 422);
          const [{ used }] = await db.select({ used: count() }).from(bookings)
            .where(and(eq(bookings.promoCodeId, id), consumesRedemption));
          if (values.maxUses !== null && values.maxUses < used) throw new PortalError("The limit cannot be below existing redemptions.", 422);
          await db.update(promoCodes).set(values).where(eq(promoCodes.id, id));
        } else {
          const [created] = await db.insert(promoCodes).values({ ...values, currency: config.currency }).onConflictDoNothing().returning();
          if (!created) throw new PortalError("A promo code with that name already exists.", 409);
        }
        break;
      }
      case "catalog": {
        const { action: _, id, ...values } = input;
        if (values.kind !== "frequency" && values.repeatMonths) throw new PortalError("Only frequency entries can set a reminder interval.", 400);
        if (values.kind === "item" && (values.maxQuantity > 100 ||
          new Set(values.quantityPrices.map((tier) => tier.quantity)).size !== values.quantityPrices.length ||
          values.quantityPrices.some((tier) => tier.quantity > values.maxQuantity || tier.total > values.price * tier.quantity))) {
          throw new PortalError("Quantity tiers must be unique, within the maximum quantity, and no higher than regular pricing.", 422);
        }
        if (values.kind !== "item") { values.quantityPrices = []; values.requiresMakeModel = false; }
        if (new Set(values.tipPresets).size !== values.tipPresets.length) throw new PortalError("Tip presets must be unique.", 422);
        if (id) {
          const [updated] = await db.update(catalog).set(values).where(and(eq(catalog.id, id), eq(catalog.kind, values.kind))).returning();
          if (!updated) throw new PortalError("Catalog entry was not found or its type changed.");
        } else await db.insert(catalog).values(values);
        break;
      }
      case "item-extras": {
        const [item] = await db.select({ id: catalog.id }).from(catalog).where(and(
          eq(catalog.id, input.itemId), eq(catalog.kind, "item"),
        )).for("update");
        if (!item) throw new PortalError("Item was not found.", 404);
        const extraIds = [...new Set(input.extraIds)];
        if (extraIds.length) {
          const extras = await db.select({ id: catalog.id }).from(catalog).where(and(
            eq(catalog.kind, "extra"), inArray(catalog.id, extraIds),
          ));
          if (extras.length !== extraIds.length) throw new PortalError("Choose valid catalog extras.", 422);
        }
        await db.delete(catalogItemExtras).where(eq(catalogItemExtras.itemId, item.id));
        if (extraIds.length) await db.insert(catalogItemExtras).values(extraIds.map((extraId) => ({ itemId: item.id, extraId })));
        break;
      }
      case "window": {
        const [area] = await db.select().from(serviceAreas).where(and(eq(serviceAreas.zip, input.zip), eq(serviceAreas.active, true)));
        const [service] = await db.select().from(catalog).where(and(eq(catalog.id, input.serviceId), eq(catalog.kind, "service"),
          eq(catalog.active, true), pickupAndDeliveryService));
        if (!area || !service) throw new PortalError("Choose an active ZIP and service.");
        const [overlapping] = await db.select({ id: appointmentWindows.id }).from(appointmentWindows).where(and(
          eq(appointmentWindows.zip, input.zip), eq(appointmentWindows.serviceId, input.serviceId),
          lt(appointmentWindows.startsAt, input.endsAt), gt(appointmentWindows.endsAt, input.startsAt),
        )).limit(1);
        if (overlapping) throw new PortalError("A window already overlaps this time for that ZIP and service.");
        const { action: _, ...values } = input;
        await db.insert(appointmentWindows).values(values);
        break;
      }
      case "window-settings": {
        const [window] = await db.select().from(appointmentWindows).where(eq(appointmentWindows.id, input.id)).for("update");
        if (!window) throw new PortalError("Appointment window was not found.", 404);
        const [{ occupied }] = await db.select({ occupied: count() }).from(bookings).where(and(
          eq(bookings.windowId, window.id), ne(bookings.status, "cancelled"),
        ));
        if (!staffCapacityEnabled() && input.capacity < occupied) throw new PortalError("Capacity must cover existing bookings.");
        await db.update(appointmentWindows).set({ capacity: input.capacity, active: input.active }).where(eq(appointmentWindows.id, window.id));
        break;
      }
      case "employee": {
        const [existing] = await db.select().from(users).where(eq(users.email, input.email));
        if (existing?.role === "employee") { message = "Contractor already exists. Use Send password setup email in their profile if needed."; break; }
        if (existing) throw new PortalError("This email already belongs to another account role.");
        const [employee] = await db.insert(users).values({ email: input.email, role: "employee", contractorDisplayName: input.displayName || null, contractorPhone: input.phone || null, contractorSmsConsent: input.smsConsent }).onConflictDoNothing().returning({ id: users.id, email: users.email });
        if (!employee) throw new PortalError("This email was just registered.");
        inviteToSend = await stageEmployeeInvitation(db, employee);
        break;
      }
      case "employee-invite": {
        const [employee] = await db.select().from(users).where(and(eq(users.id, input.employeeId), eq(users.role, "employee"), eq(users.active, true))).for("update");
        if (!employee) throw new PortalError("Active contractor was not found.", 404);
        if (employee.passwordHash) throw new PortalError("This contractor already has a password. Use the password reset option instead.", 409);
        const [recent] = await db.select({ createdAt: employeeInvitations.createdAt }).from(employeeInvitations).where(eq(employeeInvitations.employeeId, employee.id));
        if (recent && new Date(recent.createdAt).getTime() > Date.now() - 60_000) throw new PortalError("Wait one minute before resending the invitation.", 429);
        inviteToSend = await stageEmployeeInvitation(db, employee);
        break;
      }
      case "employee-contact":
      case "my-notifications": {
        const id = input.action === "employee-contact" ? input.employeeId : user.id;
        const [target] = await db.select().from(users).where(and(eq(users.id, id), eq(users.role, "employee"))).for("update");
        if (!target) throw new PortalError("Contractor was not found.", 404);
        const email = input.action === "employee-contact" ? input.email : undefined;
        const emailChanged = Boolean(email && email !== target.email);
        if (emailChanged && email) {
          const [existing] = await db.select({ id: users.id }).from(users).where(eq(users.email, email));
          if (existing) throw new PortalError("This email already belongs to another account.");
          // Revoke outstanding sessions, sign-in links and device registrations when the login identity changes.
          await db.delete(employeeInvitations).where(eq(employeeInvitations.employeeId, id));
          await db.delete(sessions).where(eq(sessions.userId, id));
          await db.delete(employeePushSubscriptions).where(eq(employeePushSubscriptions.employeeId, id));
          await db.delete(loginLinks).where(inArray(loginLinks.email, [target.email, email, "staff-password:" + target.email, "staff-password:" + email]));
        }
        const [employee] = await db.update(users).set({
          ...(emailChanged && email ? { email, emailVerifiedAt: null } : {}),
          ...(input.displayName !== undefined ? { contractorDisplayName: input.displayName || null } : {}),
          contractorPhone: input.phone || null, contractorSmsConsent: input.smsConsent,
        }).where(and(eq(users.id, id), eq(users.role, "employee"))).returning({ id: users.id });
        if (!employee) throw new PortalError("Contractor was not found.", 404);
        break;
      }
      case "add-contractor-zips":
      case "remove-contractor-zip": {
        const [employee] = await db.select({ id: users.id }).from(users).where(and(eq(users.id, input.employeeId), eq(users.role, "employee")));
        if (!employee) throw new PortalError("Contractor was not found.", 404);
        if (input.action === "add-contractor-zips") {
          await db.insert(contractorZips).values(input.zips.map((zip) => ({ employeeId: employee.id, zip }))).onConflictDoNothing();
          const today = Temporal.Now.plainDateISO("America/Los_Angeles").toString();
          const daily = await db.select().from(dailyAvailability).where(and(eq(dailyAvailability.employeeId, employee.id), gte(dailyAvailability.day, today)));
          for (const entry of daily) await publishDailyWindows(db, employee.id, entry.day, entry.hourMask);
        } else {
          const [job] = await db.select({ id: bookings.id }).from(bookings)
            .innerJoin(appointmentWindows, eq(appointmentWindows.id, bookings.windowId)).where(and(
              eq(bookings.employeeId, employee.id), or(eq(bookings.status, "in_progress"), gt(appointmentWindows.endsAt, new Date())),
              inArray(bookings.status, ["awaiting_payment", "confirmed", "in_progress"]),
              eq(sql`coalesce(${bookings.serviceZip}, ${appointmentWindows.zip})`, input.zip),
            )).limit(1);
          if (job) throw new PortalError("This contractor has an upcoming job in this ZIP code. Reassign it first.");
          await db.delete(contractorZips).where(and(eq(contractorZips.employeeId, employee.id), eq(contractorZips.zip, input.zip)));
        }
        break;
      }
      case "employee-settings": {
        const [employee] = await db.update(users).set({
          dispatchPriority: input.priority, payoutBasisPoints: input.share,
        }).where(and(eq(users.id, input.employeeId), eq(users.role, "employee"))).returning({ id: users.id });
        if (!employee) throw new PortalError("Contractor was not found.", 404);
        break;
      }
      case "employee-password":
      case "my-password": {
        const self = input.action === "my-password";
        const [employee] = await db.update(users).set({ passwordHash }).where(and(
          eq(users.id, self ? user.id : input.employeeId), eq(users.role, "employee"),
          self ? and(eq(users.email, user.email), user.passwordHash ? eq(users.passwordHash, user.passwordHash) : isNull(users.passwordHash)) : undefined,
        )).returning({ id: users.id, email: users.email });
        if (!employee) throw new PortalError(self ? "Account credentials changed. Sign in again." : "Contractor was not found.", 409);
        await db.delete(employeeInvitations).where(eq(employeeInvitations.employeeId, employee.id));
        await db.delete(sessions).where(eq(sessions.userId, employee.id));
        await db.delete(employeePushSubscriptions).where(eq(employeePushSubscriptions.employeeId, employee.id));
        await db.delete(loginLinks).where(inArray(loginLinks.email, [employee.email, "staff-password:" + employee.email]));
        break;
      }
      case "employee-state": {
        if (!input.active) {
          const [job] = await db.select({ id: bookings.id }).from(bookings)
            .innerJoin(appointmentWindows, eq(appointmentWindows.id, bookings.windowId)).where(and(
              eq(bookings.employeeId, input.employeeId), or(eq(bookings.status, "in_progress"), gt(appointmentWindows.endsAt, new Date())),
              ne(bookings.status, "completed"), ne(bookings.status, "cancelled"),
            )).limit(1);
          if (job) throw new PortalError("Reassign upcoming jobs before deactivating this contractor.");
        }
        const [employee] = await db.update(users).set({ active: input.active }).where(and(
          eq(users.id, input.employeeId), eq(users.role, "employee"),
        )).returning({ id: users.id });
        if (!employee) throw new PortalError("Contractor was not found.", 404);
        if (!input.active) {
          await db.delete(employeeInvitations).where(eq(employeeInvitations.employeeId, employee.id));
          await db.delete(sessions).where(eq(sessions.userId, employee.id));
          await db.delete(employeePushSubscriptions).where(eq(employeePushSubscriptions.employeeId, employee.id));
        }
        break;
      }
      case "daily-availability": {
        const employeeId = user.role === "employee" ? user.id : input.employeeId;
        if (!employeeId) throw new PortalError("Choose a contractor.", 400);
        const zone = "America/Los_Angeles";
        if (input.day < Temporal.Now.plainDateISO(zone).toString()) throw new PortalError("Choose today or a future date.", 422);
        const [employee] = await db.select({ id: users.id }).from(users).where(and(eq(users.id, employeeId), eq(users.role, "employee"), eq(users.active, true)));
        if (!employee) throw new PortalError("Choose an active contractor.", 404);
        const dayStart = new Date(Temporal.PlainDate.from(input.day).toZonedDateTime(zone).epochMilliseconds);
        const dayEnd = new Date(Temporal.PlainDate.from(input.day).add({ days: 1 }).toZonedDateTime(zone).epochMilliseconds);
        const [{ occupied }] = await db.select({ occupied: count() }).from(bookings)
          .innerJoin(appointmentWindows, eq(bookings.windowId, appointmentWindows.id)).where(and(
            eq(bookings.employeeId, employeeId), ne(bookings.status, "cancelled"),
            gte(appointmentWindows.startsAt, dayStart), lt(appointmentWindows.startsAt, dayEnd)));
        if (occupied > input.maxBookings) throw new PortalError("The daily limit cannot be lower than the number of existing bookings.");
        const hourMask = maskFromHours(input.hours);
        await db.insert(dailyAvailability).values({ employeeId, day: input.day, hourMask, maxBookings: input.maxBookings })
          .onConflictDoUpdate({ target: [dailyAvailability.employeeId, dailyAvailability.day], set: { hourMask, maxBookings: input.maxBookings } });
        await protectAssignedJobs(db, employeeId);
        await publishDailyWindows(db, employeeId, input.day, hourMask);
        break;
      }
      case "weekly-availability":
      case "availability-exception":
      case "remove-availability-exception": {
        const employeeId = user.role === "employee" ? user.id : input.employeeId;
        if (!employeeId) throw new PortalError("Choose a contractor.", 400);
        const [employee] = await db.select({ id: users.id }).from(users).where(and(
          eq(users.id, employeeId), eq(users.role, "employee"), eq(users.active, true),
        ));
        if (!employee) throw new PortalError("Choose an active contractor.", 404);
        const today = Temporal.Now.plainDateISO("America/Los_Angeles").toString();
        if (input.action === "weekly-availability") {
          await db.delete(weeklyAvailability).where(eq(weeklyAvailability.employeeId, employeeId));
          if (input.rules.length) await db.insert(weeklyAvailability).values(input.rules.map((rule) => ({ ...rule, employeeId })));
        } else if (input.action === "availability-exception") {
          if (input.startsOn < today || input.endsOn < input.startsOn ||
              (input.kind === "modified" && (input.startsOn !== input.endsOn || input.startMinute === null ||
                input.endMinute === null || input.endMinute <= input.startMinute || input.endMinute > input.startMinute + 1440)) ||
              (input.kind === "unavailable" && (input.startMinute !== null || input.endMinute !== null))) {
            throw new PortalError("Choose valid dates and hours for your exception.", 422);
          }
          const [overlap] = await db.select({ id: availabilityExceptions.id }).from(availabilityExceptions).where(and(
            eq(availabilityExceptions.employeeId, employeeId), lte(availabilityExceptions.startsOn, input.endsOn),
            gte(availabilityExceptions.endsOn, input.startsOn), input.id ? ne(availabilityExceptions.id, input.id) : undefined,
          )).limit(1);
          if (overlap) throw new PortalError("An exception already covers these dates. Edit or remove it first.");
          const values = { employeeId, kind: input.kind, startsOn: input.startsOn, endsOn: input.endsOn, startMinute: input.startMinute, endMinute: input.endMinute };
          if (input.id) {
            const [updated] = await db.update(availabilityExceptions).set(values).where(and(
              eq(availabilityExceptions.id, input.id), eq(availabilityExceptions.employeeId, employeeId), gte(availabilityExceptions.endsOn, today),
            )).returning({ id: availabilityExceptions.id });
            if (!updated) throw new PortalError("Exception was not found.", 404);
          } else await db.insert(availabilityExceptions).values(values);
        } else {
          const [removed] = await db.delete(availabilityExceptions).where(and(eq(availabilityExceptions.id, input.id),
            eq(availabilityExceptions.employeeId, employeeId), gte(availabilityExceptions.endsOn, today))).returning({ id: availabilityExceptions.id });
          if (!removed) throw new PortalError("Exception was not found.", 404);
        }
        await protectAssignedJobs(db, employeeId);
        break;
      }
      case "add-availability":
      case "shift": {
        const employeeId = input.action === "shift" ? input.employeeId : user.id;
        const [employee] = await db.select().from(users).where(and(eq(users.id, employeeId), eq(users.role, "employee"), eq(users.active, true)));
        if (!employee) throw new PortalError("Choose an employee.");
        const [overlap] = await db.select({ id: shifts.id }).from(shifts).where(and(
          eq(shifts.employeeId, employee.id), lt(shifts.startsAt, input.endsAt), gt(shifts.endsAt, input.startsAt),
        )).limit(1);
        if (overlap) throw new PortalError("This employee already has a shift at that time.");
        await db.insert(shifts).values({ employeeId: employee.id, startsAt: input.startsAt, endsAt: input.endsAt });
        break;
      }
      case "update-shift":
      case "withdraw-shift":
      case "remove-shift": {
        const [shift] = await db.select().from(shifts).where(and(eq(shifts.id, input.id),
          input.action !== "remove-shift" ? eq(shifts.employeeId, user.id) : undefined));
        const replacement = input.action === "update-shift" ? { startsAt: input.startsAt, endsAt: input.endsAt } : null;
        if (!shift) throw new PortalError("Shift was not found.", 404);
        if (shift.startsAt <= new Date()) throw new PortalError("Only upcoming shifts can be changed.");
        if (replacement) {
          const [overlap] = await db.select({ id: shifts.id }).from(shifts).where(and(
            eq(shifts.employeeId, shift.employeeId), ne(shifts.id, shift.id),
            lt(shifts.startsAt, replacement.endsAt), gt(shifts.endsAt, replacement.startsAt),
          )).limit(1);
          if (overlap) throw new PortalError("You already have a shift at that time.");
        }
        if (replacement) await db.update(shifts).set(replacement).where(eq(shifts.id, shift.id));
        else await db.delete(shifts).where(eq(shifts.id, shift.id));
        await protectAssignedJobs(db, shift.employeeId);
        break;
      }
      case "assign": {
        const [booking] = await db.select().from(bookings).where(eq(bookings.id, input.bookingId)).for("update");
        if (!booking || booking.status !== "confirmed") throw new PortalError("Only confirmed bookings can be assigned.");
        const [window] = await db.select().from(appointmentWindows).where(eq(appointmentWindows.id, booking.windowId));
        if (window.endsAt <= new Date()) throw new PortalError("This appointment has already ended.");
        if (!input.employeeId && staffCapacityEnabled()) throw new PortalError("Choose a replacement contractor for this booking.");
        if (input.employeeId) {
          const zip = booking.serviceZip ?? window.zip;
          const [available] = (await db.execute<{ id: string }>(sql`${staffForWindow(window, zip, booking.id, input.employeeId)} limit 1`)).rows;
          if (!available) throw new PortalError("Choose a contractor who covers the customer’s ZIP and is free for the full appointment.");
        }
        if ((input.employeeId || null) === booking.employeeId) break;
        const [updated] = await db.update(bookings).set({
          employeeId: input.employeeId || null, assignmentVersion: booking.assignmentVersion + 1,
        }).where(eq(bookings.id, booking.id)).returning();
        if (await queueContractorAssignment(tx, updated)) assignmentToNotify = updated.id;
        break;
      }
      case "progress": {
        const kind = jobPhotoKind(input.step);
        const completed = input.step === jobSteps.length;
        const photos = input.photos.map(value => /^[A-Za-z0-9+/]+={0,2}$/.test(value) ? Buffer.from(value, "base64") : Buffer.alloc(0));
        if ((kind && !photos.length) || (!kind && photos.length) || photos.some(photo => photo.length < 4 || photo.length > jobPhotoMaxBytes ||
            photo.readUInt16BE(0) !== 0xffd8 || photo.readUInt16BE(photo.length - 2) !== 0xffd9)) {
          throw new PortalError("Take or upload 1–10 valid photos before completing this step.", 422);
        }
        const completion = completed ? {
          completedAt: new Date(),
          completedPayoutBasisPoints: sql<number | null>`(select ${users.payoutBasisPoints} from ${users} where ${users.id} = ${bookings.employeeId})`,
        } : {};
        const [updated] = await db.update(bookings).set({
          jobStep: input.step, status: completed ? "completed" : "in_progress", ...completion,
        }).where(and(eq(bookings.id, input.bookingId), eq(bookings.jobStep, input.step - 1),
          input.step === 1 ? inArray(bookings.status, ["confirmed", "in_progress"]) : eq(bookings.status, "in_progress"),
          eq(bookings.employeeId, user.id), ne(bookings.paymentStatus, "refunded"),
        )).returning();
        if (!updated) throw new PortalError("This job is unavailable or has already changed.");
        if (kind) await db.insert(jobPhotos).values(photos.map((jpeg, index) => ({ bookingId: updated.id, kind, position: index + 1, jpeg })));
        await queueCustomerProgress(tx, updated, input.step);
        if ([1, 3, 6, 7].includes(input.step)) customerToNotify = updated.id;
        if (completed && updated.repeatMonths) {
          const [window] = await db.select().from(appointmentWindows).where(eq(appointmentWindows.id, updated.windowId));
          const next = nextCleaning(window.startsAt, updated.repeatMonths, "America/Los_Angeles");
          await db.update(bookings).set({ nextCleaningAt: next }).where(eq(bookings.id, updated.id));
          const origin = appOrigin();
          await queueNotification(tx, updated, "repeat_reminder",
            "It is time to book your next Tidy Rides cleaning." + (origin ? " Book at " + origin + "/book." : ""), next);
        }
        break;
      }
      case "cash-received": {
        const [booking] = await db.select().from(bookings).where(and(
          eq(bookings.id, input.bookingId), eq(bookings.paymentMethod, "cash"), eq(bookings.paymentStatus, "due"), ne(bookings.status, "cancelled"),
        )).for("update");
        if (!booking) throw new PortalError("This booking has no outstanding offline payment.");
        const draft = booking.adminCreated && booking.status === "awaiting_payment";
        if (draft) {
          const [window] = await db.select().from(appointmentWindows).where(eq(appointmentWindows.id, booking.windowId));
          if (window.startsAt <= new Date()) throw new PortalError("The appointment has already started. Cancel the draft and create a new booking.");
        }
        const [updated] = await db.update(bookings).set({ paymentStatus: "paid", paidAt: new Date(), ...(draft ? { status: "confirmed" as const } : {}) })
          .where(eq(bookings.id, booking.id)).returning();
        if (draft) {
          await queueCustomerConfirmation(tx, updated);
          if (await queueContractorAssignment(tx, updated)) assignmentToNotify = updated.id;
        } else await queueNotification(tx, updated, "cash_received", "We recorded your cash payment.");
        customerToNotify = updated.id;
        break;
      }
      case "cancel-draft": {
        const [booking] = await db.select().from(bookings).where(and(eq(bookings.id, input.bookingId), eq(bookings.adminCreated, true), eq(bookings.status, "awaiting_payment"))).for("update");
        if (!booking) throw new PortalError("This draft is no longer awaiting payment.");
        try { await cancelAdminDraftPayment(tx, booking); } catch (error) {
          throw new PortalError(error instanceof DraftPaymentError ? error.message : "Unable to safely cancel the Stripe payment. The reservation remains held.");
        }
        await db.update(bookings).set({ status: "cancelled", employeeId: null, paymentStatus: "expired" }).where(eq(bookings.id, booking.id));
        break;
      }
      case "management-link": {
        const [booking] = await db.select().from(bookings).where(eq(bookings.id, input.bookingId)).for("update");
        if (!booking) throw new PortalError("Booking not found.", 404);
        await ensureBookingLink(tx, booking);
        break;
      }
      case "cancel": {
        const [booking] = await db.update(bookings).set({ status: "cancelled" }).where(and(
          eq(bookings.id, input.bookingId), eq(bookings.status, "confirmed"), eq(bookings.jobStep, 0),
          user.role === "employee" ? eq(bookings.employeeId, user.id) : undefined,
        )).returning();
        if (!booking) throw new PortalError("Only confirmed bookings can be cancelled.");
        await db.update(changes).set({ status: "declined" }).where(and(eq(changes.bookingId, booking.id), eq(changes.status, "pending")));
        await queueNotification(tx, booking, "cancelled", "Tidy Rides cancelled your appointment. " + input.reason);
        customerToNotify = booking.id;
        break;
      }
      case "refund": {
        const [booking] = await db.update(bookings).set({ paymentStatus: "refunded", refundedAmount: bookings.total }).where(and(
          eq(bookings.id, input.bookingId), inArray(bookings.paymentStatus, ["paid", "partially_refunded"]),
        )).returning();
        if (!booking) throw new PortalError("Only paid bookings can be marked refunded.");
        break;
      }
      case "change": {
        const [booking] = await db.select().from(bookings).where(and(
          eq(bookings.id, input.bookingId), ownedBy(user), eq(bookings.status, "confirmed"), eq(bookings.jobStep, 0), ne(bookings.paymentStatus, "refunded"),
        )).for("update");
        if (!booking) throw new PortalError("This booking is unavailable for changes.");
        await submitBookingChange(db, booking, input);
        break;
      }
      case "reschedule":
      case "decision": {
        const direct = input.action === "reschedule";
        const [change] = direct ? [{ id: null, bookingId: input.bookingId, windowId: input.windowId }] :
          await db.select().from(changes).where(and(eq(changes.id, input.id), eq(changes.status, "pending"))).for("update");
        if (!change) throw new PortalError("This request has already been reviewed.");
        const [booking] = await db.select().from(bookings).where(and(eq(bookings.id, change.bookingId), direct && user.role === "employee" ? eq(bookings.employeeId, user.id) : undefined)).for("update");
        if (!booking) throw new PortalError("Booking not found.", 404);
        let updatedSchedule = "";
        const decision = input.action === "reschedule" ? "approved" : input.decision;
        if (decision === "approved") {
          const [original] = await db.select().from(appointmentWindows).where(eq(appointmentWindows.id, booking.windowId));
          if (booking.status !== "confirmed" || booking.jobStep !== 0 || booking.paymentStatus === "refunded" || original.startsAt <= new Date()) throw new PortalError("The existing appointment can no longer be changed.");
          if (change.windowId) {
            const [target] = await db.select().from(appointmentWindows).where(eq(appointmentWindows.id, change.windowId)).for("update");
            if (!target?.active || target.id === original.id || target.startsAt <= new Date() || !windowMatchesZip(target.zip, booking.serviceZip ?? original.zip) || target.serviceId !== original.serviceId) {
              throw new PortalError("The requested window is no longer available.");
            }
            const [area] = await db.select().from(serviceAreas).where(and(eq(serviceAreas.zip, target.zip), eq(serviceAreas.active, true))).for("share");
            const [service] = await db.select().from(catalog).where(and(eq(catalog.id, target.serviceId), eq(catalog.active, true))).for("share");
            if ((!area && target.zip !== nationwideWindowZip) || !service) throw new PortalError("The service or area is no longer available.");
            let employeeId: string | null = null;
            if (staffCapacityEnabled()) {
              const [available] = (await db.execute<{ id: string }>(sql`${staffForWindow(target, booking.serviceZip ?? original.zip, booking.id, direct && user.role === "employee" ? user.id : undefined)} limit 1`)).rows;
              if (!available) throw new PortalError("No contractors are available for the requested window.");
              employeeId = available.id;
            } else {
              const [{ occupied }] = await db.select({ occupied: count() }).from(bookings)
                .where(and(eq(bookings.windowId, target.id), ne(bookings.status, "cancelled")));
              if (occupied >= target.capacity) throw new PortalError("The requested window is full.");
            }
            const [updated] = await db.update(bookings).set({
              windowId: target.id, employeeId, scheduleVersion: booking.scheduleVersion + 1, assignmentVersion: booking.assignmentVersion + 1,
            }).where(eq(bookings.id, booking.id)).returning();
            updatedSchedule = "\n\n" + appointmentScheduleLabel(target.startsAt);
            await queueCustomerReminders(tx, updated);
            if (await queueContractorAssignment(tx, updated)) assignmentToNotify = updated.id;
          } else {
            await db.update(bookings).set({ status: "cancelled" }).where(eq(bookings.id, booking.id));
          }
        }
        if (direct) {
          await db.update(changes).set({ status: "declined" }).where(and(eq(changes.bookingId, booking.id), eq(changes.status, "pending")));
          await queueNotification(tx, booking, "rescheduled/" + (booking.scheduleVersion + 1), "Tidy Rides rescheduled your appointment. " + (input.action === "reschedule" ? input.reason : "") + updatedSchedule);
        } else if (change.id) {
          await db.update(changes).set({ status: decision }).where(eq(changes.id, change.id));
          await queueNotification(tx, booking, "change/" + change.id, "Your " + (change.windowId ? "rescheduling" : "cancellation") + " request was " + decision + "." + updatedSchedule);
        }
        customerToNotify = booking.id;
        break;
      }
    }
  });
  const bookingToNotify = assignmentToNotify ?? customerToNotify;
  if (bookingToNotify) dispatchBookingNotifications(bookingToNotify, Boolean(assignmentToNotify));
  if (inviteToSend) {
    const sent = await deliverEmployeeInvitation(inviteToSend);
    return { message: sent ? "Password setup email sent." : "Contractor saved, but the setup email could not be sent. Use Send password setup email to retry.", warning: !sent };
  }
  return { message };
}

