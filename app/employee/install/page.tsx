import Link from "next/link";
import { CopyInstallLink, EmployeeInstallButton } from "@/components/portal/employee-app";

export default function EmployeeInstallPage() {
  return <main className="mx-auto max-w-2xl px-5 py-8 sm:py-12">
    <Link className="text-sm font-medium underline underline-offset-4" href="/employee/login">Employee sign-in</Link>
    <div className="mt-6 flex items-center gap-4">
      {/* The actual device icon, not a decorative stock image. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/employee-app/icon-192.png?v=2" alt="" width={72} height={72} className="rounded-2xl shadow-sm" />
      <div>
        <h1 className="font-serif text-3xl font-semibold tracking-tight sm:text-4xl">Install Tidy Rides</h1>
        <p className="mt-1 text-sm text-muted">Employee app · Manage your schedule and assigned jobs.</p>
      </div>
    </div>
    <div className="mt-6 rounded-xl border border-edge bg-white p-5"><EmployeeInstallButton /></div>
    <div className="mt-5 grid gap-4 sm:grid-cols-2">
      <section id="android" className="rounded-xl border border-edge bg-white p-5 scroll-mt-4">
        <h2 className="text-xl font-semibold">Android</h2>
        <p className="mt-1 text-sm text-muted">Use Google Chrome.</p>
        <ol className="mt-4 list-decimal space-y-2 pl-5 text-sm leading-relaxed">
          <li>Open this page in Chrome.</li>
          <li>Tap Install Tidy Rides above, or open Chrome’s three-dot menu.</li>
          <li>Choose Install app or Add to Home screen, then confirm.</li>
        </ol>
        <CopyInstallLink platform="android" />
      </section>
      <section id="ios" className="rounded-xl border border-edge bg-white p-5 scroll-mt-4">
        <h2 className="text-xl font-semibold">iPhone &amp; iPad</h2>
        <p className="mt-1 text-sm text-muted">Use Safari.</p>
        <ol className="mt-4 list-decimal space-y-2 pl-5 text-sm leading-relaxed">
          <li>Open this page in Safari.</li>
          <li>Tap Share, then Add to Home Screen.</li>
          <li>If shown, enable Open as Web App, then tap Add.</li>
        </ol>
        <CopyInstallLink platform="ios" />
      </section>
    </div>
    <p className="mt-5 text-sm leading-relaxed text-muted">Open Tidy Rides from your home screen and sign in with your employee account. An internet connection is required to view jobs, update statuses and upload photos.</p>
    <Link href="/employee" className="mt-5 inline-flex min-h-11 items-center rounded-lg bg-forest px-5 py-2 text-sm font-semibold text-white">Open employee portal</Link>
  </main>;
}
