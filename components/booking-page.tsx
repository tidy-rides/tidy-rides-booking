import { paymentMethods, stripePublishableKey } from "@/lib/integrations/payments";
import { smsEnabled } from "@/lib/integrations/providers";
import { bookingConfig } from "@/lib/booking/config";
import { listCatalog, listItemExtras } from "@/lib/booking/service";
import { BookingForm } from "./booking-form";
import { BookingBrand } from "./booking-brand";
import "./booking.css";

export async function BookingPage({ embedded = false }: { embedded?: boolean }) {
  const config = bookingConfig();
  const methods = paymentMethods();
  const enabled = config && (methods.cash || methods.card);
  const [catalog, itemExtras] = enabled
    ? await Promise.all([listCatalog(), listItemExtras()]).catch(() => [[], []] as const)
    : [[], []] as const;
  const publicIds = new Set(catalog.map(({ id }) => id));
  const extraAssignments = itemExtras.filter(({ itemId, extraId }) => publicIds.has(itemId) && publicIds.has(extraId));
  const ready = ["service", "item"].every((kind) => catalog.some((row) => row.kind === kind));
  return <div className={"tidy-booking booking-branded" + (embedded ? " booking-embedded" : "")}>
    <header className="booking-header">
      <div className="booking-nav-frame">
        <BookingBrand embedded={embedded} />
        {!embedded && <nav aria-label="Main"><a className="booking-nav-current" href="#book">Book now</a></nav>}
      </div>
    </header>
    <main>
      <div className="booking-intro">
        <h1>Cleaner seats. Happier rides.</h1>
        <span className="booking-tagline">Made for the Messy Years.</span>
        <p>Professional car seat and stroller cleaning with convenient pickup and delivery. Choose your items, pick a date and book in about a minute.</p>
        <p className="booking-contact">Questions about booking? <a href="tel:+19492090293">Call</a> or <a href="sms:+19492090293">text</a> us at <a href="tel:+19492090293">949 209 0293</a>.</p>
      </div>
      <div className="booking-category"><span>Car Seat and Stroller Cleaning</span></div>
      <div id="book" className="booking-shell">
        {config && ready ? <BookingForm catalog={catalog} extraAssignments={extraAssignments} config={config} methods={methods} smsAvailable={smsEnabled()} stripeKey={!embedded && methods.card ? stripePublishableKey() : undefined} /> : (
          <section className="booking-card booking-unavailable">
            <h2 className="text-lg font-semibold">Online booking is currently unavailable</h2>
            <p className="mt-2 text-muted">Please check back later for appointments.</p>
          </section>
        )}
      </div>
    </main>
  </div>;
}
