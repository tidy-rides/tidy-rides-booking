import Link from "next/link";
import { and, asc, eq, gt, lt } from "drizzle-orm";
import { requireRole } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { shifts } from "@/lib/db/operations";
import { portalBookings } from "@/lib/portal/operations";
import { BookingCard, ProgressForm } from "@/components/portal/booking";
import { calendarMonth, MonthCalendar } from "@/components/portal/month-calendar";
import { ModuleShell } from "@/components/portal/module-shell";
import { AvailabilityDialog } from "@/components/portal/availability-dialog";
import { Pagination, pageNumber } from "@/components/portal/shared";

const modules = [["availability", "Availability"], ["jobs", "Assigned Jobs"]] as const;
type Query = { module?: string; page?: string; month?: string };

export default async function Page({ searchParams }: { searchParams: Promise<Query> }) {
  const user = await requireRole("employee");
  const query = await searchParams;
  const selected = query.module === "jobs" ? "jobs" : "availability";
  return <ModuleShell selected={selected} email={user.email} modules={modules} base="/employee" label="Employee modules">
    {selected === "jobs" ? <AssignedJobs user={user} page={pageNumber(query.page)} />
      : <Availability employeeId={user.id} query={query} />}
  </ModuleShell>;
}

async function Availability({ employeeId, query }: { employeeId: string; query: Query }) {
  const calendar = calendarMonth(query.month);
  const { month, monthValue, today, nextMonth, from, to, zone } = calendar;
  const now = new Date();
  const href = (monthParam: string) => "/employee?month=" + monthParam + "#upcoming-shifts";
  const schedule = await getDb().select().from(shifts).where(and(
    eq(shifts.employeeId, employeeId), gt(shifts.endsAt, now), gt(shifts.endsAt, from), lt(shifts.startsAt, to),
  )).orderBy(asc(shifts.startsAt));
  return <section id="upcoming-shifts" aria-label="Upcoming shifts" className="min-w-0 rounded-xl border border-edge bg-white p-4 sm:p-6">
    <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm text-muted">Existing jobs must stay covered when you change a shift.</p>
      <AvailabilityDialog zone={zone} today={today.toString()} />
    </div>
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
        ? <AvailabilityDialog zone={zone} today={today.toString()} shift={shift} /> : null,
    }))} />
  </section>;
}

async function AssignedJobs({ user, page }: { user: Awaited<ReturnType<typeof requireRole>>; page: number }) {
  const jobs = await portalBookings(user, 21, (page - 1) * 20);
  return <section aria-label="Assigned jobs list" className="min-w-0 rounded-xl border border-edge bg-white p-4 sm:p-6">
    {!jobs.length && <p className="text-muted">No jobs on this page.</p>}
    {jobs.slice(0, 20).map(({ booking, window }) => <BookingCard key={booking.id} booking={booking} window={window} showContact>
      <ProgressForm id={booking.id} status={booking.status} jobStep={booking.jobStep} />
    </BookingCard>)}
    <Pagination page={page} next={jobs.length > 20} href="?module=jobs" />
  </section>;
}
