import { dropoffAt } from "@/lib/booking/appointment-times";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/lib/db";
import { appointmentWindows, bookings } from "@/lib/db/schema";
import { managementDigest, validManagementToken, managementLinkActive } from "@/lib/booking/manage-token";
import { DraftPaymentError, paymentMethods, stripePublishableKey, startAdminDraftPayment } from "@/lib/integrations/payments";
import { bookingPrivacyUrl } from "@/lib/booking/config";
import { appOrigin } from "@/lib/integrations/providers";

const reply = (data: object, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" } });
const input = z.discriminatedUnion("action", [
  z.object({ action: z.literal("view"), token: z.string().refine(validManagementToken) }),
  z.object({ action: z.literal("start"), token: z.string().refine(validManagementToken), termsAccepted: z.literal(true), termsVersion: z.string().min(1).max(64), termsUrl: z.url() }),
]);
export async function POST(request: Request) {
  if (!appOrigin() || request.headers.get("origin") !== appOrigin()) return reply({ error: "Invalid origin." }, 403);
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json") return reply({ error: "Send JSON." }, 415);
  const parsed = input.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return reply({ error: "Invalid payment link or request." }, 400);
  const data = parsed.data;
  try {
    if (data.action === "start") return reply(await startAdminDraftPayment(data.token, data.termsVersion, data.termsUrl));
    const [row] = await getDb().select({ booking: bookings, window: appointmentWindows }).from(bookings)
      .innerJoin(appointmentWindows, eq(bookings.windowId, appointmentWindows.id))
      .where(eq(bookings.managementDigest, managementDigest(data.token)));
    if (!row?.booking.adminCreated || row.booking.paymentMethod !== "card" || !managementLinkActive(dropoffAt(row.window.startsAt))) return reply({ error: "Invalid payment link." }, 404);
    const { booking, window } = row;
    const stripeKey = paymentMethods().card ? stripePublishableKey() : undefined;
    return reply({ reference: booking.id, status: booking.status, total: booking.total, currency: booking.currency, termsUrl: booking.termsUrl, termsVersion: booking.termsVersion, privacyUrl: bookingPrivacyUrl(),
      pickup: window.startsAt, dropoff: dropoffAt(window.startsAt), timeZone: process.env.BOOKING_TIME_ZONE || "UTC", stripeKey,
      canPay: booking.status === "awaiting_payment" && window.startsAt > new Date() && Boolean(stripeKey) && Boolean(booking.termsVersion) });
  } catch (error) {
    return reply({ error: error instanceof DraftPaymentError ? error.message : "Unable to prepare payment. Try again or contact Tidy Rides." }, error instanceof DraftPaymentError ? error.status : 503);
  }
}
