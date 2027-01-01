import { dropoffAt, appointmentScheduleLabel } from "@/lib/booking/appointment-times";
import { and, asc, eq, gt, isNull, isNotNull, lte, or } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { isSmsPhoneNumber } from "@/lib/booking/phone";
import { pickupPhotoEvent } from "@/lib/booking/progress";
import { notifications, pickupPhotos, employeePushSubscriptions } from "@/lib/db/operations";
import { appointmentWindows, bookings, users } from "@/lib/db/schema";
import { after } from "next/server";
import { ensureBookingLink } from "@/lib/booking/booking-links";
import { confirmationMessage, morningMessage, hourMessage, pickupMorning, pickupHour, progressMessage, reviewAfternoon, reviewMessage } from "@/lib/booking/customer-messages";
import { pushPublicKey, sendAssignmentPush } from "./push";
import { appOrigin, DeliveryError, emailEnabled, sendEmail, sendSms, smsEnabled } from "./providers";

type Transaction = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];

export async function queueNotification(tx: Transaction, booking: typeof bookings.$inferSelect, event: string, message: string, availableAt?: Date, emailOnly = false) {
  const subject = "Tidy Rides booking update";
  const body = message + " Booking reference: " + booking.id + ".";
  return queueCustomerMessage(tx, booking, event, { subject, body }, availableAt, emailOnly);
}

async function queueCustomerMessage(tx: Transaction, booking: typeof bookings.$inferSelect, event: string, message: { subject: string; body: string }, availableAt?: Date, emailOnly = false) {
  const recipients: { channel: "email" | "sms"; recipient: string }[] = [];
  if (emailEnabled()) recipients.push({ channel: "email", recipient: booking.email });
  if (!emailOnly && smsEnabled() && booking.smsConsent && isSmsPhoneNumber(booking.phone)) {
    recipients.push({ channel: "sms", recipient: booking.phone });
  }
  if (recipients.length) await tx.insert(notifications).values(
    recipients.map((entry) => ({ ...entry, bookingId: booking.id, event, ...message, availableAt })),
  ).onConflictDoNothing();
}

async function appointment(tx: Transaction, booking: typeof bookings.$inferSelect) {
  const [window] = await tx.select().from(appointmentWindows).where(eq(appointmentWindows.id, booking.windowId));
  return window;
}
async function contractorName(tx: Transaction, employeeId: string | null) {
  if (!employeeId) return null;
  const [employee] = await tx.select({ name: users.contractorDisplayName }).from(users)
    .where(and(eq(users.id, employeeId), eq(users.active, true), eq(users.role, "employee")));
  return employee?.name ?? null;
}

export async function queueCustomerReminders(tx: Transaction, booking: typeof bookings.$inferSelect) {
  const window = await appointment(tx, booking);
  const now = new Date();
  const morning = pickupMorning(window.startsAt);
  const oneHour = pickupHour(window.startsAt);
  // Never send reminders for times already elapsed (e.g. last-minute bookings).
  if (morning > now && morning.getTime() < oneHour.getTime())
    await queueCustomerMessage(tx, booking, "reminder/morning/" + booking.scheduleVersion, morningMessage(window.startsAt), morning);
  if (oneHour > now)
    await queueCustomerMessage(tx, booking, "reminder/hour/" + booking.scheduleVersion, hourMessage(), oneHour);
}

export async function queueCustomerConfirmation(tx: Transaction, booking: typeof bookings.$inferSelect) {
  const window = await appointment(tx, booking);
  const origin = appOrigin();
  const token = await ensureBookingLink(tx, booking);
  const link = origin ? origin + "/manage-booking#" + token : undefined;
  await queueCustomerMessage(tx, booking, "confirmed", confirmationMessage(window.startsAt, dropoffAt(window.startsAt), link));
  await queueCustomerReminders(tx, booking);
}
export async function queueCustomerProgress(tx: Transaction, booking: typeof bookings.$inferSelect, step: number) {
  if (![1, 3, 6, 7].includes(step)) return;
  const window = await appointment(tx, booking);
  const name = await contractorName(tx, booking.employeeId);
  const message = progressMessage(step, name, dropoffAt(window.startsAt), new Date());
  if (message) await queueCustomerMessage(tx, booking, "job-step/" + step, message);
  if (step === 7 && booking.completedAt)
    await queueCustomerMessage(tx, booking, "review_request", reviewMessage(), reviewAfternoon(booking.completedAt));
}

// A distinct version is assigned to every new contractor assignment/reschedule.
export async function queueContractorAssignment(tx: Transaction, booking: typeof bookings.$inferSelect) {
  if (!booking.employeeId || booking.status !== "confirmed") return false;
  const origin = appOrigin();
  if (!origin) return false;
  const [employee] = await tx.select().from(users).where(and(
    eq(users.id, booking.employeeId), eq(users.role, "employee"), eq(users.active, true),
  ));
  if (!employee) return false;
  const subject = "New Tidy Rides assignment";
  const window = await appointment(tx, booking);
  const body = "You have an assigned Tidy Rides booking.\n\n" + appointmentScheduleLabel(window.startsAt) + "\n\nView your job details: " + origin + "/employee?module=jobs";
  const event = "contractor-assigned/" + booking.assignmentVersion;
  const common = { bookingId: booking.id, contractorId: employee.id, assignmentVersion: booking.assignmentVersion, subject, body };
  const rows: (typeof notifications.$inferInsert)[] = [];
  if (emailEnabled()) rows.push({ ...common, channel: "email", recipient: employee.email, event });
  if (smsEnabled() && employee.contractorSmsConsent && employee.contractorPhone && isSmsPhoneNumber(employee.contractorPhone)) {
    rows.push({ ...common, channel: "sms", recipient: employee.contractorPhone, event });
  }
  if (pushPublicKey()) {
    const devices = await tx.select({ id: employeePushSubscriptions.id }).from(employeePushSubscriptions)
      .where(eq(employeePushSubscriptions.employeeId, employee.id));
    for (const device of devices) rows.push({ ...common, channel: "push", recipient: device.id, event: event + "/" + device.id });
  }
  if (rows.length) await tx.insert(notifications).values(rows).onConflictDoNothing();
  return rows.length > 0;
}

// Best-effort post-response delivery. The durable outbox and scheduled worker
// remain the fallback if the function is stopped or a provider is unavailable.
export function dispatchBookingNotifications(bookingId: string, contractorQueued = false) {
  const includeCustomer = process.env.CUSTOMER_NOTIFICATION_IMMEDIATE_DELIVERY !== "false";
  if (!includeCustomer && !contractorQueued) return;
  after(async () => {
    try { await deliverNotifications(bookingId, includeCustomer ? "all" : "contractor"); }
    catch { console.warn("Booking notification dispatch deferred to scheduled worker"); }
  });
}

export async function deliverNotifications(bookingId?: string, audience: "all" | "contractor" = "all") {
  const db = getDb();
  const now = new Date();
  const jobs = await db.transaction(async (tx) => {
    const rows = await tx.select().from(notifications).where(and(
      isNull(notifications.deliveredAt), isNull(notifications.failedAt), lte(notifications.availableAt, now),
      bookingId ? eq(notifications.bookingId, bookingId) : undefined,
      audience === "contractor" ? isNotNull(notifications.contractorId) : undefined,
      or(isNull(notifications.leaseUntil), lte(notifications.leaseUntil, now)),
    )).orderBy(asc(notifications.availableAt)).limit(5).for("update", { skipLocked: true });
    const claimed = [];
    for (const job of rows) {
      if (job.channel === "sms" && job.leaseUntil) {
        await tx.update(notifications).set({ failedAt: now, leaseUntil: null }).where(eq(notifications.id, job.id));
        continue;
      }
      const [updated] = await tx.update(notifications).set({
        attempts: job.attempts + 1, leaseUntil: new Date(now.getTime() + 90_000),
      }).where(eq(notifications.id, job.id)).returning();
      claimed.push(updated);
    }
    return claimed;
  });
  for (const job of jobs) {
    const lease = and(eq(notifications.id, job.id), eq(notifications.attempts, job.attempts), gt(notifications.leaseUntil, now));
    let providerStarted = false;
    try {
      let message = { subject: job.subject, body: job.body };
      if (!job.contractorId) {
        const [current] = await db.select({ booking: bookings, window: appointmentWindows }).from(bookings)
          .innerJoin(appointmentWindows, eq(bookings.windowId, appointmentWindows.id)).where(eq(bookings.id, job.bookingId));
        const suppress = async () => db.update(notifications).set({ failedAt: new Date(), leaseUntil: null }).where(lease);
        if (!current || (job.channel === "sms" && (!current.booking.smsConsent || current.booking.phone !== job.recipient)) ||
            (job.channel === "email" && current.booking.email !== job.recipient)) { await suppress(); continue; }
        if (job.event === "confirmed" && job.attempts === 1) {
          const link = job.body.match(/https?:\/\/[^\s]+\/manage-booking#[A-Za-z0-9_-]{43}/)?.[0];
          message = confirmationMessage(current.window.startsAt, dropoffAt(current.window.startsAt), link);
        }
        if (job.event === "job-step/3" && job.attempts === 1) {
          message = progressMessage(3, null, dropoffAt(current.window.startsAt), new Date()) ?? message;
        }
        if (current.booking.paymentStatus === "refunded" && (job.event.startsWith("reminder/") || job.event === "review_request" || job.event === "confirmed")) { await suppress(); continue; }
        if (job.event.startsWith("reminder/")) {
          const [, kind, version] = job.event.split("/");
          const window = current.window;
          const now = Date.now();
          // A delayed morning reminder must not overlap the one-hour reminder.
          const deadline = kind === "morning" ? pickupHour(window.startsAt).getTime() : window.startsAt.getTime();
          if (current.booking.status !== "confirmed" || current.booking.jobStep !== 0 ||
              String(current.booking.scheduleVersion) !== version || now >= deadline) { await suppress(); continue; }
          if (kind === "hour" && job.attempts === 1) {
            // Resolve provider at delivery, not when the booking was made.
            const [employee] = current.booking.employeeId ? await db.select({ name: users.contractorDisplayName }).from(users)
              .where(and(eq(users.id, current.booking.employeeId), eq(users.active, true), eq(users.role, "employee"))): [];
            message = hourMessage(employee?.name);
          }
        } else if ((job.event === "confirmed" && current.booking.status === "cancelled") ||
            (job.event === "job-step/1" && current.booking.jobStep >= 2) ||
            (job.event === "job-step/6" && current.booking.jobStep >= 7) ||
            (job.event === "review_request" && current.booking.status !== "completed")) {
          await suppress(); continue;
        }
      }
      if (job.contractorId) {
        const [current] = await db.select({ booking: bookings, employee: users }).from(bookings)
          .innerJoin(users, eq(users.id, bookings.employeeId)).where(and(
            eq(bookings.id, job.bookingId), eq(bookings.employeeId, job.contractorId),
            eq(users.role, "employee"), eq(users.active, true),
          ));
        if (!current || current.booking.assignmentVersion !== job.assignmentVersion ||
            !["confirmed", "in_progress"].includes(current.booking.status) ||
            (job.channel === "email" && current.employee.email !== job.recipient) ||
            (job.channel === "sms" && (!current.employee.contractorSmsConsent || current.employee.contractorPhone !== job.recipient))) {
          // A reassignment, cancellation, contact change or opt-out makes this job stale.
          await db.update(notifications).set({ failedAt: new Date(), leaseUntil: null }).where(lease);
          continue;
        }
      }
      // Preserve the exact resolved provider payload for safe idempotent retries.
      if (message.subject !== job.subject || message.body !== job.body) {
        await db.update(notifications).set(message).where(lease);
      }
      if (job.channel === "push") {
        if (!job.contractorId) throw new DeliveryError(false);
        const [device] = await db.select().from(employeePushSubscriptions).where(and(
          eq(employeePushSubscriptions.id, job.recipient), eq(employeePushSubscriptions.employeeId, job.contractorId),
        ));
        if (!device) throw new DeliveryError(false);
        try {
          providerStarted = true;
          await sendAssignmentPush({ endpoint: device.endpoint, keys: { p256dh: device.p256dh, auth: device.auth } }, job.id);
        } catch (error) {
          if (error instanceof DeliveryError && [404, 410].includes(error.status ?? 0)) {
            await db.delete(employeePushSubscriptions).where(and(eq(employeePushSubscriptions.id, device.id),
              eq(employeePushSubscriptions.employeeId, device.employeeId), eq(employeePushSubscriptions.endpoint, device.endpoint),
              eq(employeePushSubscriptions.p256dh, device.p256dh), eq(employeePushSubscriptions.auth, device.auth)));
          }
          throw error;
        }
      } else if (job.channel === "email") {
        let attachment;
        if (job.event === pickupPhotoEvent) {
          const [photo] = await db.select({ jpeg: pickupPhotos.jpeg }).from(pickupPhotos)
            .where(eq(pickupPhotos.bookingId, job.bookingId));
          if (photo) attachment = { filename: "pickup-photo.jpg", content: photo.jpeg.toString("base64") };
        }
        providerStarted = true;
        await sendEmail(job.recipient, message.subject, message.body, "booking/" + job.id, attachment);
      } else {
        providerStarted = true;
        await sendSms(job.recipient, message.body);
      }
    } catch (error) {
      const retry = job.attempts < 5 && (error instanceof DeliveryError
        ? error.retryable && !error.ambiguous : job.channel !== "sms" || !providerStarted);
      console.warn("Notification provider request failed", {
        channel: job.channel, attempt: job.attempts, retry,
        status: error instanceof DeliveryError ? error.status : undefined,
        ambiguous: error instanceof DeliveryError ? error.ambiguous : true,
      });
      await db.update(notifications).set(retry ? {
        availableAt: new Date(Date.now() + 60_000 * 2 ** job.attempts), leaseUntil: null,
      } : { failedAt: new Date(), leaseUntil: null }).where(lease);
      continue;
    }
    await db.update(notifications).set({ deliveredAt: new Date(), leaseUntil: null }).where(lease);
  }
  return jobs.length;
}
