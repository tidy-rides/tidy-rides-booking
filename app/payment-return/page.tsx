import { BookingBrand } from "@/components/booking-brand";
import "@/components/booking.css";

export default async function Page({ searchParams }: { searchParams: Promise<{ result?: string }> }) {
  const { result } = await searchParams;
  return <div className="tidy-booking booking-branded booking-standalone-task"><main className="mx-auto max-w-xl px-5 py-14">
    <BookingBrand />
    <h1 className="mt-5 font-serif text-4xl">{result === "complete" ? "Payment submitted" : "Checkout closed"}</h1>
    <p className="my-4 text-muted">{result === "complete"
      ? "Your booking will appear in your account once the payment is confirmed. Sign in with the email you used to book."
      : "If you still have the booking form open, return to it to resume checkout."}</p>
    <a className="underline" href="/sign-in">Open my account</a>
  </main></div>;
}
