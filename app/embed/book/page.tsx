import type { Metadata } from "next";
import { BookingPage } from "@/components/booking-page";

export const metadata: Metadata = { title: "Book your cleaning | Tidy Rides", icons: { icon: "/brand/tidy-rides-logo.webp" } };

export const dynamic = "force-dynamic";

export default function Page() {
  return <BookingPage embedded />;
}
