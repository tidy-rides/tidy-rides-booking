import { Temporal } from "@js-temporal/polyfill";
import { and, asc, desc, eq, gte, isNotNull, lt, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { bookings, promoCodes, users } from "@/lib/db/schema";
import { contractorPayout } from "@/lib/booking/price";
import { bookingConfig } from "@/lib/booking/config";
import { OperationForm } from "./form";
import { Input, Panel, Select, Toggle, moneyLabel, displayStatus, Pagination, pageNumber } from "./shared";
import { Button } from "@/components/ui/button";

type Promo = typeof promoCodes.$inferSelect;
const usedCount = sql<number>`(select count(*)::integer from "bookings" where "bookings"."promo_code_id" = "promo_codes"."id" and ("bookings"."paid_at" is not null or ("bookings"."status" <> 'cancelled' and "bookings"."payment_status" <> 'expired')))`;
function PromoEditor({ entry }: { entry?: Promo }) {
  const config = bookingConfig();
  const currency = entry?.currency ?? config?.currency ?? "USD";
  const scale = 10 ** (new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2);
  return <OperationForm operation="promo" label={entry ? "Save promo code" : "Create promo code"}>
    {entry && <input type="hidden" name="id" value={entry.id} />}
    <Input name="code" label="Code" required maxLength={40} defaultValue={entry?.code} readOnly={Boolean(entry)} />
    <div className="grid gap-3 sm:grid-cols-2">
      <Select label="Discount type" name="kind" defaultValue={entry?.kind ?? "percentage"} required>
        <option value="percentage">Percentage (%)</option><option value="fixed">Fixed amount ({currency})</option>
      </Select>
      <Input name="valueMajor" label="Discount value (% or amount)" type="number" step=".01" min=".01" required defaultValue={entry ? entry.value / (entry.kind === "percentage" ? 100 : scale) : undefined} />
      <Input name="maxUses" label="Maximum uses (blank = unlimited)" type="number" min="1" step="1" defaultValue={entry?.maxUses ?? ""} />
      <Input name="startsOn" label="Start date (optional)" type="date" defaultValue={entry?.startsOn ?? ""} />
      <Input name="endsOn" label="Expiry date (inclusive, optional)" type="date" defaultValue={entry?.endsOn ?? ""} />
    </div>
    <Toggle label="Active" checked={entry?.active ?? true} />
  </OperationForm>;
}

export async function PromoCodes() {
  const rows = await getDb().select({ promo: promoCodes, used: usedCount }).from(promoCodes).orderBy(desc(promoCodes.createdAt), asc(promoCodes.code));
  return <Panel title="Promo codes">
    <p className="mb-4 text-sm text-muted">Discounts apply to cleaning, extras and transport before tax, never tips. Pending bookings reserve a use; unpaid cancellations and expired checkouts release it. Paid bookings keep their redemption even after a refund.</p>
    <details className="mb-4 rounded-lg border border-edge p-3">
      <summary className="mb-3 cursor-pointer font-semibold">New promo code</summary><PromoEditor />
    </details>
    <div className="grid gap-2">{rows.map(({ promo, used }) => <details className="rounded-lg border border-edge p-3" key={promo.id}>
      <summary className="mb-3 cursor-pointer font-medium">{promo.code} · {promo.kind === "percentage" ? promo.value / 100 + "%" : moneyLabel(promo.value, promo.currency)} · {used} used / {promo.maxUses ?? "unlimited"}{promo.active ? "" : " · Disabled"}</summary>
      <p className="mb-2 text-sm text-muted">Remaining: {promo.maxUses === null ? "Unlimited" : Math.max(0, promo.maxUses - used)}</p>
      <PromoEditor entry={promo} />
    </details>)}</div>
  </Panel>;
}

function parseDate(value?: string) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  try { return Temporal.PlainDate.from(value); } catch { return undefined; }
}

export async function PromoReport({ query }: { query: { promo?: string; from?: string; to?: string; page?: string } }) {
  const db = getDb();
  const codes = await db.select({ id: promoCodes.id, code: promoCodes.code, maxUses: promoCodes.maxUses, used: usedCount })
    .from(promoCodes).orderBy(asc(promoCodes.code));
  const selected = codes.find(row => row.id === query.promo);
  const start = parseDate(query.from), end = parseDate(query.to);
  const invalid = Boolean((query.promo && !selected) || (query.from && !start) || (query.to && !end) || (start && end && Temporal.PlainDate.compare(start, end) > 0));
  const zone = "America/Los_Angeles";
  const instant = (day: Temporal.PlainDate) => new Date(day.toZonedDateTime(zone).epochMilliseconds);
  const filter = and(isNotNull(bookings.promoCodeId), selected ? eq(bookings.promoCodeId, selected.id) : undefined,
    start ? gte(bookings.createdAt, instant(start)) : undefined, end ? lt(bookings.createdAt, instant(end.add({ days: 1 }))) : undefined);
  const rows = invalid ? [] : await db.select({
    id: bookings.id, code: bookings.promoCode, total: bookings.total, tax: bookings.tax, tip: bookings.tip, transportFee: bookings.transportFee,
    discountAmount: bookings.discountAmount, currency: bookings.currency, status: bookings.status, paymentStatus: bookings.paymentStatus, paidAt: bookings.paidAt,
    refunded: bookings.refundedAmount, rate: bookings.completedPayoutBasisPoints, currentRate: users.payoutBasisPoints, createdAt: bookings.createdAt,
  }).from(bookings).leftJoin(users, eq(bookings.employeeId, users.id)).where(filter).orderBy(desc(bookings.createdAt), asc(bookings.id));
  const groups = new Map<string, { code: string; currency: string; uses: number; original: number; discount: number; collected: number; payout: number; missing: number }>();
  const details = rows.map(row => {
    const used = Boolean(row.paidAt || (row.status !== "cancelled" && row.paymentStatus !== "expired"));
    const payout = row.status === "completed" && row.paymentStatus !== "refunded" ? contractorPayout(row, row.rate ?? row.currentRate) : null;
    const key = row.code + ":" + row.currency;
    const group = groups.get(key) ?? { code: row.code ?? "", currency: row.currency, uses: 0, original: 0, discount: 0, collected: 0, payout: 0, missing: 0 };
    if (used) {
      group.uses++;
      group.original += row.total - row.tax - row.tip + row.discountAmount;
      group.discount += row.discountAmount;
    }
    if (row.paidAt) group.collected += row.total - row.refunded;
    if (row.status === "completed" && row.paymentStatus !== "refunded") { group.payout += payout ?? 0; if (payout === null) group.missing++; }
    groups.set(key, group);
    return { ...row, payout, used };
  });
  const formatDate = new Intl.DateTimeFormat("en-US", { timeZone: zone, dateStyle: "medium" });
  const page = pageNumber(query.page);
  const href = "/admin?" + new URLSearchParams({ module: "promo-report", ...(selected ? { promo: selected.id } : {}), ...(query.from ? { from: query.from } : {}), ...(query.to ? { to: query.to } : {}) });
  return <Panel title="Promo code report">
    <form action="/admin" className="mb-5 flex flex-wrap items-end gap-3">
      <input type="hidden" name="module" value="promo-report" />
      <Select name="promo" label="Promo code" defaultValue={selected?.id ?? ""}>
        <option value="">All promo codes</option>{codes.map(code => <option key={code.id} value={code.id}>{code.code}</option>)}
      </Select>
      <Input name="from" label="From" type="date" defaultValue={query.from} />
      <Input name="to" label="Through" type="date" defaultValue={query.to} />
      <Button type="submit">Generate report</Button>
    </form>
    <p className="mb-3 text-sm text-muted">Filtered by booking creation date. Revenue collected is after refunds; payout is calculated for completed jobs only. Released redemptions remain in the booking history.</p>
    {invalid ? <p role="alert">Choose valid filters.</p> : <>
      <div className="overflow-x-auto"><table className="w-full min-w-[44rem] text-left text-sm">
        <caption className="mb-2 text-left font-semibold">Promo summary</caption>
        <thead className="bg-cream"><tr>{["Code", "Uses in period", "Remaining (all time)", "Original subtotal", "Discounts", "Collected", "Contractor payout"].map(label => <th key={label} scope="col" className="p-2">{label}</th>)}</tr></thead>
        <tbody>{Array.from(groups, ([key, group]) => {
          const code = codes.find(row => row.code === group.code);
          return <tr key={key} className="border-b border-edge">
            <th scope="row" className="p-2">{group.code}</th><td className="p-2">{group.uses}</td><td className="p-2">{code?.maxUses == null ? "Unlimited" : Math.max(0, code.maxUses - code.used)}</td>
            {[group.original, group.discount, group.collected, group.payout].map((amount, i) => <td key={i} className="p-2 tabular-nums">{moneyLabel(amount, group.currency)}{i === 3 && group.missing > 0 && <span className="block text-muted">{group.missing} missing a share</span>}</td>)}
          </tr>;
        })}</tbody>
      </table></div>
      {!details.length ? <p className="mt-4 text-sm text-muted">No promo code bookings match the filters.</p> : <div className="mt-6 overflow-x-auto">
        <table className="w-full min-w-[48rem] text-left text-sm"><caption className="mb-2 text-left font-semibold">Discounted bookings</caption>
          <thead className="bg-cream"><tr>{["Date", "Booking reference", "Code", "Status", "Original subtotal", "Discount", "Final total", "Net collected", "Payout"].map(label => <th scope="col" key={label} className="p-2">{label}</th>)}</tr></thead>
          <tbody>{details.slice((page - 1) * 50, page * 50).map(row => <tr key={row.id} className="border-b border-edge">
            <td className="p-2 whitespace-nowrap">{formatDate.format(row.createdAt)}</td><td className="p-2 break-all">{row.id}</td><td className="p-2">{row.code}</td>
            <td className="p-2">{displayStatus(row.status)} · {displayStatus(row.paymentStatus)}{!row.used && " · Use released"}</td>
            {[row.total - row.tax - row.tip + row.discountAmount, row.discountAmount, row.total, row.paidAt ? row.total - row.refunded : 0].map((amount, i) => <td key={i} className="p-2 tabular-nums">{moneyLabel(amount, row.currency)}</td>)}
            <td className="p-2">{row.payout === null ? "—" : moneyLabel(row.payout, row.currency)}</td>
          </tr>)}</tbody>
        </table><Pagination page={page} next={details.length > page * 50} href={href} />
      </div>}
    </>}
  </Panel>;
}
