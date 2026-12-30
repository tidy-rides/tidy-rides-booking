import { BookingTermsV3Content } from "@/components/booking-terms-v3-content";

export default function Page() {
  return <main className="mx-auto max-w-2xl px-5 py-12">
    <a href="/book" className="text-sm underline">Back to booking</a>
    <h1 className="my-5 font-serif text-4xl">Terms &amp; Conditions</h1>
    <p className="mb-5 text-sm text-muted">Version v3</p>
    <BookingTermsV3Content />
  </main>;
}
