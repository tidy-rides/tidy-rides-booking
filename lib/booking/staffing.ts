import { sql, type SQLWrapper } from "drizzle-orm";
import { appointmentWindows, bookings, users } from "@/lib/db/schema";
import { shifts } from "@/lib/db/operations";

export function staffCapacityEnabled() {
  return process.env.BOOKING_STAFF_CAPACITY === "true";
}

export function availableStaff(start: SQLWrapper, end: SQLWrapper, excludedBooking?: string) {
  return sql`
    select employee.id from ${users} employee
    where employee.role = 'employee' and employee.active
      and exists (select 1 from ${shifts} shift
        where shift.employee_id = employee.id
        and shift.starts_at <= ${start} and shift.ends_at >= ${end})
      and not exists (select 1 from ${bookings} assigned
        join ${appointmentWindows} occupied on occupied.id = assigned.window_id
        where assigned.employee_id = employee.id and assigned.status <> 'cancelled'
          ${excludedBooking ? sql`and assigned.id <> ${excludedBooking}` : sql.empty()}
          and occupied.starts_at < ${end} and occupied.ends_at > ${start})
    order by employee.dispatch_priority asc nulls last, employee.id
  `;
}

export function staffForWindow(window: { startsAt: Date; endsAt: Date }, excludedBooking?: string) {
  return availableStaff(sql`${window.startsAt.toISOString()}::timestamptz`,
    sql`${window.endsAt.toISOString()}::timestamptz`, excludedBooking);
}
