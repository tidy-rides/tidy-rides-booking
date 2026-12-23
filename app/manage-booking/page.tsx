import type { Metadata } from "next";
import { ManageBooking } from "./manage-booking";

export const metadata: Metadata = { title: "Manage your booking | Tidy Rides", robots: { index: false, follow: false } };

export default function Page() {
  return <main className="mx-auto grid min-h-screen max-w-2xl content-start gap-6 px-5 py-10 sm:py-16">
    <header className="border-b border-edge pb-5">
      <span className="font-serif text-2xl font-semibold">Tidy Rides</span>
      <h1 className="mt-4 font-serif text-4xl font-semibold">Manage your booking</h1>
    </header>
    <ManageBooking />
  </main>;
}
