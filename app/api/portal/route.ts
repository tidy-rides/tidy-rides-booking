import { dropoffAt } from "@/lib/booking/appointment-times";
import { z } from "zod";
import { currentUser } from "@/lib/auth/session";
import { appOrigin } from "@/lib/integrations/providers";
import { applyOperation, portalBookings, PortalError } from "@/lib/portal/operations";

const privateHeaders = { "Cache-Control": "private, no-store" };

export async function GET(request: Request) {
  const user = await currentUser();
  if (!user) return Response.json({ error: "Sign in to continue." }, { status: 401, headers: privateHeaders });
  const page = z.coerce.number().int().min(1).max(100000).safeParse(new URL(request.url).searchParams.get("page") ?? 1);
  if (!page.success) return Response.json({ error: "Invalid page." }, { status: 400, headers: privateHeaders });
  const rows = await portalBookings(user, 50, (page.data - 1) * 50);
  return Response.json(rows.map(({ booking, window }) => ({
    id: booking.id, status: booking.status, jobStep: booking.jobStep, startsAt: window.startsAt, endsAt: dropoffAt(window.startsAt), pickup: window.startsAt, dropoff: dropoffAt(window.startsAt), pickupSlotEndsAt: window.endsAt,
    lines: booking.lines,
    ...(user.role !== "employee" ? { total: booking.total, promoCode: booking.promoCode, promoKind: booking.promoKind, promoValue: booking.promoValue, discountAmount: booking.discountAmount, currency: booking.currency, paymentMethod: booking.paymentMethod, paymentStatus: booking.paymentStatus, paidAt: booking.paidAt, refundedAmount: booking.refundedAmount } : {}),
    ...(user.role !== "customer" ? { name: booking.name, address: booking.address, zip: booking.serviceZip ?? window.zip, phone: booking.phone, notes: booking.notes } : {}),
  })), { headers: privateHeaders });
}

export async function POST(request: Request) {
  if (!appOrigin() || request.headers.get("origin") !== appOrigin()) {
    return Response.json({ error: "Invalid request origin." }, { status: 403, headers: privateHeaders });
  }
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json") {
    return Response.json({ error: "Send JSON." }, { status: 415, headers: privateHeaders });
  }
  const user = await currentUser();
  if (!user) return Response.json({ error: "Sign in to continue." }, { status: 401, headers: privateHeaders });
  try {
    const result = await applyOperation(user, await request.json().catch(() => null));
    return Response.json({ ok: true, ...result }, { headers: privateHeaders });
  } catch (error) {
    return Response.json({ error: error instanceof PortalError ? error.message : "Unable to save changes." },
      { status: error instanceof PortalError ? error.status : 500, headers: privateHeaders });
  }
}

