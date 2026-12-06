import Link from "next/link";
import { and, asc, eq, gt, lt } from "drizzle-orm";
import { requireRole } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { shifts } from "@/lib/db/operations";
import { portalBookings } from "@/lib/portal/operations";
import { BookingCard, ProgressForm } from "@/components/portal/booking";
import { calendarMonth, MonthCalendar } from "@/components/portal/month-calendar";
import { OperationForm } from "@/components/portal/form";
import { DateFields, Panel, Pagination, Portal, pageNumber, rangeLabel } from "@/components/portal/shared";

export default async function Page({ searchParams }: { searchParams: Promise<{ page?: string; month?: string; shift?: string }> }) {
  const user = await requireRole("employee");
  const query = await searchParams;
  const page = pageNumber(query.page);
  const calendar = calendarMonth(query.month);
  const { month, monthValue, today, nextMonth, from, to, zone } = calendar;
  const now = new Date();
  const href = (monthParam: string, shift?: string) => "/employee?" + new URLSearchParams({
    month: monthParam, ...(page > 1 ? { page: String(page) } : {}), ...(shift ? { shift } : {}),
  }) + "#upcoming-shifts";
  const [schedule, jobs] = await Promise.all([
    getDb().select().from(shifts).where(and(eq(shifts.employeeId, user.id), gt(shifts.endsAt, now), gt(shifts.endsAt, from), lt(shifts.startsAt, to)))
      .orderBy(asc(shifts.startsAt)),
    portalBookings(user, 21, (page - 1) * 20),
  ]);
  const selected = schedule.find((shift) => shift.id === query.shift && shift.startsAt > now);
  return <Portal title="Employee portal" email={user.email}>
    <Panel title="Upcoming shifts" id="upcoming-shifts">
      <p className="mb-3 text-sm text-muted">Add or adjust your availability in {zone}. Existing jobs must stay covered.</p>
      <details className="mb-4 rounded-lg border border-edge p-3">
        <summary className="cursor-pointer font-medium">Add availability</summary>
        <OperationForm operation="add-availability" label="Add shift" className="mt-3"><DateFields /></OperationForm>
      </details>
      {selected && <div className="mb-4 grid gap-3 rounded-lg border border-edge p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold">Edit availability</h3>
          <Link href={href(monthValue(month))} className="text-sm underline">Close editor</Link>
        </div>
        <p className="text-sm text-muted">{rangeLabel(selected.startsAt, selected.endsAt)}</p>
        <OperationForm key={selected.id} operation="update-shift" label="Save availability">
          <input type="hidden" name="id" value={selected.id} /><DateFields shift={selected} />
        </OperationForm>
        <OperationForm operation="withdraw-shift" label="Remove availability">
          <input type="hidden" name="id" value={selected.id} />
        </OperationForm>
      </div>}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-lg font-semibold">{month.toLocaleString("en-US", { month: "long", year: "numeric" })}</h3>
        <nav aria-label="Shift calendar month" className="flex gap-3 text-sm font-medium underline underline-offset-4">
          {month.year > 2000 || month.month > 1 ? <Link href={href(monthValue(month.subtract({ months: 1 })))}>Previous</Link> : null}
          <Link href={href(monthValue(today))}>Today</Link>
          {month.year < 2099 || month.month < 12 ? <Link href={href(monthValue(nextMonth))}>Next</Link> : null}
        </nav>
      </div>
      {!schedule.length && <p className="mb-3 text-sm text-muted">No upcoming shifts in this view.</p>}
      <MonthCalendar calendar={calendar} events={schedule.map((shift) => ({
        ...shift, title: "Available", detail: shift.startsAt > now
          ? <Link href={href(monthValue(month), shift.id)} className="font-semibold underline">Edit availability</Link> : null,
      }))} />
    </Panel>
    <Panel title="Assigned jobs">
      {!jobs.length && <p className="text-muted">No jobs on this page.</p>}
      {jobs.slice(0, 20).map(({ booking, window }) => <BookingCard key={booking.id} booking={booking} window={window} showContact>
        <ProgressForm id={booking.id} status={booking.status} />
      </BookingCard>)}
      <Pagination page={page} next={jobs.length > 20} href={"?month=" + monthValue(month)} />
    </Panel>
  </Portal>;
}
