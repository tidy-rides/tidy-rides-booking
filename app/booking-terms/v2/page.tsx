import { BookingTermsContent } from "@/components/booking-terms-content";

export default function Page() {
  return <main className="mx-auto max-w-2xl px-5 py-12">
    <a href="/book" className="text-sm underline">Back to booking</a>
    <h1 className="my-5 font-serif text-4xl">Booking terms</h1>
    <BookingTermsContent />
  </main>;
}
