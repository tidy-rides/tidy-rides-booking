"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";

export const employeeModules = [
  ["availability", "Availability"],
  ["coverage", "Service ZIP Codes"],
  ["jobs", "Assigned Jobs"],
  ["notifications", "Notifications"],
] as const;

type Module = typeof employeeModules[number][0] | "profile";

const control = "flex size-11 shrink-0 items-center justify-center rounded-xl border border-edge bg-white text-ink hover:bg-cream";

function Icon({ name }: { name: "menu" | "close" | "profile" }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" width="23" height="23" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    {name === "menu" ? <path d="M4 6h16M4 12h16M4 18h16" />
      : name === "close" ? <path d="m6 6 12 12M18 6 6 18" />
      : <><circle cx="12" cy="8" r="3.5" /><path d="M4.5 20a7.5 7.5 0 0 1 15 0" /></>}
  </svg>;
}

function Navigation({ selected, close }: { selected: Module; close?: () => void }) {
  return <nav aria-label="Employee modules" className="grid gap-1">
    {employeeModules.map(([id, label]) => <Link key={id} href={id === "availability" ? "/employee" : "/employee?module=" + id}
      prefetch={false} onClick={close} aria-current={selected === id ? "page" : undefined}
      className={"flex min-h-12 items-center rounded-xl px-3.5 py-2.5 text-sm font-semibold " +
        (selected === id ? "bg-forest text-white" : "text-ink hover:bg-cream")}>{label}</Link>)}
    <div className="my-3 border-t border-edge" />
    <Link href="/employee/install" prefetch={false} onClick={close}
      className="flex min-h-11 items-center rounded-xl px-3.5 py-2 text-sm font-medium text-muted hover:bg-cream">Install employee app</Link>
  </nav>;
}

export function EmployeeShell({ selected, email, displayName, children }: { selected: Module; email: string; displayName: string | null; children: ReactNode }) {
  const drawer = useRef<HTMLDialogElement>(null);
  const title = useId();
  const dialogId = useId();
  const [open, setOpen] = useState(false);
  const close = () => drawer.current?.close();

  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 768px)");
    function resize() { if (desktop.matches) drawer.current?.close(); }
    desktop.addEventListener("change", resize);
    return () => desktop.removeEventListener("change", resize);
  }, []);
  useEffect(() => { drawer.current?.close(); }, [selected]);

  return <div className="min-h-dvh bg-cream">
    <header className="sticky top-0 z-20 flex items-center gap-2 border-b border-edge bg-white px-3 py-3 sm:px-6">
      <button type="button" aria-label="Open employee menu" aria-haspopup="dialog" aria-expanded={open} aria-controls={dialogId}
        className={control + " md:hidden"} onClick={() => { drawer.current?.showModal(); setOpen(true); }}><Icon name="menu" /></button>
      <Link href="/employee?module=profile" prefetch={false} aria-label="My profile" aria-current={selected === "profile" ? "page" : undefined}
        className={control + (selected === "profile" ? " border-forest bg-cream" : "")}><Icon name="profile" /></Link>
      <Link href="/employee" className="ml-1 min-w-0 truncate font-serif text-2xl font-semibold">Tidy Rides</Link>
      <span className="ml-auto hidden max-w-72 truncate text-sm text-muted sm:block">{displayName || email}</span>
    </header>
    <dialog ref={drawer} id={dialogId} aria-labelledby={title}
      className="fixed inset-y-0 left-0 m-0 h-dvh max-h-none w-[min(19rem,88vw)] max-w-none overflow-y-auto overscroll-contain border-r border-edge bg-white p-0 text-ink shadow-xl backdrop:bg-black/45"
      onClose={() => setOpen(false)} onClick={(event) => { if (event.target === drawer.current) close(); }}>
      <div className="min-h-full px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))]">
        <div className="mb-5 flex items-center justify-between gap-2">
          <h2 id={title} className="font-serif text-2xl font-semibold">Tidy Rides</h2>
          <button type="button" aria-label="Close employee menu" className={control} onClick={close}><Icon name="close" /></button>
        </div>
        <Link href="/employee?module=profile" prefetch={false} onClick={close} className="mb-5 flex min-w-0 items-center gap-3 rounded-xl bg-cream p-3">
          <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-white text-forest"><Icon name="profile" /></span>
          <span className="min-w-0"><span className="block truncate text-sm font-semibold">{displayName || "My profile"}</span><span className="block truncate text-xs text-muted">{email}</span></span>
        </Link>
        <Navigation selected={selected} close={close} />
      </div>
    </dialog>
    <div className="mx-auto grid max-w-[100rem] md:grid-cols-[15rem_minmax(0,1fr)]">
      <aside className="hidden border-r border-edge bg-white p-4 md:block md:min-h-[calc(100dvh-4.25rem)]">
        <div className="sticky top-24"><Navigation selected={selected} /></div>
      </aside>
      <main className="min-w-0 p-4 sm:p-7 lg:p-9">
        <h1 className="mb-5 font-serif text-3xl font-semibold tracking-tight sm:text-4xl">{selected === "profile" ? "My profile" : employeeModules.find(([id]) => id === selected)?.[1]}</h1>
        {children}
      </main>
    </div>
  </div>;
}
