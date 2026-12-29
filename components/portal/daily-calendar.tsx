import { and, eq, gte, lt, ne } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { appointmentWindows, bookings } from "@/lib/db/schema";
import { dailyAvailability } from "@/lib/db/operations";
import { calendarAvailability } from "@/lib/booking/availability";
import { hourlyWindow, hours, hoursFromMask } from "@/lib/booking/daily-schedule";
import { DailyAvailabilityDialog } from "./daily-availability-dialog";
import type { calendarMonth } from "./month-calendar";

export async function DailyCalendar({ calendar, employeeId, admin = false }: {
  calendar: ReturnType<typeof calendarMonth>; employeeId: string; admin?: boolean;
}) {
  const { first, last, today, month, zone, from, to } = calendar;
  const db = getDb();
  const [intervals, overrides, assigned] = await Promise.all([
    calendarAvailability(from, to, employeeId),
    db.select().from(dailyAvailability).where(and(eq(dailyAvailability.employeeId, employeeId),
      gte(dailyAvailability.day, first.toString()), lt(dailyAvailability.day, last.toString()))),
    db.select({ startsAt: appointmentWindows.startsAt }).from(bookings)
      .innerJoin(appointmentWindows, eq(bookings.windowId, appointmentWindows.id)).where(and(eq(bookings.employeeId, employeeId),
        ne(bookings.status, "cancelled"), gte(appointmentWindows.startsAt, from), lt(appointmentWindows.startsAt, to))),
  ]);
  const counts = new Map<string, number>();
  const dateFormat = new Intl.DateTimeFormat("sv-SE", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" });
  for (const { startsAt } of assigned) {
    const day = dateFormat.format(startsAt);
    counts.set(day, (counts.get(day) ?? 0) + 1);
  }
  const byDay = new Map(overrides.map((entry) => [entry.day, entry]));
  const days = Array.from({ length: first.until(last).days }, (_, i) => first.add({ days: i }));
  const ordered = intervals.sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
  const covers = (startsAt: Date, endsAt: Date) => {
    let covered = startsAt.getTime();
    for (const interval of ordered) {
      if (interval.startsAt.getTime() > covered) break;
      covered = Math.max(covered, interval.endsAt.getTime());
      if (covered >= endsAt.getTime()) return true;
    }
    return false;
  };
  return <div className="grid grid-cols-7 gap-1 sm:gap-2">
    {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((day) => <span key={day} className="py-2 text-center text-xs font-semibold text-muted">{day}</span>)}
    {days.map((date) => {
      const day = date.toString();
      const override = byDay.get(day);
      const selectedHours = override ? hoursFromMask(override.hourMask) : hours.filter((hour) => {
        const range = hourlyWindow(day, hour, zone);
        return covers(range.startsAt, range.endsAt);
      });
      return <DailyAvailabilityDialog key={day}
        day={day} dayNumber={date.day} zone={zone} selectedHours={selectedHours} maxBookings={override?.maxBookings ?? null}
        booked={counts.get(day) ?? 0} isToday={date.equals(today)} editable={day >= today.toString()} outsideMonth={date.month !== month.month}
        employeeId={admin ? employeeId : undefined} />;
    })}
  </div>;
}
