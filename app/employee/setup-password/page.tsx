import type { Metadata } from "next";
import { SetupPasswordForm } from "./form";

export const metadata: Metadata = { title: "Set your contractor password | Tidy Rides", robots: { index: false, follow: false } };

export default function Page() {
  return <main className="mx-auto max-w-md px-5 py-12">
    <img src="/employee-app/icon-192.png?v=2" width={64} height={64} alt="Tidy Rides" className="mb-5 rounded-2xl" />
    <h1 className="mb-3 font-serif text-4xl">Set your password</h1>
    <p className="mb-5 text-sm text-muted">Welcome to Tidy Rides! Choose a password for your contractor account.</p>
    <div className="rounded-xl border border-edge bg-white p-5"><SetupPasswordForm /></div>
    <a href="/employee/login" className="mt-5 inline-block text-sm underline">Already set your password? Sign in</a>
  </main>;
}
