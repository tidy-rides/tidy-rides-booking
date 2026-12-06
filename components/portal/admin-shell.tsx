
import type { ReactNode } from "react";
import Link from "next/link";
import { logout } from "@/app/sign-in/actions";
import { Button } from "@/components/ui/button";

const modules = [
  ["dashboard", "Dashboard"],
  ["jobs", "Bookings"],
  ["requests", "Change requests"],
  ["contractors", "Contractors"],
  ["schedule", "Shift calendar"],
  ["windows", "Appointment windows"],
  ["reports", "Reports"],
  ["coverage", "ZIP coverage"],
  ["catalog", "Catalog and pricing"],
] as const;

export function AdminShell({ selected, email, children }: { selected: string; email: string; children: ReactNode }) {
  const current = modules.find(([id]) => id === selected) ?? modules[0];
  return <div className="min-h-screen bg-cream">
    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-edge bg-white px-4 py-3 sm:px-7">
      <Link href="/admin" className="font-serif text-2xl font-semibold">Tidy Rides</Link>
      <div className="flex flex-wrap items-center gap-3 sm:gap-5">
        <span className="break-all text-sm text-muted">{email}</span>
        <form action={logout}><Button type="submit" className="border border-edge bg-white text-ink hover:bg-cream">Sign out</Button></form>
      </div>
    </header>
    <div className="mx-auto grid max-w-[100rem] md:grid-cols-[14rem_minmax(0,1fr)]">
      <aside className="border-b border-edge bg-white p-3 md:min-h-[calc(100vh-4rem)] md:border-r md:border-b-0 md:p-4">
        <nav aria-label="Admin modules" className="grid grid-cols-2 gap-1 md:sticky md:top-4 md:grid-cols-1">
          {modules.map(([id, label]) => <Link key={id} href={id === "dashboard" ? "/admin" : "/admin?module=" + id}
            prefetch={false} aria-current={current[0] === id ? "page" : undefined}
            className={"flex min-h-11 items-center gap-2 rounded-lg px-2.5 py-2 text-sm font-medium " +
              (current[0] === id ? "bg-ink text-white" : "text-muted hover:bg-cream hover:text-ink")}>
            {label}
          </Link>)}
        </nav>
      </aside>
      <main className="min-w-0 p-4 sm:p-7 lg:p-9">
        <h1 className="mb-5 font-serif text-4xl font-semibold tracking-tight">{current[1]}</h1>
        {children}
      </main>
    </div>
  </div>;
}
