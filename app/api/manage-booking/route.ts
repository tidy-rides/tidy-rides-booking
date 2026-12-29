import { dropoffAt } from "@/lib/booking/appointment-times";
import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/lib/db";
import { appointmentWindows, bookings } from "@/lib/db/schema";
import { changes } from "@/lib/db/operations";
import { listWindows } from "@/lib/booking/service";
import { managementDigest, managementLinkActive, validManagementToken } from "@/lib/booking/manage-token";
import { PortalError, requestBookingLinkChange } from "@/lib/portal/operations";
import { appOrigin } from "@/lib/integrations/providers";

const response = (data: object, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" } });
const requestSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("view"), token: z.string().refine(validManagementToken) }),
  z.object({ action: z.literal("change"), token: z.string().refine(validManagementToken), windowId: z.string(), reason: z.string().max(500) }),
]);

export async function POST(request: Request) {
  if (!appOrigin() || request.headers.get("origin") !== appOrigin()) return response({ error: "Invalid request origin." }, 403);
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json") return response({ error: "Send JSON." }, 415);
  const parsed = requestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return response({ error: "Invalid booking link or request." }, 400);
  const data = parsed.data;
  try {
    if (data.action === "change") await requestBookingLinkChange(data.token, data);
    const db = getDb();
    const [row] = await db.select({ booking: bookings, window: appointmentWindows }).from(bookings)
      .innerJoin(appointmentWindows, eq(bookings.windowId, appointmentWindows.id))
      .where(eq(bookings.managementDigest, managementDigest(data.token)));
    if (!row || !managementLinkActive(dropoffAt(row.window.startsAt))) return response({ error: "This booking link is invalid or has expired." }, 404);
    const { booking, window } = row;
    const requests = await db.select({ status: changes.status, windowId: changes.windowId, createdAt: changes.createdAt }).from(changes)
      .where(eq(changes.bookingId, booking.id)).orderBy(desc(changes.createdAt)).limit(10);
    const canChange = booking.status === "confirmed" && window.startsAt > new Date() && !requests.some((item) => item.status === "pending");
    const alternatives = canChange ? (await listWindows({ zip: booking.serviceZip ?? window.zip, serviceId: window.serviceId })).windows.filter((item) => item.id !== window.id) : [];
    // Deliberately omit contact, address, payment, employee, and other account information.
    return response({ reference: booking.id, status: booking.status, pickup: window.startsAt, dropoff: dropoffAt(window.startsAt),
      timeZone: process.env.BOOKING_TIME_ZONE || "UTC", canChange, alternatives, requests });
  } catch (error) {
    return response({ error: error instanceof PortalError ? error.message : "Unable to load or change the booking. Try again." }, error instanceof PortalError ? error.status : 500);
  }
}
