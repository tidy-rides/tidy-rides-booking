import Link from "next/link";
import { calendarMonth } from "./month-calendar";
import { JobCalendarDialog } from "./job-calendar-dialog";
import type { ReactNode } from "react";

type Event = { id: string; startsAt: Date; title: string; earnings?: string; muted: boolean; detail: ReactNode };
export function JobsCalendar({ calendar, events, base }: { calendar: ReturnType<typeof calendarMonth>; events: Event[]; base: string }) {
  const { month, today, nextMonth, monthValue, first, last, instant, zone } = calendar;
  const time = new Intl.DateTimeFormat("en-US", { timeZone: zone, hour: "numeric", minute: "2-digit", timeZoneName: "short" });
  const days = Array.from({ length: first.until(last).days }, (_, i) => first.add({ days: i }));
  const href = (day: typeof month) => base + "&month=" + monthValue(day);
  return <section className="grid gap-3">
    <div className="flex flex-wrap justify-between gap-2">
      <h3 className="text-lg font-semibold">{month.toLocaleString("en-US", { month: "long", year: "numeric" })}</h3>
      <nav className="flex gap-3 text-sm font-medium underline">
        <Link href={href(month.subtract({ months: 1 }))}>Previous</Link><Link href={href(today)}>Today</Link><Link href={href(nextMonth)}>Next</Link>
      </nav>
    </div>
    <p className="text-sm text-muted">Pacific Time · Select a job for details. Grey jobs are past, completed, cancelled or refunded.</p>
    <div className="overflow-x-auto rounded-lg border border-edge">
      <table className="w-full min-w-[38rem] table-fixed text-left">
        <thead className="bg-cream"><tr>{["Sun","Mon","Tue","Wed","Thu","Fri","Sat"].map(day => <th key={day} className="p-2 text-xs">{day}</th>)}</tr></thead>
        <tbody>{Array.from({ length: days.length / 7 }, (_, week) => <tr key={week}>{days.slice(week * 7, week * 7 + 7).map(day => {
          const start = instant(day), end = instant(day.add({ days: 1 }));
          return <td key={day.toString()} className={"h-24 border border-edge p-1 align-top " + (day.month !== month.month ? "bg-cream/60" : "")}>
            <time dateTime={day.toString()} className={"block p-1 text-xs " + (day.equals(today) ? "font-bold underline" : "")}>{day.day}</time>
            <div className="grid gap-1">{events.filter(event => event.startsAt >= start && event.startsAt < end).map(event => <JobCalendarDialog key={event.id} title={time.format(event.startsAt) + " · " + event.title} earnings={event.earnings} muted={event.muted}>{event.detail}</JobCalendarDialog>)}</div>
          </td>;
        })}</tr>)}</tbody>
      </table>
    </div>
    {!events.length && <p className="text-sm text-muted">No bookings in this month.</p>}
  </section>;
}
