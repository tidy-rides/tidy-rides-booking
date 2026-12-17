"use client";

import { useMemo, useRef, useState } from "react";
import { CheckoutElementsProvider, PaymentElement, useCheckoutElements } from "@stripe/react-stripe-js/checkout";
import { loadStripe } from "@stripe/stripe-js/pure";
import { Button } from "./ui/button";

function CardFields({ amount, onSubmitted, onRetry }: { amount: string; onSubmitted: () => void; onRetry: () => void }) {
  const state = useCheckoutElements();
  const inFlight = useRef(false);
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState("");
  const [complete, setComplete] = useState(false);

  if (state.type === "loading") return <p role="status">Loading secure card payment…</p>;
  if (state.type === "error") return <>
    <p role="alert" className="booking-error">Secure payment could not load. Your appointment is temporarily held.</p>
    <Button type="button" className="booking-submit" onClick={onRetry}>Retry secure payment</Button>
  </>;
  const { checkout } = state;

  async function pay() {
    if (inFlight.current || !checkout.canConfirm || !complete) return;
    inFlight.current = true;
    setProcessing(true);
    setError("");
    try {
      const result = await checkout.confirm({ redirect: "if_required" });
      if (result.type === "error") setError(result.error.message || "Payment could not be completed. Try again.");
      else onSubmitted();
    } catch {
      setError("Payment could not be verified. Wait a moment and try again.");
    } finally {
      inFlight.current = false;
      setProcessing(false);
    }
  }

  return <>
    <PaymentElement onChange={(event) => setComplete(event.complete)}
      onLoadError={() => setError("The card fields could not load. Check your connection and try again.")} />
    <Button type="button" className="booking-submit" disabled={!checkout.canConfirm || !complete || processing} onClick={pay}>
      {processing ? "Processing payment…" : "Pay " + amount}
    </Button>
    {error && <p role="alert" className="booking-error">{error}</p>}
  </>;
}

export function StripeCardPayment({ stripeKey, clientSecret, amount, onSubmitted }: {
  stripeKey: string; clientSecret: string; amount: string; onSubmitted: () => void;
}) {
  const [attempt, setAttempt] = useState(0);
  const stripe = useMemo(() => loadStripe(stripeKey), [stripeKey, attempt]);
  const options = useMemo(() => ({ clientSecret }), [clientSecret]);
  return <CheckoutElementsProvider key={attempt} stripe={stripe} options={options}>
    <CardFields amount={amount} onSubmitted={onSubmitted} onRetry={() => setAttempt((previous) => previous + 1)} />
  </CheckoutElementsProvider>;
}
