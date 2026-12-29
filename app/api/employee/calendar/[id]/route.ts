import { dropoffAt } from "@/lib/booking/appointment-times";
import { and, eq, notInArray } from "drizzle-orm";
import { z } from "zod";
import { currentUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { appointmentWindows, bookings } from "@/lib/db/schema";
import { appointmentIcs } from "@/lib/booking/calendar-export";

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  const headers = { "Cache-Control": "private, no-store" };
  if (!user || user.role !== "employee") return new Response("Access denied.", { status: 403, headers });
  const parsed = z.uuid().safeParse((await params).id);
  if (!parsed.success) return new Response("Not found.", { status: 404, headers });
  const [row] = await getDb().select({ startsAt: appointmentWindows.startsAt, endsAt: appointmentWindows.endsAt })
    .from(bookings).innerJoin(appointmentWindows, eq(appointmentWindows.id, bookings.windowId)).where(and(
      eq(bookings.id, parsed.data), eq(bookings.employeeId, user.id), notInArray(bookings.status, ["cancelled", "awaiting_payment"])));
  if (!row) return new Response("Not found.", { status: 404, headers });
  return new Response(appointmentIcs(parsed.data, row.startsAt, row.endsAt, dropoffAt(row.startsAt)), {
    headers: { ...headers, "Content-Type": "text/calendar; charset=utf-8", "Content-Disposition": 'attachment; filename="tidy-rides-appointment.ics"' },
  });
}
