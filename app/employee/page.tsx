import { JobsCalendar } from "@/components/portal/jobs-calendar";
import { StaffBookingChanges } from "@/components/portal/staff-booking-changes";
import Link from "next/link";
import { requireRole } from "@/lib/auth/session";
import { calendarBookings } from "@/lib/portal/operations";
import { bookingEarnings, BookingCard, ProgressForm } from "@/components/portal/booking";
import { calendarMonth } from "@/components/portal/month-calendar";
import { EmployeeShell } from "@/components/portal/employee-shell";
import { logoutEmployee } from "./login/actions";
import { Button } from "@/components/ui/button";
import { RecurringAvailability } from "@/components/portal/recurring-availability";
import { DailyCalendar } from "@/components/portal/daily-calendar";
import { BookingCalendarLinks } from "@/components/portal/booking-calendar-links";
import { OperationForm } from "@/components/portal/form";
import { Panel, moneyLabel, Pagination, pageNumber, Input } from "@/components/portal/shared";

import { EmployeePushSettings } from "@/components/portal/employee-notifications";
import { pushPublicKey } from "@/lib/integrations/push";

type Query = { module?: string; page?: string; month?: string };

export default async function Page({ searchParams }: { searchParams: Promise<Query> }) {
  const user = await requireRole("employee");
  const query = await searchParams;
  const selected = query.module === "jobs" || query.module === "notifications" || query.module === "profile" ? query.module : "availability";
  return <EmployeeShell selected={selected} email={user.email} displayName={user.contractorDisplayName}>
    {selected === "jobs" ? <AssignedJobs user={user} month={query.month} />
      : selected === "notifications" ? <NotificationSettings user={user} />
      : selected === "profile" ? <Profile user={user} />
      : <Availability employeeId={user.id} query={query} />}
  </EmployeeShell>;
}

async function Availability({ employeeId, query }: { employeeId: string; query: Query }) {
  const calendar = calendarMonth(query.month);
  const { month, monthValue, today, nextMonth, zone } = calendar;
  const href = (monthParam: string) => "/employee?month=" + monthParam + "#upcoming-shifts";
  return <div className="grid gap-4">
    <section id="upcoming-shifts" aria-label="Upcoming shifts" className="min-w-0 rounded-xl border border-edge bg-white p-3 sm:p-6">
    <p className="mb-3 text-sm text-muted">Select a date to edit your hourly availability and daily booking limit.</p>
    <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
      <h3 className="text-lg font-semibold">{month.toLocaleString("en-US", { month: "long", year: "numeric" })}</h3>
      <nav aria-label="Shift calendar month" className="flex gap-3 text-sm font-medium underline underline-offset-4">
        {month.year > 2000 || month.month > 1 ? <Link href={href(monthValue(month.subtract({ months: 1 })))}>Previous</Link> : null}
        <Link href={href(monthValue(today))}>Today</Link>
        {month.year < 2099 || month.month < 12 ? <Link href={href(monthValue(nextMonth))}>Next</Link> : null}
      </nav>
    </div>
    <DailyCalendar calendar={calendar} employeeId={employeeId} />
  </section>
  <RecurringAvailability employeeId={employeeId} today={today.toString()} zone={zone} />
  </div>;
}

async function AssignedJobs({ user, month }: { user: Awaited<ReturnType<typeof requireRole>>; month?: string }) {
  const calendar = calendarMonth(month);
  const jobs = await calendarBookings(user, calendar.from, calendar.to);
  return <Panel title="Job calendar">
    <JobsCalendar calendar={calendar} base="/employee?module=jobs" events={jobs.map(({ booking, window, rate }) => ({
      id: booking.id, startsAt: window.startsAt, title: booking.name, earnings: bookingEarnings(booking, rate) === null ? "Share unset" : moneyLabel(bookingEarnings(booking, rate)!, booking.currency),
      muted: window.startsAt < new Date() || ["cancelled", "completed"].includes(booking.status) || booking.paymentStatus === "refunded",
      detail: <BookingCard booking={booking} window={window} showContact payoutRate={rate} showPhotos>
        {booking.status !== "cancelled" && <BookingCalendarLinks bookingId={booking.id} startsAt={window.startsAt} endsAt={window.endsAt} />}
        <ProgressForm id={booking.id} status={booking.status} jobStep={booking.jobStep} paymentStatus={booking.paymentStatus} />
        <StaffBookingChanges booking={booking} window={window} />
      </BookingCard>,
    }))} />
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
