import { sql, type SQLWrapper } from "drizzle-orm";
import { availabilityExceptions, dailyAvailability, shifts, weeklyAvailability } from "@/lib/db/operations";
import { users } from "@/lib/db/schema";
import { getDb } from "@/lib/db";

// All availability consumers use the same intervals. The business time zone is
// applied to wall-clock rules before comparisons with absolute appointment times.
export function effectiveIntervals(employee: SQLWrapper, start: SQLWrapper, end: SQLWrapper) {
  const zone = process.env.BOOKING_TIME_ZONE || "UTC";
  return sql`
    with params as (
      select ${employee}::uuid as employee_id, ${start}::timestamptz as from_at,
        ${end}::timestamptz as to_at, ${zone}::text as zone
    ), exceptions as (
      select e.* from ${availabilityExceptions} e, params p where e.employee_id = p.employee_id
    ), days as (
      select g.day::date as day from params p cross join lateral generate_series(
        ((p.from_at at time zone p.zone)::date - 1)::timestamp,
        (p.to_at at time zone p.zone)::date::timestamp, interval '1 day'
      ) g(day)
    ), daily as (
      select d.* from ${dailyAvailability} d, params p where d.employee_id = p.employee_id
        and d.day between (p.from_at at time zone p.zone)::date - 1 and (p.to_at at time zone p.zone)::date
    ), candidates as (
      select s.id::text as source_id, 'manual'::text as source, s.starts_at, s.ends_at
      from ${shifts} s, params p
      where s.employee_id = p.employee_id and s.starts_at < p.to_at and s.ends_at > p.from_at
        and not exists (select 1 from exceptions e where e.kind = 'modified'
          and e.starts_on = (s.starts_at at time zone p.zone)::date)
      union all
      select 'weekly-' || d.day::text, 'weekly',
        (d.day::timestamp + w.start_minute * interval '1 minute') at time zone p.zone,
        (d.day::timestamp + w.end_minute * interval '1 minute') at time zone p.zone
      from days d cross join params p
      join ${weeklyAvailability} w on w.employee_id = p.employee_id and w.weekday = extract(isodow from d.day)
      where not exists (select 1 from exceptions e where e.kind = 'modified' and e.starts_on = d.day)
      union all
      select e.id::text, 'modified',
        (e.starts_on::timestamp + e.start_minute * interval '1 minute') at time zone p.zone,
        (e.starts_on::timestamp + e.end_minute * interval '1 minute') at time zone p.zone
      from exceptions e, params p where e.kind = 'modified'
        and e.starts_on between (p.from_at at time zone p.zone)::date - 1 and (p.to_at at time zone p.zone)::date
    ), overrides as (
      select coalesce(range_agg(tstzrange(d.day::timestamp at time zone p.zone,
        (d.day + 1)::timestamp at time zone p.zone, '[)')), '{}'::tstzmultirange) as blocked
      from daily d cross join params p
    ), blackouts as (
      select coalesce(range_agg(tstzrange(
        e.starts_on::timestamp at time zone p.zone,
        (e.ends_on + 1)::timestamp at time zone p.zone, '[)'
      )), '{}'::tstzmultirange) as blocked
      from exceptions e, params p where e.kind = 'unavailable'
    ), valid as (
      select c.* from candidates c, params p
      where c.starts_at < c.ends_at and c.starts_at < p.to_at and c.ends_at > p.from_at
    )
    select v.source_id, v.source, v.starts_at as original_start, v.ends_at as original_end,
      lower(r.span) as starts_at, upper(r.span) as ends_at
    from valid v cross join blackouts b cross join overrides o
    cross join lateral unnest(tstzmultirange(tstzrange(v.starts_at, v.ends_at, '[)')) - b.blocked - o.blocked) r(span)
    cross join params p
    where lower(r.span) < p.to_at and upper(r.span) > p.from_at
    union all
    select 'daily-' || d.day::text || '-' || h.hour, 'daily', t.starts_at, t.ends_at, t.starts_at, t.ends_at
    from daily d cross join params p cross join generate_series(7, 20) h(hour)
    cross join lateral (select
      (d.day::timestamp + h.hour * interval '1 hour') at time zone p.zone as starts_at,
      (d.day::timestamp + (h.hour + 1) * interval '1 hour') at time zone p.zone as ends_at) t
    where (d.hour_mask & (1 << (h.hour - 7))) <> 0 and t.starts_at < p.to_at and t.ends_at > p.from_at
  `;
}

export function availabilityCovers(employee: SQLWrapper, start: SQLWrapper, end: SQLWrapper) {
  return sql`coalesce((
    select range_agg(tstzrange(a.starts_at, a.ends_at, '[)')) @> tstzrange(${start}, ${end}, '[)')
    from (${effectiveIntervals(employee, start, end)}) a
  ), false)`;
}

export type AvailabilityInterval = {
  employeeId: string; email: string; sourceId: string; source: "manual" | "weekly" | "modified" | "daily";
  originalStart: Date; originalEnd: Date; startsAt: Date; endsAt: Date;
};

export async function calendarAvailability(from: Date, to: Date, employeeId?: string) {
  const rows = await getDb().execute<AvailabilityInterval>(sql`
    select employee.id as "employeeId", employee.email, a.source_id as "sourceId", a.source,
      a.original_start as "originalStart", a.original_end as "originalEnd", a.starts_at as "startsAt", a.ends_at as "endsAt"
    from ${users} employee cross join lateral (${effectiveIntervals(sql`employee.id`, instantSql(from), instantSql(to))}) a
    where employee.role = 'employee' ${employeeId ? sql`and employee.id = ${employeeId}` : sql`and employee.active`}
    order by a.starts_at, employee.email
  `);
  return rows.rows.map((row) => ({
    ...row, startsAt: new Date(row.startsAt), endsAt: new Date(row.endsAt),
    originalStart: new Date(row.originalStart), originalEnd: new Date(row.originalEnd),
  }));
}

export const instantSql = (date: Date) => sql`${date.toISOString()}::timestamptz`;

export async function calendarBlackouts(from: Date, to: Date, employeeId?: string) {
  const zone = process.env.BOOKING_TIME_ZONE || "UTC";
  const rows = await getDb().execute<{ id: string; email: string; startsAt: Date; endsAt: Date }>(sql`
    select e.id, employee.email, e.starts_on::timestamp at time zone ${zone} as "startsAt",
      (e.ends_on + 1)::timestamp at time zone ${zone} as "endsAt"
    from ${availabilityExceptions} e join ${users} employee on employee.id = e.employee_id
    where employee.role = 'employee' and e.kind = 'unavailable'
      and e.starts_on::timestamp at time zone ${zone} < ${instantSql(to)}
      and (e.ends_on + 1)::timestamp at time zone ${zone} > ${instantSql(from)}
      ${employeeId ? sql`and employee.id = ${employeeId}` : sql`and employee.active`}
    order by e.starts_on, employee.email
  `);
  return rows.rows.map((row) => ({ ...row, startsAt: new Date(row.startsAt), endsAt: new Date(row.endsAt) }));
}
