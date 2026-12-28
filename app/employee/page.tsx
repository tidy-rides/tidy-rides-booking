import Link from "next/link";
import { asc, eq } from "drizzle-orm";
import { requireRole } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { contractorZips } from "@/lib/db/operations";
import { portalBookings } from "@/lib/portal/operations";
import { BookingCard, ProgressForm } from "@/components/portal/booking";
import { calendarMonth, MonthCalendar } from "@/components/portal/month-calendar";
import { EmployeeShell } from "@/components/portal/employee-shell";
import { logoutEmployee } from "./login/actions";
import { Button } from "@/components/ui/button";
import { calendarAvailability, calendarBlackouts } from "@/lib/booking/availability";
import { RecurringAvailability } from "@/components/portal/recurring-availability";
import { AvailabilityDialog } from "@/components/portal/availability-dialog";
import { OperationForm } from "@/components/portal/form";
import { Panel, Pagination, pageNumber, Input } from "@/components/portal/shared";

import { EmployeePushSettings } from "@/components/portal/employee-notifications";
import { pushPublicKey } from "@/lib/integrations/push";

type Query = { module?: string; page?: string; month?: string };

export default async function Page({ searchParams }: { searchParams: Promise<Query> }) {
  const user = await requireRole("employee");
  const query = await searchParams;
  const selected = query.module === "jobs" || query.module === "coverage" || query.module === "notifications" || query.module === "profile" ? query.module : "availability";
  return <EmployeeShell selected={selected} email={user.email} displayName={user.contractorDisplayName}>
    {selected === "jobs" ? <AssignedJobs user={user} page={pageNumber(query.page)} />
      : selected === "coverage" ? <Coverage employeeId={user.id} />
      : selected === "notifications" ? <NotificationSettings user={user} />
      : selected === "profile" ? <Profile user={user} />
      : <Availability employeeId={user.id} query={query} />}
  </EmployeeShell>;
}

async function Availability({ employeeId, query }: { employeeId: string; query: Query }) {
  const calendar = calendarMonth(query.month);
  const { month, monthValue, today, nextMonth, from, to, zone } = calendar;
  const now = new Date();
  const href = (monthParam: string) => "/employee?month=" + monthParam + "#upcoming-shifts";
  const [schedule, blackouts] = await Promise.all([
    calendarAvailability(from, to, employeeId), calendarBlackouts(from, to, employeeId),
  ]);
  const events = [
    ...schedule.filter((shift) => shift.endsAt > now).map((shift) => ({
      id: shift.sourceId + "-" + shift.startsAt.toISOString(), startsAt: shift.startsAt, endsAt: shift.endsAt,
      title: shift.source === "manual" ? "Available" : shift.source === "weekly" ? "Weekly availability" : "Modified hours",
      detail: shift.source === "manual" && shift.originalStart > now
        ? <AvailabilityDialog zone={zone} today={today.toString()} shift={{ id: shift.sourceId, startsAt: shift.originalStart, endsAt: shift.originalEnd }} />
        : <Link href="#recurring-availability" className="underline">Manage weekly schedule or exceptions</Link>,
    })),
    ...blackouts.filter((entry) => entry.endsAt > now).map((entry) => ({ ...entry, title: "Day off / vacation", unavailable: true,
      detail: <Link href="#recurring-availability" className="underline">Manage exception</Link> })),
  ];
  return <div className="grid gap-4"><RecurringAvailability employeeId={employeeId} today={today.toString()} zone={zone} />
    <section id="upcoming-shifts" aria-label="Upcoming shifts" className="min-w-0 rounded-xl border border-edge bg-white p-4 sm:p-6">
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
    {!events.length && <p className="mb-3 text-sm text-muted">No upcoming shifts in this view.</p>}
    <MonthCalendar calendar={calendar} events={events} />
  </section></div>;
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

async function Coverage({ employeeId }: { employeeId: string }) {
  const zips = await getDb().select({ zip: contractorZips.zip }).from(contractorZips)
    .where(eq(contractorZips.employeeId, employeeId)).orderBy(asc(contractorZips.zip));
  return <Panel title="ZIP codes you serve">
    <p className="mb-4 max-w-prose text-sm text-muted">You can receive jobs in these ZIP codes during your available shifts.</p>
    <OperationForm operation="add-contractor-zips" label="Add ZIP codes">
      <label className="grid max-w-md gap-1 text-sm font-medium">
        ZIP codes to add
        <textarea name="zips" rows={2} maxLength={1500} required aria-describedby="zip-entry-help"
          className="min-w-0 rounded-lg border border-edge bg-white px-3 py-2 text-base" />
      </label>
      <p id="zip-entry-help" className="text-sm text-muted">Enter five-digit ZIP codes separated by commas, spaces, or new lines.</p>
    </OperationForm>
    <div className="mt-6 border-t border-edge pt-4">
      {zips.length === 0 ? <p className="text-sm text-muted">You haven’t added any ZIP codes yet.</p> :
        <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {zips.map(({ zip }) => <li key={zip} className="rounded-lg border border-edge px-3 py-2">
            <p className="mb-2 font-semibold tabular-nums">{zip}</p>
            <OperationForm operation="remove-contractor-zip" label={"Remove " + zip}>
              <input type="hidden" name="zip" value={zip} />
            </OperationForm>
          </li>)}
        </ul>}
    </div>
  </Panel>;
}


function NotificationSettings({ user }: { user: Awaited<ReturnType<typeof requireRole>> }) {
  return <div className="grid max-w-xl gap-5">
    <Panel title="Push notifications">
      <EmployeePushSettings publicKey={pushPublicKey()} />
    </Panel>
    <Panel title="Email and SMS">
      <p className="break-all text-sm text-muted">Assignment emails go to {user.email}.</p>
      <p className="mt-2 text-sm">SMS updates: {user.contractorSmsConsent ? "Enabled" : "Disabled"}</p>
      <Link href="/employee?module=profile" className="mt-4 inline-block text-sm font-semibold text-forest underline underline-offset-4">Edit contact details and SMS preferences</Link>
    </Panel>
  </div>;
}

function Profile({ user }: { user: Awaited<ReturnType<typeof requireRole>> }) {
  return <div className="grid max-w-xl gap-5">
    <Panel title="Personal information">
      <OperationForm operation="my-notifications" label="Save profile">
        <Input name="displayName" label="Customer-facing name" autoComplete="name" defaultValue={user.contractorDisplayName ?? ""} maxLength={100} />
        <Input label="Account email" type="email" value={user.email} readOnly />
        <p className="-mt-1 text-xs text-muted">Contact an admin to update your sign-in email.</p>
        <Input name="phone" label="Phone number (optional)" type="tel" autoComplete="tel" defaultValue={user.contractorPhone ?? ""}
          placeholder="(555) 123-4567" maxLength={32} />
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" name="smsConsent" defaultChecked={user.contractorSmsConsent} />
          <span>Send me booking assignment updates by SMS. Message and data rates may apply. Reply STOP to opt out.</span>
        </label>
      </OperationForm>
    </Panel>
    <Panel title={user.passwordHash ? "Change password" : "Set password"}>
      <p className="mb-4 text-sm text-muted">Use at least 14 characters. Changing your password signs you out on all devices; enable push notifications again after signing in.</p>
      <OperationForm operation="my-password" label={user.passwordHash ? "Change password" : "Set password"}>
        {user.passwordHash && <Input name="currentPassword" label="Current password" type="password" autoComplete="current-password" required maxLength={256} />}
        <Input name="password" label="New password" type="password" autoComplete="new-password" required minLength={14} maxLength={256} />
        <Input name="confirmPassword" label="Confirm new password" type="password" autoComplete="new-password" required minLength={14} maxLength={256} />
      </OperationForm>
    </Panel>
    <Panel title="Account">
      <form action={logoutEmployee}><Button type="submit" className="border border-edge bg-white text-ink hover:bg-cream">Sign out</Button></form>
    </Panel>
  </div>;
}
