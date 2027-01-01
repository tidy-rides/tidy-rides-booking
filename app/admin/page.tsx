import { JobsCalendar } from "@/components/portal/jobs-calendar";
import { calendarMonth } from "@/components/portal/month-calendar";
import { StaffBookingChanges } from "@/components/portal/staff-booking-changes";
import { dropoffAt, appointmentTimeLabel } from "@/lib/booking/appointment-times";
import Link from "next/link";
import { bookingConfig } from "@/lib/booking/config";
import { staffCapacityEnabled } from "@/lib/booking/staffing";
import { and, asc, eq, inArray, or } from "drizzle-orm";
import { redirect } from "next/navigation";
import { adminPasswordEnabled } from "@/lib/auth/admin-password";
import { pickupAndDeliveryService } from "@/lib/booking/fulfillment";
import { currentUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { changes, contractorZips, bookingLinkTokens } from "@/lib/db/operations";
import { appointmentWindows, bookings, catalog, catalogItemExtras, users } from "@/lib/db/schema";
import { listCatalog, listItemExtras } from "@/lib/booking/service";
import { paymentMethods, stripePublishableKey } from "@/lib/integrations/payments";
import { smsEnabled, appOrigin } from "@/lib/integrations/providers";
import { managementLinkActive } from "@/lib/booking/manage-token";
import { BookingForm } from "@/components/booking-form";
import { PrivateLink } from "@/components/portal/private-link";
import "@/components/booking.css";
import { calendarBookings } from "@/lib/portal/operations";
import { bookingEarnings, BookingCard } from "@/components/portal/booking";
import { OperationForm } from "@/components/portal/form";
import { DateFields, Input, Panel, moneyLabel, Pagination, Select, Toggle, pageNumber } from "@/components/portal/shared";

import { ZipCoverageLookup } from "@/components/portal/zip-coverage-lookup";
import { PromoCodes, PromoReport } from "@/components/portal/promo-codes";
import { PayoutReport } from "@/components/portal/payout-report";
import { AdminShell } from "@/components/portal/admin-shell";
import { AdminDashboard } from "@/components/portal/admin-dashboard";
import { AdminSchedule } from "@/components/portal/admin-calendar";

function CatalogEditor({ entry }: { entry?: typeof catalog.$inferSelect }) {
  const config = bookingConfig();
  const scale = config?.scale ?? 100;
  const currency = config?.currency ?? "USD";
  return <OperationForm operation="catalog" label={entry ? "Save entry" : "Add entry"}>
    {entry && <><input type="hidden" name="id" value={entry.id} /><input type="hidden" name="kind" value={entry.kind} /></>}
    {!entry && <Select label="Type" name="kind">
      <option value="item">Item</option><option value="extra">Extra</option>
    </Select>}
    {entry?.kind === "service" ? <input type="hidden" name="name" value={entry.name} /> :
      <Input label="Name" name="name" defaultValue={entry?.name} required maxLength={120} />}
    <div className="grid gap-3 sm:grid-cols-3">
      <Input label={(entry?.kind === "service" ? "Transport fee" : "Unit price") + " (" + currency + ")"} type="number" name="priceMajor" min={0} step={1 / scale} defaultValue={(entry?.price ?? 0) / scale} required />
      <Input label="Maximum quantity" type="number" name="maxQuantity" min={1} defaultValue={entry?.maxQuantity ?? 1} required />
      <Input label="Display order" type="number" name="sortOrder" min={0} defaultValue={entry?.sortOrder ?? 0} required />
    </div>
    {(!entry || entry.kind === "item") && <>
      <label className="grid gap-1 text-sm font-medium">Quantity pricing (optional)
        <textarea name="quantityPricesMajor" rows={4} className="rounded-lg border border-edge bg-white px-3 py-2 font-mono"
          placeholder={"2=155\n3=210\n4=270"}
          defaultValue={entry?.quantityPrices.map((tier) => tier.quantity + "=" + tier.total / scale).join("\n") ?? ""} />
        <span className="font-normal text-muted">One quantity=total price per line. For example, 2=155 is 155 {currency} total for two. Quantities without a tier use the regular unit price.</span>
      </label>
      <label className="flex gap-2 text-sm"><input type="checkbox" name="requiresMakeModel" defaultChecked={entry?.requiresMakeModel ?? true} /> Require make and model per item</label>
    </>}
    {entry?.kind === "service" && <label className="grid gap-1 text-sm font-medium">Manual booking tip presets ({currency}, comma separated)
      <input name="tipPresetsMajor" className="rounded-lg border border-edge bg-white px-3 py-2" defaultValue={entry.tipPresets.map((amount) => amount / scale).join(", ")} />
      <span className="font-normal text-muted">For example: 10, 15, 20. No tip and custom amount are always available. Customer-facing bookings use percentage tips instead.</span>
    </label>}
    <input type="hidden" name="repeatMonths" value="0" />
    <Toggle label="Visible in booking" checked={entry?.active ?? true} />
  </OperationForm>;
}

type AdminParams = { archived?: string; promo?: string; module?: string; page?: string; month?: string; contractor?: string; range?: string; employee?: string; from?: string; to?: string };

export default async function Page({ searchParams }: { searchParams: Promise<AdminParams> }) {
  const user = await currentUser();
  if (!user) redirect(adminPasswordEnabled() ? "/admin/login" : "/sign-in");
  if (user.role !== "admin") redirect("/" + user.role);
  const query = await searchParams;
  const selected = query.module ?? "dashboard";
  return <AdminShell selected={selected} email={user.email}>
    {selected === "create-booking" ? <CreateBooking />
      : selected === "jobs" ? <Jobs user={user} query={query} />
      : selected === "requests" ? <Requests />
      : selected === "contractors" ? <Contractors />
      : selected === "schedule" || selected === "windows" ? <AdminSchedule module={selected} query={query} />
      : selected === "reports" ? <PayoutReport query={query} />
      : selected === "promo-codes" ? <PromoCodes />
      : selected === "promo-report" ? <PromoReport query={query} />
      : selected === "coverage" ? <Coverage />
      : selected === "catalog" ? <Catalog showArchived={query.archived === "1"} />
      : <AdminDashboard range={query.range} />}
  </AdminShell>;
}

async function CreateBooking() {
  const config = bookingConfig();
  const [catalog, extraAssignments] = await Promise.all([listCatalog(), listItemExtras()]);
  const ready = config && ["service", "item"].every((kind) => catalog.some((row) => row.kind === kind));
  return <Panel title="Create booking">
    {ready ? <div className="tidy-booking"><BookingForm admin config={config} catalog={catalog} extraAssignments={extraAssignments}
      methods={{ cash: true, card: paymentMethods().card && Boolean(stripePublishableKey()) }} smsAvailable={smsEnabled()} /></div>
      : <p className="text-sm text-muted">Configure the catalog and booking settings before creating a booking.</p>}
  </Panel>;
}

function getStaff() {
  return getDb().select({
    id: users.id, email: users.email, active: users.active, hasPassword: users.passwordHash,
    priority: users.dispatchPriority, share: users.payoutBasisPoints,
    displayName: users.contractorDisplayName, phone: users.contractorPhone, smsConsent: users.contractorSmsConsent,
  }).from(users).where(eq(users.role, "employee")).orderBy(asc(users.email));
}

async function Jobs({ user, query }: { user: NonNullable<Awaited<ReturnType<typeof currentUser>>>; query: AdminParams }) {
  const calendar = calendarMonth(query.month);
  const staff = await getStaff();
  const contractor = staff.find(item => item.id === query.contractor);
  const jobs = await calendarBookings(user, calendar.from, calendar.to, contractor?.id);
  const links = jobs.length ? await getDb().select().from(bookingLinkTokens).where(inArray(bookingLinkTokens.bookingId, jobs.map(({ booking }) => booking.id))) : [];
  const byBooking = new Map(links.map(({ bookingId, token }) => [bookingId, token]));
  const origin = appOrigin();
  const zips = [...new Set(jobs.map(({ booking, window }) => booking.serviceZip ?? window.zip))];
  const coverage = zips.length ? await getDb().select().from(contractorZips).where(inArray(contractorZips.zip, zips)) : [];
  const staffByZip = new Map<string, Set<string>>();
  for (const { zip, employeeId } of coverage) {
    const eligible = staffByZip.get(zip) ?? new Set<string>();
    eligible.add(employeeId);
    staffByZip.set(zip, eligible);
  }
  const staffed = staffCapacityEnabled();
  return <Panel id="jobs" title="Bookings">
      <a href="/admin?module=create-booking" className="mb-4 inline-block rounded-lg bg-ink px-4 py-2 font-semibold text-cream">Create booking</a>
      <form action="/admin" className="mb-4 flex flex-wrap items-end gap-2">
        <input type="hidden" name="module" value="jobs" /><input type="hidden" name="month" value={calendar.monthValue(calendar.month)} />
        <Select label="Filter by contractor" name="contractor" defaultValue={contractor?.id ?? ""}><option value="">All contractors</option>{staff.map(item => <option key={item.id} value={item.id}>{item.email}</option>)}</Select>
        <button type="submit" className="rounded-lg border border-edge px-3 py-2">Filter</button>
      </form>
      <JobsCalendar calendar={calendar} base={"/admin?module=jobs" + (contractor ? "&contractor=" + contractor.id : "")} events={jobs.map(({ booking, window, rate }) => {
        const covering = staffByZip.get(booking.serviceZip ?? window.zip);
        const options = staff.filter((employee) => employee.active && covering?.has(employee.id));
        const assigned = staff.find(({ id }) => id === booking.employeeId);
        const payout = bookingEarnings(booking, rate);
        const selected = options.some(({ id }) => id === booking.employeeId) ? booking.employeeId! : "";
        return { id: booking.id, startsAt: window.startsAt, earnings: payout === null ? "Share unset" : moneyLabel(payout, booking.currency), title: booking.name + (assigned ? " · " + (assigned.displayName ?? assigned.email) : ""), muted: window.startsAt < new Date() || ["completed", "cancelled"].includes(booking.status) || booking.paymentStatus === "refunded", detail: <BookingCard key={booking.id} booking={booking} window={window} showContact showPayment showPhotos payoutRate={rate}>
        <p className="text-sm text-muted">Terms: {booking.termsAcceptedAt ? <>Accepted {booking.termsAcceptedAt.toISOString().replace("T", " ").replace("Z", " UTC")} · <a href={booking.termsUrl} target="_blank" rel="noopener noreferrer" className="underline">{booking.termsVersion ?? "Historical version not recorded"}</a></> : "Not yet accepted"}</p>
        {booking.adminCreated && booking.status === "awaiting_payment" && <p className="text-sm font-medium">Draft · Timeslot reserved until payment or cancellation.</p>}
        {origin && managementLinkActive(dropoffAt(window.startsAt)) && <details className="rounded-lg border border-edge p-3">
          <summary className="cursor-pointer text-sm font-medium">Private customer links</summary>
          <div className="mt-3 grid gap-4">
            {byBooking.has(booking.id) ? <>
              <PrivateLink url={origin + "/manage-booking#" + byBooking.get(booking.id)} label="Reschedule / cancel link" />
              {booking.adminCreated && booking.paymentMethod === "card" && booking.status === "awaiting_payment" && window.startsAt > new Date() &&
                <PrivateLink url={origin + "/pay-booking#" + byBooking.get(booking.id)} label="Customer payment link" />}
              <p className="text-xs text-muted">Share only with the customer.</p>
            </> : <OperationForm operation="management-link" label="Create or recover management link"><input type="hidden" name="bookingId" value={booking.id} /></OperationForm>}
          </div>
        </details>}
        {booking.adminCreated && booking.status === "awaiting_payment" && <details className="rounded-lg border border-edge p-3">
          <summary className="cursor-pointer text-sm font-medium">Cancel draft</summary>
          <p className="my-3 text-sm text-muted">Release the reserved timeslot and invalidate any outstanding card payment.</p>
          <OperationForm operation="cancel-draft" label="Cancel draft and release timeslot"><input type="hidden" name="bookingId" value={booking.id} /></OperationForm>
        </details>}
        {assigned && <p className="text-sm text-muted">Assigned to {assigned.email}</p>}
        {booking.status === "confirmed" && window.endsAt > new Date() && (options.length || !staffed ? <OperationForm operation="assign" label="Save assignment">
          <input type="hidden" name="bookingId" value={booking.id} />
          <Select name="employeeId" label="Assigned employee" defaultValue={selected} required={staffed}>
            <option value="" disabled={staffed}>{staffed ? "Choose a contractor" : "Unassigned"}</option>
            {options.map(({ id, email }) => <option key={id} value={id}>{email}</option>)}
          </Select>
        </OperationForm> : <p className="text-sm text-muted">No active contractor covers this ZIP code.</p>)}
        <StaffBookingChanges booking={booking} window={window} />
        <div className="flex flex-wrap gap-3">
          {booking.paymentMethod === "cash" && booking.paymentStatus === "due" && booking.status !== "cancelled" &&
            <OperationForm operation="cash-received" label={booking.adminCreated ? "Record offline payment and confirm" : "Record cash received"}>
              <input type="hidden" name="bookingId" value={booking.id} />
            </OperationForm>}
          {["paid", "partially_refunded"].includes(booking.paymentStatus) &&
            <OperationForm operation="refund" label="Mark as refunded">
              <p className="text-sm">Only use after completing a full refund externally in Stripe or offline.</p>
              <input type="hidden" name="bookingId" value={booking.id} />
            </OperationForm>}
        </div>
      </BookingCard> };
      })} />
    </Panel>;
}

async function Requests() {
  const pending = await getDb().select({ change: changes, booking: bookings, target: appointmentWindows })
    .from(changes).innerJoin(bookings, eq(changes.bookingId, bookings.id))
    .leftJoin(appointmentWindows, eq(changes.windowId, appointmentWindows.id))
    .where(eq(changes.status, "pending")).orderBy(asc(changes.createdAt)).limit(50);
  return <Panel id="requests" title="Change requests">
      {!pending.length && <p className="text-muted">No pending requests.</p>}
      {pending.map(({ change, booking, target }) => {
        return <article key={change.id} className="grid gap-2 border-t border-edge py-4 first:border-t-0">
          <h3 className="font-semibold">{booking.name} · {change.windowId ? "Reschedule" : "Cancellation"}</h3>
          <p className="text-sm">{change.reason}</p>
          {target && <p className="text-sm">Requested pickup: {appointmentTimeLabel(target.startsAt)} · Drop-off: {appointmentTimeLabel(dropoffAt(target.startsAt))}</p>}
          <p className="text-sm text-muted">Reference {booking.id}</p>
          {!change.windowId && booking.paymentStatus === "paid" && <p className="text-sm">Review any applicable refund after cancellation.</p>}
          <OperationForm operation="decision" label="Save decision">
            <input type="hidden" name="id" value={change.id} />
            <Select name="decision" label="Decision" defaultValue="" required>
              <option value="" disabled>Choose a decision</option><option value="approved">Approve</option><option value="declined">Decline</option>
            </Select>
          </OperationForm>
        </article>;
      })}
    </Panel>;
}

async function Contractors() {
  const [staff, assignments] = await Promise.all([getStaff(), getDb().select().from(contractorZips).orderBy(asc(contractorZips.zip))]);
  return <Panel id="contractors" title="Manage contractors">
    <p className="mb-4 text-sm text-muted">Priority 1 is highest. Contractors without a priority are considered after ranked contractors.</p>
    <h3 className="mb-3 font-semibold">Add contractor</h3>
    <p className="mb-3 text-sm text-muted">New contractors receive a one-time email to set their password. The link expires after 48 hours.</p>
          <OperationForm operation="employee" label="Add contractor">
            <Input name="email" label="Contractor email" type="email" required />
            <Input name="displayName" label="Customer-facing name" maxLength={100} />
            <Input name="phone" label="Contractor phone number (optional)" type="tel" autoComplete="tel" placeholder="(555) 123-4567" maxLength={32} />
            <label className="flex gap-2 text-sm"><input type="checkbox" name="smsConsent" /> Contractor agreed to receive assignment SMS notifications</label>
          </OperationForm>
          <div className="mt-4 grid gap-2">
            {staff.map((employee) => <details key={employee.id} className="rounded-lg border border-edge p-3">
              <summary className="cursor-pointer break-all text-sm font-medium">
                {employee.email} · {employee.active ? "Active" : "Inactive"} · Priority {employee.priority ?? "unset"} · {employee.share === null ? "Share unset" : employee.share / 100 + "% share"}
              </summary>
              {employee.active && <Link className="mt-3 inline-block text-sm font-semibold text-forest underline underline-offset-4"
                href={"/admin?module=schedule&contractor=" + employee.id + "#recurring-availability"}>Manage weekly schedule and exceptions</Link>}
              <OperationForm operation="employee-contact" label="Save contractor profile" className="mt-3">
                <Input name="displayName" label="Customer-facing name" defaultValue={employee.displayName ?? ""} maxLength={100} />
                <input type="hidden" name="employeeId" value={employee.id} />
                <Input name="email" label="Account email" type="email" defaultValue={employee.email} required maxLength={254} />
                <p className="text-sm text-muted">Changing the account email signs the contractor out on all devices. Confirm the new address with the contractor first.</p>
                <Input name="phone" label="Contractor phone number" type="tel" autoComplete="tel" defaultValue={employee.phone ?? ""} maxLength={32} />
                <label className="flex gap-2 text-sm"><input type="checkbox" name="smsConsent" defaultChecked={employee.smsConsent} /> Contractor agreed to receive assignment SMS notifications</label>
              </OperationForm>
              <section className="my-4 rounded-lg border border-edge p-3">
                <h4 className="mb-2 font-semibold">Service ZIP codes</h4>
                <OperationForm operation="add-contractor-zips" label="Add ZIP codes">
                  <input type="hidden" name="employeeId" value={employee.id} />
                  <label className="grid gap-1 text-sm font-medium">ZIP codes to add
                    <textarea name="zips" rows={2} maxLength={1500} required placeholder="92626, 92627" className="rounded-lg border border-edge p-2" />
                  </label>
                </OperationForm>
                <ul className="mt-3 grid gap-2 sm:grid-cols-2" aria-label={"Manage ZIP codes for " + employee.email}>
                  {assignments.filter((entry) => entry.employeeId === employee.id).map(({ zip }) => <li key={zip} className="rounded-lg border border-edge p-2">
                    <p className="text-sm font-semibold">{zip}</p>
                    <OperationForm operation="remove-contractor-zip" label={"Remove " + zip}>
                      <input type="hidden" name="employeeId" value={employee.id} />
                      <input type="hidden" name="zip" value={zip} />
                    </OperationForm>
                  </li>)}
                </ul>
              </section>
              <OperationForm operation="employee-settings" label="Save priority and share" className="mt-3">
                <input type="hidden" name="employeeId" value={employee.id} />
                <div className="grid gap-3 sm:grid-cols-2">
                  <Input name="priority" label="Assignment priority" type="number" min={1} max={2147483647} defaultValue={employee.priority ?? ""} />
                  <Input name="share" label="Payout share (%)" type="number" min={0} max={100} step=".01"
                    defaultValue={employee.share === null ? "" : employee.share / 100} />
                </div>
              </OperationForm>
              {employee.active && !employee.hasPassword && <OperationForm operation="employee-invite" label="Send password setup email" className="mt-3">
                <input type="hidden" name="employeeId" value={employee.id} />
                <p className="text-sm text-muted">Resending invalidates the previous setup link.</p>
              </OperationForm>}
              <OperationForm operation="employee-password" label={employee.hasPassword ? "Reset password" : "Set password"} className="mt-3">
                <input type="hidden" name="employeeId" value={employee.id} />
                <p className="text-sm text-muted">Resetting the password signs the contractor out on all devices.</p>
                <Input name="password" label="New password (at least 14 characters)" type="password"
                  autoComplete="new-password" required minLength={14} maxLength={256} />
              </OperationForm>
              <OperationForm operation="employee-state" label={employee.active ? "Deactivate contractor" : "Reactivate contractor"} className="mt-4">
                <input type="hidden" name="employeeId" value={employee.id} />
                {!employee.active && <input type="hidden" name="active" value="true" />}
              </OperationForm>
            </details>)}
          </div>
  </Panel>;
}

async function Coverage() {
  const db = getDb();
  const [staff, assignments] = await Promise.all([
    getStaff(),
    db.select().from(contractorZips).orderBy(asc(contractorZips.zip)),
  ]);
  const zipsByContractor = new Map<string, string[]>();
  for (const { employeeId, zip } of assignments) {
    const zips = zipsByContractor.get(employeeId) ?? [];
    zips.push(zip);
    zipsByContractor.set(employeeId, zips);
  }
  return <div className="grid gap-5">
    <ZipCoverageLookup />
    <Panel id="contractor-zip-directory" title="Contractor ZIP codes">
      {staff.length ? <ul className="grid gap-3">
        {staff.map(({ id, email, active }) => {
          const zips = zipsByContractor.get(id) ?? [];
          return <li key={id} className="rounded-xl border border-edge p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <h3 className="min-w-0 break-all font-semibold">{email}</h3>
              <span className="text-sm text-muted">{active ? "Active" : "Inactive"} · {zips.length} {zips.length === 1 ? "ZIP code" : "ZIP codes"}</span>
            </div>
            {zips.length ? <ul className="mt-3 flex flex-wrap gap-2" aria-label={"ZIP codes for " + email}>
              {zips.map((zip) => <li key={zip} className="rounded-md bg-cream px-2.5 py-1 text-sm tabular-nums">{zip}</li>)}
            </ul> : <p className="mt-2 text-sm text-muted">No ZIP codes added.</p>}
          </li>;
        })}
      </ul> : <p className="text-sm text-muted">No contractors have been added.</p>}
    </Panel>
  </div>;
}

async function Catalog({ showArchived }: { showArchived: boolean }) {
  const db = getDb();
  const [entries, itemExtras] = await Promise.all([
    db.select().from(catalog).where(or(inArray(catalog.kind, ["item", "extra"]), and(eq(catalog.kind, "service"), pickupAndDeliveryService))).orderBy(asc(catalog.sortOrder), asc(catalog.name)),
    db.select().from(catalogItemExtras),
  ]);
  const extras = entries.filter((entry) => entry.active && entry.kind === "extra");
  return <Panel id="catalog" title="Catalog and pricing">
      <Link href={showArchived ? "/admin?module=catalog" : "/admin?module=catalog&archived=1"} className="mb-4 inline-block text-sm underline">{showArchived ? "Hide archived entries" : "Show archived entries"}</Link>
      <details className="mb-4 rounded-lg border border-edge p-3">
        <summary className="mb-2 cursor-pointer font-semibold">New catalog entry</summary><CatalogEditor />
      </details>
      <div className="grid gap-2">
        {entries.filter((entry) => entry.active || showArchived).map((entry) => <details className="rounded-lg border border-edge p-3" key={entry.id}>
          <summary className="mb-2 cursor-pointer font-medium">{entry.name} · {entry.kind}{!entry.active && " · Inactive"}</summary>
          <CatalogEditor entry={entry} />
          {entry.kind === "item" && <div className="mt-4 border-t border-edge pt-4">
            {extras.length ? <OperationForm operation="item-extras" label="Save available extras">
              <input type="hidden" name="itemId" value={entry.id} />
              <fieldset className="grid gap-2">
                <legend className="mb-2 font-semibold">Available extras for {entry.name}</legend>
                {extras.map((extra) => <label key={extra.id} className="flex min-h-9 items-center gap-2 text-sm">
                  <input type="checkbox" name="extraIds" value={extra.id}
                    defaultChecked={itemExtras.some((link) => link.itemId === entry.id && link.extraId === extra.id)} />
                  {extra.name}{!extra.active && " (hidden from booking)"}
                </label>)}
              </fieldset>
            </OperationForm> : <p className="text-sm text-muted">Add an Extra to the catalog to assign it to this item.</p>}
          </div>}
        </details>)}
      </div>
    </Panel>;
}

