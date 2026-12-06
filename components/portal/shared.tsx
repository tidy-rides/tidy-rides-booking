import { Temporal } from "@js-temporal/polyfill";
import type { ComponentProps, ReactNode } from "react";
import { logout } from "@/app/sign-in/actions";
import { bookingConfig } from "@/lib/booking/config";
import { Button } from "@/components/ui/button";

export const fieldClass = "min-w-0 rounded-lg border border-edge bg-white px-3 py-2";

export function Input({ label, ...props }: ComponentProps<"input"> & { label: string }) {
  return <label className="grid content-start gap-1 text-sm font-medium">{label}<input {...props} className={fieldClass} /></label>;
}

export function Select({ label, children, ...props }: ComponentProps<"select"> & { label: string }) {
  return <label className="grid content-start gap-1 text-sm font-medium">{label}<select {...props} className={fieldClass}>{children}</select></label>;
}

export function Toggle({ label, checked = false }: { label: string; checked?: boolean }) {
  return <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="active" defaultChecked={checked} /> {label}</label>;
}

export function DateFields({ shift }: { shift?: { startsAt: Date; endsAt: Date } } = {}) {
  const zone = process.env.BOOKING_TIME_ZONE || "UTC";
  const local = (value?: Date) => value && Temporal.Instant.fromEpochMilliseconds(value.getTime())
    .toZonedDateTimeISO(zone).toPlainDateTime().toString({ smallestUnit: "minute" });
  return <div className="grid gap-3 sm:grid-cols-2">
    <Input label={"Starts at (" + zone + ")"} name="startsAt" type="datetime-local" defaultValue={local(shift?.startsAt)} step={60} required />
    <Input label={"Ends at (" + zone + ")"} name="endsAt" type="datetime-local" defaultValue={local(shift?.endsAt)} step={60} required />
  </div>;
}

export function rangeLabel(startsAt: Date, endsAt: Date) {
  return new Intl.DateTimeFormat("en", {
    timeZone: bookingConfig()?.timeZone ?? "UTC",
    dateStyle: "medium", timeStyle: "short",
  }).formatRange(startsAt, endsAt);
}

export function moneyLabel(total: number, currency: string) {
  const format = new Intl.NumberFormat("en", { style: "currency", currency });
  return format.format(total / 10 ** (format.resolvedOptions().maximumFractionDigits ?? 2));
}

export function displayStatus(value: string) {
  const text = value.replaceAll("_", " ");
  return text[0].toUpperCase() + text.slice(1);
}

export function Portal({ title, email, children, links }: {
  title: string; email: string; children: ReactNode; links?: { href: string; label: string }[];
}) {
  return <>
    <header className="border-b border-edge bg-white">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-5 py-4">
        <a href="/book" className="font-serif text-2xl font-semibold">Tidy Rides</a>
        <form action={logout}><Button type="submit" className="border border-edge bg-white text-ink hover:bg-cream">Sign out</Button></form>
      </div>
    </header>
    <main className="mx-auto max-w-6xl px-5 py-9">
      <h1 className="font-serif text-4xl font-semibold tracking-tight">{title}</h1>
      <p className="mt-2 text-muted">{email}</p>
      {links && <nav aria-label="Portal sections" className="mt-5 flex flex-wrap gap-4 text-sm font-semibold">
        {links.map(({ href, label }) => <a className="underline underline-offset-4" href={href} key={href}>{label}</a>)}
      </nav>}
      <div className="mt-7 grid gap-6">{children}</div>
    </main>
  </>;
}

export function Panel({ title, children, id }: { title: string; children: ReactNode; id?: string }) {
  return <section id={id} className="min-w-0 rounded-xl border border-edge bg-white p-5 sm:p-6">
    <h2 className="mb-4 text-xl font-semibold">{title}</h2>{children}
  </section>;
}

export function pageNumber(value: string | undefined) {
  return value && /^\d{1,5}$/.test(value) ? Math.max(1, Number(value)) : 1;
}

export function Pagination({ page, next, href = "" }: { page: number; next: boolean; href?: string }) {
  return (page > 1 || next) && <nav className="mt-5 flex gap-4" aria-label="Booking pages">
    {page > 1 && <a href={(href ? href + "&" : "?") + "page=" + (page - 1)} className="underline">Previous page</a>}
    {next && <a href={(href ? href + "&" : "?") + "page=" + (page + 1)} className="underline">Next page</a>}
  </nav>;
}
