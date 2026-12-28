import type { ReactNode } from "react";
import { Temporal } from "@js-temporal/polyfill";
import { bookingConfig } from "@/lib/booking/config";
import { rangeLabel } from "./shared";

export type CalendarEvent = { id: string; startsAt: Date; endsAt: Date; title: string; detail: ReactNode; unavailable?: boolean };

export function calendarMonth(value?: string) {
  const zone = bookingConfig()?.timeZone ?? "UTC";
  const today = Temporal.Now.plainDateISO(zone);
  const month = value && /^20\d{2}-(0[1-9]|1[0-2])$/.test(value)
    ? Temporal.PlainDate.from(value + "-01") : today.with({ day: 1 });
  const first = month.subtract({ days: month.dayOfWeek % 7 });
  const nextMonth = month.add({ months: 1 });
  const last = nextMonth.add({ days: (7 - nextMonth.dayOfWeek % 7) % 7 });
  const instant = (day: Temporal.PlainDate) => new Date(day.toZonedDateTime(zone).epochMilliseconds);
  const from = instant(first);
  const to = instant(last);
  const monthValue = (day: Temporal.PlainDate) => day.toString().slice(0, 7);
  return { zone, today, month, first, nextMonth, last, instant, from, to, monthValue };
}

export function MonthCalendar({ calendar, events }: { calendar: ReturnType<typeof calendarMonth>; events: CalendarEvent[] }) {
  const { zone, today, month, first, last, instant } = calendar;
  const shortTime = new Intl.DateTimeFormat("en-US", { timeZone: zone, hour: "numeric", minute: "2-digit" });
  const shownDays = Array.from({ length: first.until(last).days }, (_, index) => first.add({ days: index }));
  return <div className="overflow-x-auto rounded-lg border border-edge">
        <table className="w-full min-w-[45rem] table-fixed border-collapse text-left">
          <thead className="bg-cream"><tr>{["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((day) =>
            <th key={day} scope="col" className="px-2 py-2 text-xs font-semibold text-muted">{day}</th>)}</tr></thead>
          <tbody>{Array.from({ length: shownDays.length / 7 }, (_, week) => <tr key={week}>
            {shownDays.slice(week * 7, week * 7 + 7).map((day) => {
              const dayStart = instant(day);
              const dayEnd = instant(day.add({ days: 1 }));
              const scheduled = events.filter((event) => event.startsAt < dayEnd && event.endsAt > dayStart);
              return <td key={day.toString()} className={"h-24 border border-edge p-1.5 align-top " + (day.month === month.month ? "" : "bg-cream/60")}>
                <time dateTime={day.toString()} aria-current={day.equals(today) ? "date" : undefined}
                  className={"inline-flex size-7 items-center justify-center rounded-full text-xs font-semibold " +
                    (day.equals(today) ? "bg-ink text-white" : "text-muted")}>{day.day}</time>
                <div className="mt-1 grid gap-1">{scheduled.map((event) => <details key={event.id} className={"rounded-md border text-xs " + (event.unavailable ? "border-red-200 bg-red-50 text-red-900" : "border-edge bg-cream")}>
                  <summary className="cursor-pointer px-1.5 py-1.5">
                    <span className="font-semibold">{event.unavailable ? "Unavailable" : event.startsAt < dayStart ? "Continues" : shortTime.format(event.startsAt)}</span>
                    <span className="block break-all">{event.title}</span>
                  </summary>
                  <div className="border-t border-edge bg-white p-1.5">
                    <p className="mb-1">{rangeLabel(event.startsAt, event.endsAt)}</p>
                    {event.detail}
                  </div>
                </details>)}</div>
              </td>;
            })}
          </tr>)}</tbody>
        </table>
      </div>;
}
