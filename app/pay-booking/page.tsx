import type { Metadata } from "next";
import { PayBooking } from "./pay-booking";
import { BookingBrand } from "@/components/booking-brand";
import "@/components/booking.css";
export const metadata: Metadata = { title: "Pay your booking | Tidy Rides", robots: { index: false, follow: false } };
export default function Page() {
  return <div className="tidy-booking booking-branded booking-standalone-task"><main className="mx-auto grid min-h-screen max-w-xl content-start gap-6 px-5 py-10 sm:py-16">
    <header className="border-b border-edge pb-5"><BookingBrand /><h1 className="mt-4 font-serif text-4xl font-semibold">Pay your booking</h1></header>
    <PayBooking />
  </main></div>;
}
