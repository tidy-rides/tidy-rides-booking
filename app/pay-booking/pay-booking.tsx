"use client";
import { Elements, PaymentElement, useElements, useStripe } from "@stripe/react-stripe-js";
import { loadStripe } from "@stripe/stripe-js/pure";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { bookingStripeAppearance } from "@/lib/integrations/stripe-appearance";

type Quote = { reference: string; status: string; total: number; currency: string; pickup: string; dropoff: string; timeZone: string; termsUrl: string; termsVersion: string | null; privacyUrl: string; stripeKey?: string; canPay: boolean };
async function requestPayment(token: string, action: "view" | "start", quote?: Quote) {
  const response = await fetch("/api/pay-booking", { method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store", body: JSON.stringify({ token, action, ...(action === "start" ? { termsAccepted: true, termsVersion: quote?.termsVersion, termsUrl: quote?.termsUrl } : {}) }) });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? "Unable to load payment.");
  return result;
}
function CardForm({ amount, onComplete }: { amount: string; onComplete: () => void }) {
  const stripe = useStripe(), elements = useElements();
  const [busy, setBusy] = useState(false), [ready, setReady] = useState(false), [error, setError] = useState("");
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!stripe || !elements || busy) return;
    setBusy(true); setError("");
    try {
      const result = await stripe.confirmPayment({ elements, redirect: "if_required", confirmParams: { return_url: window.location.origin + "/payment-return?result=complete" } });
      if (result.error) throw new Error(result.error.message ?? "Payment could not be completed.");
      onComplete();
    } catch (err) { setError(err instanceof Error ? err.message : "Unable to process payment."); } finally { setBusy(false); }
  }
  return <form onSubmit={submit} className="grid gap-4"><PaymentElement onReady={() => setReady(true)} onLoadError={() => setError("Unable to load secure payment fields. Reload the page.")} />
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    <Button type="submit" disabled={!stripe || !elements || !ready || busy}>{busy ? "Processing…" : "Pay " + amount}</Button></form>;
}
export function PayBooking() {
  const [token, setToken] = useState(""), [quote, setQuote] = useState<Quote | null>(null), [secret, setSecret] = useState("");
  const [accepted, setAccepted] = useState(false), [busy, setBusy] = useState(true), [error, setError] = useState(""), [submitted, setSubmitted] = useState(false);
  const stripe = useMemo(() => quote?.stripeKey ? loadStripe(quote.stripeKey) : null, [quote?.stripeKey]);
  useEffect(() => {
    const value = window.location.hash.slice(1);
    if (!/^[A-Za-z0-9_-]{43}$/.test(value)) { setError("Open your private payment link to continue."); setBusy(false); return; }
    setToken(value);
    requestPayment(value, "view").then(setQuote).catch((err) => setError(err.message)).finally(() => setBusy(false));
  }, []);
  async function start() {
    if (!accepted || !quote?.termsVersion) return;
    setBusy(true); setError("");
    try {
      const result = await requestPayment(token, "start", quote);
      if (result.paid || result.paymentPending) setSubmitted(true);
      else if (result.clientSecret) setSecret(result.clientSecret);
      else throw new Error("Payment unavailable.");
    } catch (err) { setError(err instanceof Error ? err.message : "Unable to prepare payment."); } finally { setBusy(false); }
  }
  const money = quote && new Intl.NumberFormat("en-US", { style: "currency", currency: quote.currency });
  const amount = quote && money ? money.format(quote.total / 10 ** (money.resolvedOptions().maximumFractionDigits ?? 2)) : "";
  const format = (date: string) => new Intl.DateTimeFormat("en-US", { timeZone: quote?.timeZone, dateStyle: "medium", timeStyle: "short" }).format(new Date(date));
  return <>
    {error && <p role="alert" className="rounded-lg bg-red-50 p-4 text-sm text-red-800">{error}</p>}
    {busy && !quote && <p>Loading booking…</p>}
    {quote && <section className="grid gap-5 rounded-xl border border-edge bg-white p-6">
      <div><p className="text-sm text-muted">Booking total</p><h2 className="text-3xl font-semibold">{amount}</h2></div>
      <dl className="grid gap-3 sm:grid-cols-2"><div><dt className="text-sm text-muted">Pick-up</dt><dd>{format(quote.pickup)}</dd></div><div><dt className="text-sm text-muted">Drop-off by</dt><dd>{format(quote.dropoff)}</dd></div></dl>
      {submitted || ["confirmed", "in_progress", "completed"].includes(quote.status) ? <p role="status">{submitted ? "Payment submitted. Your booking is confirmed once Stripe verifies your payment." : "Your booking is confirmed. Thank you!"}</p>
      : !quote.canPay ? <p>This booking is no longer available for payment. Please contact Tidy Rides.</p>
      : secret && stripe ? <Elements stripe={stripe} options={{ clientSecret: secret, appearance: bookingStripeAppearance }}><CardForm amount={amount} onComplete={() => { setSubmitted(true); void requestPayment(token, "start", quote).catch(() => undefined); }} /></Elements>
      : <><label className="flex items-start gap-2 text-sm"><input type="checkbox" required checked={accepted} onChange={(event) => setAccepted(event.target.checked)} /><span>I accept the <a className="underline" href={quote.termsUrl} target="_blank" rel="noopener noreferrer">Terms &amp; Conditions</a> ({quote.termsVersion}) and confirm that I have read and agree to them.</span></label>
        <Button type="button" disabled={!accepted || busy} onClick={start}>{busy ? "Preparing…" : "Continue to secure payment"}</Button></>}
      <a href={quote.privacyUrl} className="text-sm underline" target="_blank" rel="noopener noreferrer">Privacy Policy</a>
      <a href={"/manage-booking#" + token} className="text-sm underline">Manage booking</a>
    </section>}
    <a href="mailto:tidyridesco@gmail.com" className="text-sm underline">Need help? Email Tidy Rides</a>
  </>;
}
