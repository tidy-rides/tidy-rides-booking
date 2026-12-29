import { sql, type SQLWrapper } from "drizzle-orm";
import { appointmentWindows, bookings, users } from "@/lib/db/schema";
import { contractorZips, dailyAvailability } from "@/lib/db/operations";

import { availabilityCovers } from "./availability";

export function staffCapacityEnabled() {
  return process.env.BOOKING_STAFF_CAPACITY !== "false";
}

export function availableStaff(start: SQLWrapper, end: SQLWrapper, zip: string, excludedBooking?: string, contractorId?: string) {
  const zone = process.env.BOOKING_TIME_ZONE || "UTC";
  return sql`
    select employee.id from ${users} employee
    where employee.role = 'employee' and employee.active
      ${contractorId ? sql`and employee.id = ${contractorId}` : sql.empty()}
      and exists (select 1 from ${contractorZips} coverage where coverage.employee_id = employee.id and coverage.zip = ${zip})
      and ${availabilityCovers(sql`employee.id`, start, end)}
      and not exists (select 1 from ${bookings} assigned
        join ${appointmentWindows} occupied on occupied.id = assigned.window_id
        where assigned.employee_id = employee.id and assigned.status <> 'cancelled'
          ${excludedBooking ? sql`and assigned.id <> ${excludedBooking}` : sql.empty()}
          and occupied.starts_at < ${end} and occupied.ends_at > ${start})
      and not exists (select 1 from ${dailyAvailability} daily
        where daily.employee_id = employee.id and daily.day = (${start} at time zone ${zone})::date
        and daily.max_bookings <= (select count(*) from ${bookings} assigned
          join ${appointmentWindows} occupied on occupied.id = assigned.window_id
          where assigned.employee_id = employee.id and assigned.status <> 'cancelled'
          ${excludedBooking ? sql`and assigned.id <> ${excludedBooking}` : sql.empty()}
          and occupied.starts_at >= daily.day::timestamp at time zone ${zone}
          and occupied.starts_at < (daily.day + 1)::timestamp at time zone ${zone}))
    order by employee.dispatch_priority asc nulls last, employee.id
  `;
}

export function staffForWindow(window: { startsAt: Date; endsAt: Date }, zip: string, excludedBooking?: string, contractorId?: string) {
  return availableStaff(sql`${window.startsAt.toISOString()}::timestamptz`,
    sql`${window.endsAt.toISOString()}::timestamptz`, zip, excludedBooking, contractorId);
}
