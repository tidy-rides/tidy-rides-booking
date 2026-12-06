
import type { Temporal } from "@js-temporal/polyfill";
import { and, asc, eq, gt, inArray, lt } from "drizzle-orm";
import Link from "next/link";
import { calendarMonth, MonthCalendar, type CalendarEvent } from "./month-calendar";
import { allUsZipsEnabled, nationwideWindowZip } from "@/lib/booking/coverage";
import { pickupAndDeliveryService } from "@/lib/booking/fulfillment";
import { staffCapacityEnabled } from "@/lib/booking/staffing";
import { getDb } from "@/lib/db";
import { shifts } from "@/lib/db/operations";
import { appointmentWindows, catalog, serviceAreas, users } from "@/lib/db/schema";
import { OperationForm } from "./form";
import { DateFields, Input, Select, Toggle } from "./shared";

type ScheduleModule = "schedule" | "windows";
type Query = { month?: string; contractor?: string };
const control = "rounded-lg border border-edge bg-white px-3 py-2 text-sm font-medium hover:bg-cream";

export async function AdminSchedule({ module, query }: { module: ScheduleModule; query: Query }) {
  const isShifts = module === "schedule";
  const calendar = calendarMonth(query.month);
  const { zone, today, month, nextMonth, from, to, monthValue } = calendar;
  const db = getDb();
  const staff = await db.select({ id: users.id, email: users.email, active: users.active })
    .from(users).where(eq(users.role, "employee")).orderBy(asc(users.email));
  const contractor = staff.find((person) => person.id === query.contractor);
  const schedules = isShifts || contractor ? await db.select({ shift: shifts, email: users.email })
    .from(shifts).innerJoin(users, eq(users.id, shifts.employeeId)).where(and(
      lt(shifts.startsAt, to), gt(shifts.endsAt, from),
      contractor ? eq(shifts.employeeId, contractor.id) : undefined,
    )).orderBy(asc(shifts.startsAt), asc(users.email)) : [];
  const services = isShifts ? [] : await db.select({ id: catalog.id, active: catalog.active })
    .from(catalog).where(and(eq(catalog.kind, "service"),
      pickupAndDeliveryService)).orderBy(asc(catalog.sortOrder), asc(catalog.name), asc(catalog.id));
  const primaryService = services.find((service) => service.active);
  const nationwide = allUsZipsEnabled();
  const staffed = staffCapacityEnabled();
  const [windows, areas] = isShifts ? [[], []] : await Promise.all([
    services.length ? db.select().from(appointmentWindows).where(and(
      inArray(appointmentWindows.serviceId, services.map(({ id }) => id)),
      lt(appointmentWindows.startsAt, to), gt(appointmentWindows.endsAt, from),
    )).orderBy(asc(appointmentWindows.startsAt)) : [],
    db.select({ zip: serviceAreas.zip }).from(serviceAreas).where(eq(serviceAreas.active, true)).orderBy(asc(serviceAreas.zip)),
  ]);
  const activeAreas = areas.filter(({ zip }) => zip !== nationwideWindowZip);
  const now = new Date();
  const events: CalendarEvent[] = isShifts ? schedules.map(({ shift, email }) => ({
    ...shift, title: email,
    detail: shift.startsAt > now ? <OperationForm operation="remove-shift" label="Remove shift">
      <input type="hidden" name="id" value={shift.id} />
    </OperationForm> : null,
  })) : windows.filter((window) => !contractor || (contractor.active && schedules.some(({ shift }) =>
    shift.startsAt <= window.startsAt && shift.endsAt >= window.endsAt))).map((window) => ({
    ...window, title: (window.zip === nationwideWindowZip ? "Nationwide" : window.zip) + (window.active ? "" : " · Closed"),
    detail: <OperationForm operation="window-settings" label="Save window">
      <input type="hidden" name="id" value={window.id} />
      {staffed ? <input type="hidden" name="capacity" value={window.capacity} /> :
        <Input type="number" min={1} name="capacity" label="Capacity" defaultValue={window.capacity} required />}
      <Toggle label="Accept bookings" checked={window.active} />
    </OperationForm>,
  }));
  const href = (day: Temporal.PlainDate) => "/admin?" + new URLSearchParams({
    module, month: monthValue(day), ...(contractor ? { contractor: contractor.id } : {}),
  }).toString();
  return <div className="grid gap-4">
    <details className="rounded-xl border border-edge bg-white p-4">
      <summary className="cursor-pointer font-medium">{isShifts ? "Schedule a shift" : "Publish a Pickup & Delivery window"}</summary>
      <div className="mt-4">
        {isShifts ? staff.some(({ active }) => active) ? <OperationForm operation="shift" label="Add shift">
          <Select name="employeeId" label="Contractor" defaultValue={contractor?.active ? contractor.id : undefined} required>
            {staff.filter(({ active }) => active).map(({ id, email }) => <option key={id} value={id}>{email}</option>)}
          </Select><DateFields />
        </OperationForm> : <p className="text-sm text-muted">Add an active contractor before scheduling a shift.</p>
        : primaryService && (nationwide || activeAreas.length > 0) ? <OperationForm operation="window" label="Publish window">
          <input type="hidden" name="serviceId" value={primaryService.id} />
          <div className="grid gap-3 sm:grid-cols-2">
            <Select name="zip" label="ZIP coverage" required>
              {nationwide && <option value={nationwideWindowZip}>All US ZIP codes</option>}
              {activeAreas.map(({ zip }) => <option key={zip}>{zip}</option>)}
            </Select>
            {staffed ? <input type="hidden" name="capacity" value="1" /> : <Input type="number" min={1} name="capacity" label="Capacity" required />}
          </div><DateFields />
        </OperationForm> : <p className="text-sm text-muted">An active Pickup &amp; Delivery service and ZIP coverage are required to publish a window.</p>}
      </div>
    </details>
    <section aria-labelledby="admin-calendar-month" className="min-w-0 rounded-xl border border-edge bg-white p-3 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="admin-calendar-month" className="text-xl font-semibold">{month.toLocaleString("en-US", { month: "long", year: "numeric" })}</h2>
          <p className="mt-1 text-sm text-muted">{zone}{!isShifts && staffed && " · Capacity follows contractor availability and existing bookings"}</p>
        </div>
        <nav aria-label="Calendar month" className="flex flex-wrap items-center gap-1">
          {month.year > 2000 || month.month > 1 ? <Link prefetch={false} href={href(month.subtract({ months: 1 }))} className={control}>Previous</Link> : null}
          <Link prefetch={false} href={href(today)} className={control}>Today</Link>
          {month.year < 2099 || month.month < 12 ? <Link prefetch={false} href={href(nextMonth)} className={control}>Next</Link> : null}
        </nav>
      </div>
      <form key={monthValue(month) + (contractor?.id ?? "")} action="/admin" className="my-4 flex flex-wrap items-end gap-2">
        <input type="hidden" name="module" value={module} />
        <Input label="Month" type="month" name="month" defaultValue={monthValue(month)} min="2000-01" max="2099-12" required />
        <Select label="Filter by contractor" name="contractor" defaultValue={contractor?.id ?? ""}>
          <option value="">All contractors</option>
          {staff.map(({ id, email, active }) => <option key={id} value={id}>{email}{!active && " (inactive)"}</option>)}
        </Select>
        <button type="submit" className={control}>Apply filters</button>
      </form>
      {contractor && !isShifts && <p className="mb-3 text-sm text-muted">Showing windows fully covered by {contractor.email}’s shifts. Existing assignments may affect availability.</p>}
      {!events.length && <p className="mb-3 text-sm text-muted">{isShifts ? "No shifts in this calendar view." : "No Pickup & Delivery windows in this calendar view."}</p>}
      <MonthCalendar calendar={calendar} events={events} />
    </section>
  </div>;
}
