import { appointmentTimeLabel, dropoffAt } from "@/lib/booking/appointment-times";
import type { ReactNode } from "react";
import type { appointmentWindows, bookings } from "@/lib/db/schema";
import { jobSteps, jobPhotoKind } from "@/lib/booking/progress";
import { JobPhotoInput } from "./job-photo-input";
import { JobGallery } from "./job-gallery";
import { contractorPayout } from "@/lib/booking/price";
import { OperationForm } from "./form";
import { displayStatus, moneyLabel } from "./shared";

export function bookingEarnings(booking: typeof bookings.$inferSelect, payoutRate: number | null) {
  return ["cancelled", "awaiting_payment"].includes(booking.status) || booking.paymentStatus === "refunded" ? 0 : contractorPayout(booking, booking.completedPayoutBasisPoints ?? payoutRate);
}

export function BookingCard({ booking, window, showContact, showPayment, payoutRate, showPhotos, children }: {
  booking: typeof bookings.$inferSelect; window: typeof appointmentWindows.$inferSelect;
  showContact?: boolean; showPayment?: boolean; payoutRate?: number | null; showPhotos?: boolean; children?: ReactNode;
}) {
  const payout = payoutRate === undefined ? undefined : bookingEarnings(booking, payoutRate);
  return <article className="grid gap-3 border-t border-edge py-4 first:border-t-0">
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <h3 className="text-lg font-semibold">Pick-up: {appointmentTimeLabel(window.startsAt)}</h3>
      <span className="rounded-full bg-cream px-3 py-1 text-sm font-medium">{booking.paymentStatus === "refunded" ? "Refunded" : booking.status === "cancelled" ? "Cancelled" : jobSteps[booking.jobStep - 1]?.label ?? (booking.adminCreated && booking.status === "awaiting_payment" ? "Draft — pending payment" : displayStatus(booking.status))}</span>
      {payout !== undefined && <span className="ml-auto font-semibold text-right">Cleaner earnings: {payout === null ? "Not set" : moneyLabel(payout, booking.currency)}</span>}
    </div>
    <p className="text-sm font-medium">Drop-off by: {appointmentTimeLabel(dropoffAt(window.startsAt))}</p>
    <p className="text-sm text-muted">Reference <span className="break-all">{booking.id}</span></p>
    <ul className="grid gap-1 text-sm">
      {booking.lines.map((line) => <li key={line.attachedTo ? line.attachedTo.itemId + ":" + line.attachedTo.unit + ":" + line.id : line.id}>
        {line.quantity > 1 && line.quantity + " × "}{line.name}
        {line.makeModels?.map((model, i) => <span className="block text-muted" key={i}>Item {i + 1}: {model}</span>)}
        {line.attachedTo && <span className="text-muted"> · {line.attachedTo.itemName} {line.attachedTo.unit}</span>}
      </li>)}
    </ul>
    {showContact && <div className="grid gap-1 text-sm">
      <p>{booking.name} · {booking.phone}</p><p>{booking.address}{booking.additionalContact?.apartment && ", " + booking.additionalContact.apartment}, {booking.serviceZip ?? window.zip}</p>
      {booking.additionalContact?.secondaryPhone && <p>Secondary phone {booking.additionalContact.secondaryPhone}</p>}
      {booking.additionalContact?.secondaryEmail && <p>Secondary email {booking.additionalContact.secondaryEmail}</p>}
      {booking.notes && <p className="whitespace-pre-wrap break-words text-muted">{booking.notes}</p>}
    </div>}
    {showPayment && <div className="text-sm">
      <p>{moneyLabel(booking.total, booking.currency)} · {(booking.adminCreated && booking.paymentMethod === "cash" ? "Offline" : displayStatus(booking.paymentMethod))} · {displayStatus(booking.paymentStatus)}</p>
      {booking.promoCode && <dl className="my-2 grid gap-1 rounded-lg bg-cream p-3">
        <div className="flex justify-between gap-2"><dt>Promo code</dt><dd className="font-semibold">{booking.promoCode} ({booking.promoKind === "percentage" ? (booking.promoValue ?? 0) / 100 + "%" : moneyLabel(booking.promoValue ?? 0, booking.currency)})</dd></div>
        <div className="flex justify-between gap-2"><dt>Original subtotal (before tax and tip)</dt><dd>{moneyLabel(booking.total - booking.tax - booking.tip + booking.discountAmount, booking.currency)}</dd></div>
        <div className="flex justify-between gap-2"><dt>Discount</dt><dd>−{moneyLabel(booking.discountAmount, booking.currency)}</dd></div>
        <div className="flex justify-between gap-2"><dt>Tax / tip</dt><dd>{moneyLabel(booking.tax, booking.currency)} / {moneyLabel(booking.tip, booking.currency)}</dd></div>
        <div className="flex justify-between gap-2 font-semibold"><dt>Final total</dt><dd>{moneyLabel(booking.total, booking.currency)}</dd></div>
      </dl>}
      {booking.transportFee !== null && <p>Transport {moneyLabel(booking.transportFee, booking.currency)} · Tip {moneyLabel(booking.tip, booking.currency)}</p>}
      {booking.paidAt && <p>Payment recorded {new Intl.DateTimeFormat("en", { dateStyle: "medium", timeZone: "UTC" }).format(booking.paidAt)}</p>}
      {booking.refundedAmount > 0 && <p>Refunded {moneyLabel(booking.refundedAmount, booking.currency)}</p>}
    </div>}
    {showPhotos && <JobGallery bookingId={booking.id} />}
    {children}
  </article>;
}

export function ProgressForm({ id, status, jobStep, paymentStatus }: { id: string; status: string; jobStep: number; paymentStatus?: string }) {
  const next = jobSteps[jobStep];
  if (paymentStatus === "refunded" || !next || (status !== "confirmed" && status !== "in_progress")) return null;
  return <OperationForm key={id + ":" + jobStep} operation="progress" label={next.label}>
    <input type="hidden" name="bookingId" value={id} />
    <input type="hidden" name="step" value={jobStep + 1} />
    {jobPhotoKind(jobStep + 1) && <JobPhotoInput kind={jobPhotoKind(jobStep + 1)!} />}
  </OperationForm>;
}

