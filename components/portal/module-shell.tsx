import type { ReactNode } from "react";
import Link from "next/link";
import { logoutEmployee } from "@/app/employee/login/actions";
import { Button } from "@/components/ui/button";

export function ModuleShell({ selected, email, children, modules, base, label }: {
  selected: string; email: string; children: ReactNode; modules: readonly (readonly [string, string])[];
  base: string; label: string;
}) {
  const current = modules.find(([id]) => id === selected) ?? modules[0];
  return <div className="min-h-screen bg-cream">
    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-edge bg-white px-4 py-3 sm:px-7">
      <Link href={base} className="font-serif text-2xl font-semibold">Tidy Rides</Link>
      <div className="flex flex-wrap items-center gap-3 sm:gap-5">
        <span className="break-all text-sm text-muted">{email}</span>
        <form action={logoutEmployee}><Button type="submit" className="border border-edge bg-white text-ink hover:bg-cream">Sign out</Button></form>
      </div>
    </header>
    <div className="mx-auto grid max-w-[100rem] md:grid-cols-[14rem_minmax(0,1fr)]">
      <aside className="border-b border-edge bg-white p-3 md:min-h-[calc(100vh-4rem)] md:border-r md:border-b-0 md:p-4">
        <nav aria-label={label} className="grid grid-cols-2 gap-1 md:sticky md:top-4 md:grid-cols-1">
          {modules.map(([id, label]) => <Link key={id} href={id === modules[0][0] ? base : base + "?module=" + id}
            prefetch={false} aria-current={current[0] === id ? "page" : undefined}
            className={"flex min-h-11 items-center gap-2 rounded-lg px-2.5 py-2 text-sm font-medium " +
              (current[0] === id ? "bg-ink text-white" : "text-muted hover:bg-cream hover:text-ink")}>
            {label}
          </Link>)}
          <Link href="/employee/install" prefetch={false} className="flex min-h-11 items-center rounded-lg px-2.5 py-2 text-sm font-medium text-muted hover:bg-cream hover:text-ink">Install employee app</Link>
        </nav>
      </aside>
      <main className="min-w-0 p-4 sm:p-7 lg:p-9">
        <h1 className="mb-5 font-serif text-4xl font-semibold tracking-tight">{current[1]}</h1>
        {children}
      </main>
    </div>
  </div>;
}
