import { dropoffAt } from "@/lib/booking/appointment-times";
import { calendarDateTime } from "@/lib/booking/calendar-export";

export function BookingCalendarLinks({ bookingId, startsAt, endsAt }: { bookingId: string; startsAt: Date; endsAt: Date }) {
  const qs = new URLSearchParams({
    action: "TEMPLATE", text: "Tidy Rides pickup", dates: calendarDateTime(startsAt) + "/" + calendarDateTime(endsAt),
    details: "View the assigned job in your Tidy Rides employee portal.",
  });
  const dropoff = dropoffAt(startsAt);
  const dropoffQuery = new URLSearchParams({ action: "TEMPLATE", text: "Tidy Rides drop-off",
    dates: calendarDateTime(dropoff) + "/" + calendarDateTime(dropoff),
    details: "View the assigned job in your Tidy Rides employee portal." });
  return <details className="rounded-lg border border-edge p-3">
    <summary className="cursor-pointer font-semibold text-sm">Add to calendar</summary>
    <div className="mt-3 flex flex-wrap gap-3 text-sm font-semibold text-forest">
      <a href={"https://calendar.google.com/calendar/render?" + qs.toString()} target="_blank" rel="noopener noreferrer" className="underline">Google Calendar – pickup</a>
      <a href={"https://calendar.google.com/calendar/render?" + dropoffQuery.toString()} target="_blank" rel="noopener noreferrer" className="underline">Google Calendar – drop-off</a>
      <a href={"/api/employee/calendar/" + bookingId} className="underline">Apple Calendar / Outlook / other (.ics, both events)</a>
    </div>
  </details>;
}
