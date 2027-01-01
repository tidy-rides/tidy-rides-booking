import { appointmentTimeLabel } from "@/lib/booking/appointment-times";
import { desc, inArray } from "drizzle-orm";
import { requireRole } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { changes } from "@/lib/db/operations";
import { listWindows } from "@/lib/booking/service";
import { portalBookings } from "@/lib/portal/operations";
import { BookingCard } from "@/components/portal/booking";
import { OperationForm } from "@/components/portal/form";
import { Panel, Pagination, Portal, Input, Select, displayStatus, pageNumber } from "@/components/portal/shared";

export default async function Page({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const user = await requireRole("customer");
  const page = pageNumber((await searchParams).page);
  const rows = await portalBookings(user, 11, (page - 1) * 10);
  const shown = rows.slice(0, 10);
  const requests = shown.length ? await getDb().select().from(changes)
    .where(inArray(changes.bookingId, shown.map(({ booking }) => booking.id))).orderBy(desc(changes.createdAt)) : [];
  const cards = await Promise.all(shown.map(async ({ booking, window }) => {
    const pending = requests.some((request) => request.bookingId === booking.id && request.status === "pending");
    const canChange = booking.status === "confirmed" && booking.jobStep === 0 && booking.paymentStatus !== "refunded" && window.startsAt > new Date() && !pending;
    const alternatives = canChange ? (await listWindows({ zip: booking.serviceZip ?? window.zip, serviceId: window.serviceId })).windows.filter((item) => item.id !== window.id) : [];
    return <BookingCard key={booking.id} booking={booking} window={window} showPayment showPhotos>
      {requests.filter((request) => request.bookingId === booking.id).map((request) => <p key={request.id} className="text-sm">
        {request.windowId ? "Reschedule" : "Cancellation"} request · {displayStatus(request.status)}
      </p>)}
      {booking.nextCleaningAt && <p className="text-sm">Suggested next cleaning on {booking.nextCleaningAt.toLocaleDateString("en", { timeZone: "America/Los_Angeles" })}. <a href="/book" className="underline">Book again</a>.</p>}
      {canChange && <details className="rounded-lg border border-edge p-3">
        <summary className="cursor-pointer font-medium">Request a booking change</summary>
        <OperationForm operation="change" label="Send request" className="mt-3">
          <input type="hidden" name="bookingId" value={booking.id} />
          <Select label="Requested change" name="windowId">
            <option value="">Cancel appointment</option>
            {alternatives.map((item) => <option value={item.id} key={item.id}>Move pickup to {appointmentTimeLabel(item.startsAt)}</option>)}
          </Select>
          <Input name="reason" label="Reason" required maxLength={500} />
        </OperationForm>
      </details>}
    </BookingCard>;
  }));
  return <Portal title="My bookings" email={user.email}>
    <Panel title="Appointments and payments">
      {!cards.length && <p className="text-muted">No bookings on this page. <a href="/book" className="underline">Book a cleaning</a>.</p>}
      {cards}
      <Pagination page={page} next={rows.length > 10} />
    </Panel>
  </Portal>;
}
