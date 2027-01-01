import { listWindows } from "@/lib/booking/service";
import { appointmentTimeLabel } from "@/lib/booking/appointment-times";
import type { bookings, appointmentWindows } from "@/lib/db/schema";
import { OperationForm } from "./form";
import { Input, Select } from "./shared";
export async function StaffBookingChanges({ booking, window }: { booking: typeof bookings.$inferSelect; window: typeof appointmentWindows.$inferSelect }) {
  if (booking.status !== "confirmed" || booking.jobStep !== 0) return null;
  const alternatives = window.startsAt > new Date() && booking.paymentStatus !== "refunded" ? (await listWindows({ zip: booking.serviceZip ?? window.zip, serviceId: window.serviceId })).windows.filter(item => item.id !== window.id) : [];
  return <details className="rounded-lg border border-edge p-3">
    <summary className="cursor-pointer font-medium">Cancel or reschedule appointment</summary>
    <OperationForm operation="cancel" label="Cancel appointment" className="mt-3">
      <input type="hidden" name="bookingId" value={booking.id} />
      <Input name="reason" label="Reason shared with customer" maxLength={500} required />
    </OperationForm>
    {alternatives.length > 0 && <OperationForm operation="reschedule" label="Reschedule appointment" className="mt-4 border-t border-edge pt-4">
      <input type="hidden" name="bookingId" value={booking.id} />
      <p className="text-xs text-muted">The new time must be available for the assigned cleaner if you are rescheduling as a cleaner.</p>
      <Select label="New pickup time" name="windowId" required><option value="">Choose time</option>{alternatives.map(item => <option key={item.id} value={item.id}>{appointmentTimeLabel(item.startsAt)}</option>)}</Select>
      <Input name="reason" label="Reason shared with customer" maxLength={500} required />
    </OperationForm>}
  </details>;
}
