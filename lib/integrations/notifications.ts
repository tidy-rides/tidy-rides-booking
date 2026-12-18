import { and, asc, eq, gt, isNull, lte, or } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { isSmsPhoneNumber } from "@/lib/booking/phone";
import { pickupPhotoEvent } from "@/lib/booking/progress";
import { notifications, pickupPhotos } from "@/lib/db/operations";
import type { bookings } from "@/lib/db/schema";
import { DeliveryError, emailEnabled, sendEmail, sendSms, smsEnabled } from "./providers";

type Transaction = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];

export async function queueNotification(tx: Transaction, booking: typeof bookings.$inferSelect, event: string, message: string, availableAt?: Date, emailOnly = false) {
  const subject = "Tidy Rides booking update";
  const body = message + " Booking reference: " + booking.id + ".";
  const recipients: { channel: "email" | "sms"; recipient: string }[] = [];
  if (emailEnabled()) recipients.push({ channel: "email", recipient: booking.email });
  if (!emailOnly && smsEnabled() && booking.smsConsent && isSmsPhoneNumber(booking.phone)) {
    recipients.push({ channel: "sms", recipient: booking.phone });
  }
  if (recipients.length) await tx.insert(notifications).values(
    recipients.map((entry) => ({ ...entry, bookingId: booking.id, event, subject, body, availableAt })),
  ).onConflictDoNothing();
}

export async function deliverNotifications() {
  const db = getDb();
  const now = new Date();
  const jobs = await db.transaction(async (tx) => {
    const rows = await tx.select().from(notifications).where(and(
      isNull(notifications.deliveredAt), isNull(notifications.failedAt), lte(notifications.availableAt, now),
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
  await Promise.all(jobs.map(async (job) => {
    const lease = and(eq(notifications.id, job.id), eq(notifications.attempts, job.attempts), gt(notifications.leaseUntil, now));
    try {
      if (job.channel === "email") {
        let attachment;
        if (job.event === pickupPhotoEvent) {
          const [photo] = await db.select({ jpeg: pickupPhotos.jpeg }).from(pickupPhotos)
            .where(eq(pickupPhotos.bookingId, job.bookingId));
          if (!photo) throw new DeliveryError(false);
          attachment = { filename: "pickup-photo.jpg", content: photo.jpeg.toString("base64") };
        }
        await sendEmail(job.recipient, job.subject, job.body, "booking/" + job.id, attachment);
      } else await sendSms(job.recipient, job.body);
    } catch (error) {
      const retry = job.attempts < 5 && (error instanceof DeliveryError
        ? error.retryable && !error.ambiguous : job.channel === "email");
      console.warn("Notification provider request failed", {
        channel: job.channel, attempt: job.attempts, retry,
        status: error instanceof DeliveryError ? error.status : undefined,
        ambiguous: error instanceof DeliveryError ? error.ambiguous : true,
      });
      await db.update(notifications).set(retry ? {
        availableAt: new Date(Date.now() + 60_000 * 2 ** job.attempts), leaseUntil: null,
      } : { failedAt: new Date(), leaseUntil: null }).where(lease);
      return;
    }
    await db.update(notifications).set({ deliveredAt: new Date(), leaseUntil: null }).where(lease);
  }));
  return jobs.length;
}
