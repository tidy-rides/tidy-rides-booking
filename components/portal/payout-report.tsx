import { Temporal } from "@js-temporal/polyfill";
import { and, asc, eq, gte, lt, ne, sql } from "drizzle-orm";
import { contractorPayout } from "@/lib/booking/price";
import { getDb } from "@/lib/db";
import { appointmentWindows, bookings, users } from "@/lib/db/schema";
import { Input, Panel, Select, moneyLabel } from "./shared";
import { Button } from "@/components/ui/button";

function reportDate(value?: string) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  try { return Temporal.PlainDate.from(value); } catch { return undefined; }
}

export async function PayoutReport({ query }: { query: { employee?: string; from?: string; to?: string } }) {
  const db = getDb();
  const staff = await db.select({ id: users.id, email: users.email, active: users.active })
    .from(users).where(eq(users.role, "employee")).orderBy(asc(users.email));
  const selected = staff.find(({ id }) => id === query.employee);
  const start = reportDate(query.from);
  const end = reportDate(query.to);
  const invalid = Boolean((query.from && !start) || (query.to && !end) ||
    (start && end && Temporal.PlainDate.compare(start, end) > 0) || (query.employee && !selected));
  const zone = "America/Los_Angeles";
  const instant = (date: Temporal.PlainDate) => new Date(date.toZonedDateTime(zone).epochMilliseconds);
  const jobDate = sql<Date>`coalesce(${bookings.completedAt}, ${appointmentWindows.startsAt})`
    .mapWith(appointmentWindows.startsAt);
  const jobs = invalid ? [] : await db.select({
    lines: bookings.lines, promoCode: bookings.promoCode, id: bookings.id, employeeId: users.id, email: users.email, total: bookings.total, tax: bookings.tax, discountAmount: bookings.discountAmount, transportFee: bookings.transportFee, tip: bookings.tip, currency: bookings.currency,
    rate: bookings.completedPayoutBasisPoints, currentRate: users.payoutBasisPoints, date: jobDate,
  }).from(bookings).innerJoin(users, eq(users.id, bookings.employeeId))
    .innerJoin(appointmentWindows, eq(appointmentWindows.id, bookings.windowId))
    .where(and(eq(bookings.status, "completed"), ne(bookings.paymentStatus, "refunded"), eq(users.role, "employee"),
      selected ? eq(users.id, selected.id) : undefined,
      start ? gte(jobDate, instant(start)) : undefined,
      end ? lt(jobDate, instant(end.add({ days: 1 }))) : undefined))
    .orderBy(asc(users.email), asc(bookings.currency), asc(jobDate), asc(bookings.id));

  const groups = new Map<string, { email: string; currency: string; count: number; total: number; payout: number; missing: number }>();
  const details = jobs.map((job) => {
    const rate = job.rate ?? job.currentRate;
    const payout = contractorPayout(job, rate);
    const key = job.employeeId + ":" + job.currency;
    const group = groups.get(key) ?? { email: job.email, currency: job.currency, count: 0, total: 0, payout: 0, missing: 0 };
    group.count++;
    group.total += job.total;
    group.payout += payout ?? 0;
    group.missing += payout === null ? 1 : 0;
    groups.set(key, group);
    return { ...job, rate, payout };
  });
  const formatDate = new Intl.DateTimeFormat("en-US", { timeZone: zone, dateStyle: "medium" });
  return <Panel title="Employee payouts">
    <p className="mb-4 max-w-prose text-sm text-muted">Payouts include the contractor’s share of cleaning and extras (excluding tax), plus 100% of the transport fee and tip. Promo discounts do not reduce contractor pay. Historical bookings retain the original full-price calculation. Jobs without a saved completion rate use the contractor’s current share. Older jobs without a completion date use the appointment date.</p>
    <form action="/admin" className="mb-5 flex flex-wrap items-end gap-3">
      <input type="hidden" name="module" value="reports" />
      <Select label="Contractor" name="employee" defaultValue={selected?.id ?? ""}>
        <option value="">All contractors</option>
        {staff.map(({ id, email, active }) => <option key={id} value={id}>{email}{!active && " (inactive)"}</option>)}
      </Select>
      <Input label="From (optional)" name="from" type="date" defaultValue={start?.toString()} />
      <Input label="Through (optional)" name="to" type="date" defaultValue={end?.toString()} />
      <Button type="submit">Generate report</Button>
    </form>
    {invalid ? <p role="alert">Choose a valid contractor and date range.</p> : !details.length
      ? <p className="text-sm text-muted">No completed jobs match this report.</p>
      : <>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[36rem] text-left text-sm">
            <caption className="mb-2 text-left font-semibold">Payout summary</caption>
            <thead className="bg-cream"><tr>{["Contractor", "Currency", "Jobs", "Booking total", "Calculated payout"].map((label) =>
              <th scope="col" key={label} className="p-2">{label}</th>)}</tr></thead>
            <tbody>{Array.from(groups, ([key, group]) => <tr key={key} className="border-b border-edge">
              <th scope="row" className="p-2 font-medium">{group.email}</th><td className="p-2">{group.currency}</td>
              <td className="p-2">{group.count}</td><td className="p-2 tabular-nums">{moneyLabel(group.total, group.currency)}</td>
              <td className="p-2 tabular-nums">{group.count > group.missing ? moneyLabel(group.payout, group.currency) : "—"}
                {group.missing > 0 && <span className="block text-muted">{group.missing} missing a share</span>}</td>
            </tr>)}</tbody>
          </table>
        </div>
        <details className="mt-5 border-t border-edge pt-3">
          <summary className="cursor-pointer font-medium">View job breakdown</summary>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[44rem] text-left text-sm">
              <thead className="bg-cream"><tr>{["Date", "Contractor", "Booking reference", "Items", "Promo code", "Price", "Discount", "Transport", "Tip", "Share", "Payout"].map((label) =>
                <th scope="col" key={label} className="p-2">{label}</th>)}</tr></thead>
              <tbody>{details.map((job) => <tr key={job.id} className="border-b border-edge">
                <td className="p-2 whitespace-nowrap">{formatDate.format(job.date)}</td>
                <td className="p-2">{job.email}</td><th scope="row" className="p-2 font-normal">{job.id}</th><td className="p-2">{job.lines.map(line => line.quantity + " × " + line.name).join(", ")}</td><td className="p-2">{job.promoCode ?? "—"}</td>
                <td className="p-2 tabular-nums">{moneyLabel(job.total, job.currency)}</td>
                <td className="p-2 tabular-nums">{moneyLabel(job.discountAmount, job.currency)}</td>
                <td className="p-2 tabular-nums">{job.transportFee === null ? "—" : moneyLabel(job.transportFee, job.currency)}</td>
                <td className="p-2 tabular-nums">{moneyLabel(job.tip, job.currency)}</td>
                <td className="p-2">{job.rate === null ? "Unset" : job.rate / 100 + "%"}</td>
                <td className="p-2 tabular-nums">{job.payout === null ? "—" : moneyLabel(job.payout, job.currency)}</td>
              </tr>)}</tbody>
            </table>
          </div>
        </details>
      </>}
  </Panel>;
}

