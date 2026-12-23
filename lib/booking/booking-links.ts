import { eq, and } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { bookingLinkTokens, notifications } from "@/lib/db/operations";
import { bookings } from "@/lib/db/schema";
import { managementDigest, newManagementToken } from "./manage-token";

type Transaction = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];
// Caller must own the booking row lock or have just inserted it.
export async function ensureBookingLink(tx: Transaction, booking: typeof bookings.$inferSelect) {
  const [saved] = await tx.select().from(bookingLinkTokens).where(eq(bookingLinkTokens.bookingId, booking.id));
  if (saved) return saved.token;
  // Recover the original capability from previously queued confirmations, if available.
  const rows = await tx.select({ body: notifications.body }).from(notifications)
    .where(and(eq(notifications.bookingId, booking.id), eq(notifications.event, "confirmed")));
  const recovered = rows.map(({ body }) => body.match(/\/manage-booking#([A-Za-z0-9_-]{43})/)?.[1])
    .find((token) => token && managementDigest(token) === booking.managementDigest);
  const token = recovered ?? newManagementToken();
  if (!recovered) await tx.update(bookings).set({ managementDigest: managementDigest(token) }).where(eq(bookings.id, booking.id));
  await tx.insert(bookingLinkTokens).values({ bookingId: booking.id, token });
  return token;
}
