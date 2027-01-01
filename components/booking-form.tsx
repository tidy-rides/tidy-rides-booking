"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { catalog as catalogTable } from "@/lib/db/schema";
import { formatUsPhoneNumber, normalizePhoneNumber } from "@/lib/booking/phone";
import { itemTotal, maxTip, promoDiscount, taxFor, tipForPercentage } from "@/lib/booking/price";
import { BookingTermsDialog } from "./booking-terms-dialog";
import { BookingCalendar } from "./booking-calendar";
import { BookingIcon } from "./booking-icons";
import { PrivateLink } from "./portal/private-link";
import { Button } from "./ui/button";
import { Elements, PaymentElement, useElements, useStripe } from "@stripe/react-stripe-js";
import { loadStripe } from "@stripe/stripe-js/pure";
import { bookingStripeAppearance } from "@/lib/integrations/stripe-appearance";

type Catalog = readonly (typeof catalogTable.$inferSelect)[];
type ItemUnit = { extras: string[]; makeModel: string };
type Window = { id: string; startsAt: string; dropoff: string };
const publicTipPercentages = [0, 15, 20] as const;
const itemIcons: Record<string, string> = {
  "Infant Car Seat": "seat", "Convertible Car Seat": "seat", "Booster Seat": "seat",
  "Doona": "stroller", "Single Stroller": "stroller", "Double Stroller": "stroller", "Stroller Bassinet": "stroller",
  "Stroller": "stroller", "Car Seat Base": "base", "Travel System": "stroller",
};
function MakeModelHelp() {
  const [open, setOpen] = useState(false);
  return <span className="relative inline-flex group">
    <button type="button" aria-label="Why we ask for make and model" aria-expanded={open}
      onClick={() => setOpen((value) => !value)} onKeyDown={(event) => { if (event.key === "Escape") setOpen(false); }}
      className="inline-flex h-6 w-6 items-center justify-center rounded-full border border-edge text-sm font-semibold">?</button>
    <span role="tooltip" className={(open ? "block" : "hidden group-hover:block group-focus-within:block") + " absolute right-0 top-full z-10 mt-1 w-60 rounded-lg border border-edge bg-white p-3 text-xs font-normal shadow-lg"}>
      We ask to ensure that we clean your car seat in line with the safety protocols of the manufacturer
    </span>
  </span>;
}
function Section({ title, children }: { title: string; children: ReactNode }) {
  return <section className="booking-section"><h2>{title}</h2>{children}</section>;
}

const questions = [
  ["How does pickup and delivery work?", "Choose Pickup & Delivery and enter the address where we should collect and return your items."],
  ["How long does cleaning take?", "We’ll confirm the return timing for your order after pickup."],
  ["What products do you use?", "If you have a product sensitivity or specific care instructions, add them to your booking notes."],
  ["Which areas do you serve?", "Enter your ZIP code and check availability to see appointment windows in your area."],
  ["Can I reschedule my booking online?", "You can request a change before your appointment starts. A new time is subject to availability."],
];

type BookingFormProps = {
  catalog: Catalog;
  extraAssignments: { itemId: string; extraId: string }[];
  methods: { cash: boolean; card: boolean };
  smsAvailable: boolean;
  admin?: boolean;
  stripeKey?: string;
  config: { currency: string; scale: number; timeZone: string; termsUrl: string; termsVersion: string; privacyUrl: string; useTermsDialog: boolean; taxBasisPoints: number };
};

export function BookingForm(props: BookingFormProps) {
  // Elements needs a valid provisional amount before the customer chooses any items.
  // Use a real minimum catalog quote; the server still calculates the eventual charge.
  const servicePrice = props.catalog.find((row) => row.kind === "service")?.price ?? 0;
  const minimumSubtotal = servicePrice + Math.min(...props.catalog.filter((row) => row.kind === "item").map((row) => row.price));
  const initialAmount = Math.max(props.config.scale, minimumSubtotal + taxFor(minimumSubtotal, props.config.taxBasisPoints));
  const stripe = useMemo(() => props.stripeKey ? loadStripe(props.stripeKey).catch(() => null) : null, [props.stripeKey]);
  const options = useMemo(() => ({
    mode: "payment" as const, amount: initialAmount, currency: props.config.currency.toLowerCase(), allowedPaymentMethodTypes: ["card"],
    ...(props.admin ? {} : { appearance: bookingStripeAppearance }),
  }), [props.config.currency, initialAmount, props.admin]);
  const [stripeLoadFailed, setStripeLoadFailed] = useState(false);
  useEffect(() => {
    let mounted = true;
    if (stripe) stripe.then((instance) => { if (mounted) setStripeLoadFailed(!instance); });
    return () => { mounted = false; };
  }, [stripe]);
  return <Elements stripe={stripe} options={options}><BookingFields {...props} stripeLoadFailed={stripeLoadFailed} initialAmount={initialAmount} /></Elements>;
}

function BookingFields({ catalog, extraAssignments, config, methods, smsAvailable, admin = false, stripeKey, stripeLoadFailed, initialAmount }: BookingFormProps & { stripeLoadFailed: boolean; initialAmount: number }) {
  const stripe = useStripe();
  const elements = useElements();
  const service = catalog.find((row) => row.kind === "service")!;
  const serviceId = service.id;
  const extras = catalog.filter((row) => row.kind === "extra");
  const extrasForItem = (itemId: string) => extras.filter((extra) => extraAssignments.some((link) => link.itemId === itemId && link.extraId === extra.id));
  const catalogById = new Map(catalog.map((row) => [row.id, row]));
  const [zip, setZip] = useState("");
  const [windows, setWindows] = useState<Window[]>([]);
  const [day, setDay] = useState("");
  const [windowId, setWindow] = useState("");
  const [availability, setAvailability] = useState("");
  const [covered, setCovered] = useState(false);
  const [checkedKey, setCheckedKey] = useState("");
  const [checking, setChecking] = useState(false);
  const [itemUnits, setItemUnits] = useState<Record<string, ItemUnit[]>>({});
  const [tipChoice, setTipChoice] = useState<number | "custom">(admin ? 0 : 15);
  const [customTip, setCustomTip] = useState("");
  const rawTip = Number(customTip) * config.scale;
  const validCustomTip = customTip.trim() !== "" && Number.isFinite(rawTip) && rawTip >= 0 && rawTip <= maxTip && Math.abs(rawTip - Math.round(rawTip)) < 1e-6;
  const [requestId, setRequestId] = useState<string>();
  const [reference, setReference] = useState<string>();
  const [paymentMethod, setPaymentMethod] = useState<"cash" | "card">(methods.card ? "card" : "cash");
  const [offlinePaid, setOfflinePaid] = useState(false);
  const [adminResult, setAdminResult] = useState<{ id: string; status: string; paymentUrl?: string; managementUrl: string }>();
  const [checkoutUrl, setCheckoutUrl] = useState<string>();
  const [paymentIntentSecret, setPaymentIntentSecret] = useState<string>();
  const [cardComplete, setCardComplete] = useState(false);
  const [cardReady, setCardReady] = useState(false);
  const [cardLoadError, setCardLoadError] = useState(false);
  const lastElementsAmount = useRef(initialAmount);
  const requestBody = useRef<string | undefined>(undefined);
  const [paymentSubmitted, setPaymentSubmitted] = useState(false);
  const submittingRef = useRef(false);
  const [promoText, setPromoText] = useState("");
  const [promo, setPromo] = useState<{ code: string; kind: "fixed" | "percentage"; value: number } | null>(null);
  const [promoError, setPromoError] = useState("");
  const [checkingPromo, setCheckingPromo] = useState(false);
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const selectionKey = zip + "/" + serviceId;
  const visibleWindows = selectionKey === checkedKey ? windows : [];
  const dayFormatter = new Intl.DateTimeFormat("sv-SE", { timeZone: config.timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
  const dateKey = (window: Window) => dayFormatter.format(new Date(window.startsAt));
  const availableDays = [...new Set(visibleWindows.map(dateKey))];
  const selectedWindow = visibleWindows.find((window) => window.id === windowId);
  const items = catalog.filter((row) => row.kind === "item" && itemUnits[row.id]?.length)
    .map((row) => ({ id: row.id, name: row.name, price: row.price, quantity: itemUnits[row.id].length, requiresMakeModel: row.requiresMakeModel,
      total: itemTotal(row.price, itemUnits[row.id].length, row.quantityPrices),
      units: itemUnits[row.id], unitExtras: itemUnits[row.id].map((unit) => unit.extras) }));
  const attachedExtras = items.flatMap((item) => item.unitExtras.flatMap((ids, index) => ids.map((id) => ({
    extra: catalogById.get(id)!,
    item: item.name + (item.quantity > 1 ? " " + (index + 1) : ""),
  }))));
  const cleaningSubtotal = items.reduce((sum, item) => sum + item.total, 0)
    + attachedExtras.reduce((sum, { extra }) => sum + extra.price, 0);
  const subtotal = service.price + cleaningSubtotal;
  const tip = tipChoice === "custom" ? (validCustomTip ? Math.round(rawTip) : 0)
    : admin ? tipChoice : tipForPercentage(cleaningSubtotal, tipChoice);
  const missingMakeModel = items.some((item) => item.requiresMakeModel && item.units.some((unit) => !unit.makeModel.trim()));
  const invalidTip = tipChoice === "custom" ? !validCustomTip : tip > maxTip;
  const discount = promoDiscount(subtotal, promo);
  const tax = taxFor(subtotal - discount, config.taxBasisPoints);
  const total = subtotal - discount + tax + tip;
  const free = items.length > 0 && total === 0 && Boolean(promo);
  const inlinePayment = !admin && paymentMethod === "card" && Boolean(stripeKey) && !free;
  const needsTerms = !admin || paymentMethod === "cash" || free;
  const elementsAmount = items.length && total > 0 ? total : initialAmount;
  useEffect(() => {
    if (elements && elementsAmount !== lastElementsAmount.current) {
      elements.update({ amount: elementsAmount });
      lastElementsAmount.current = elementsAmount;
    }
  }, [elements, elementsAmount]);
  const money = new Intl.NumberFormat("en", { style: "currency", currency: config.currency });
  const formatPrice = (value: number) => money.format(value / config.scale);
  const date = new Intl.DateTimeFormat("en", {
    timeZone: config.timeZone, weekday: "short", month: "short", day: "numeric",
    hour: "numeric", minute: "2-digit", timeZoneName: "short",
  });
  const time = new Intl.DateTimeFormat("en-US", { timeZone: config.timeZone, hour: "numeric", minute: "2-digit", timeZoneName: "short" });
  const labelTime = (window: Window) => time.format(new Date(window.startsAt));
  const labelWindow = (window: Window) => date.format(new Date(window.startsAt));

  async function applyPromo() {
    setCheckingPromo(true);
    setPromoError("");
    setPromo(null);
    try {
      const response = await fetch("/api/promo", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code: promoText }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      setPromo(result);
      setPromoText(result.code);
    } catch (error) {
      setPromoError(error instanceof Error ? error.message : "Unable to check this code.");
    } finally {
      setCheckingPromo(false);
    }
  }

  async function checkAvailability() {
    setChecking(true);
    setCheckedKey("");
    setWindows([]);
    setDay("");
    setWindow("");
    setAvailability("");
    setCovered(false);
    try {
      const params = new URLSearchParams({ zip, serviceId });
      const response = await fetch("/api/availability?" + params.toString());
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      setCheckedKey(selectionKey);
      setWindows(result.windows);
      setCovered(result.covered);
      setAvailability(result.covered
        ? result.windows.length ? "Choose an available appointment below." : "No appointments are currently available."
        : "This ZIP is outside the service area.");
    } catch (error) {
      setCheckedKey(selectionKey);
      setAvailability(error instanceof Error ? error.message : "Unable to check availability.");
    } finally {
      setChecking(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedWindow || submittingRef.current || paymentSubmitted || !items.length || checkingPromo || (promoText.trim() && !promo)) return;
    const fields = new FormData(event.currentTarget);
    if (!paymentIntentSecret && (missingMakeModel || invalidTip)) {
      setError(missingMakeModel ? "Enter the make and model for every selected item." : "Enter a valid tip amount.");
      return;
    }
    if (!paymentIntentSecret && needsTerms && !fields.has("terms")) {
      setError("Accept the booking terms before submitting.");
      return;
    }
    if (inlinePayment && (!stripe || !elements || !cardComplete)) return;
    const id = requestId ?? crypto.randomUUID();
    setRequestId(id);
    setError("");
    submittingRef.current = true;
    setSubmitting(true);
    try {
      if (inlinePayment && elements) {
        const validation = await elements.submit();
        if (validation.error) throw new Error(validation.error.message || "Check your card details.");
      }
      let secret = paymentIntentSecret;
      if (!secret) {
        const body = JSON.stringify({
          requestId: id, paymentMethod, checkoutMode: inlinePayment ? "intent" : undefined, zip, serviceId, windowId, expectedTotal: total,
          tip, promoCode: promo?.code, items: items.map(({ id, quantity, unitExtras, requiresMakeModel, units }) => ({ id, quantity, unitExtras,
            makeModels: requiresMakeModel ? units.map((unit) => unit.makeModel.trim()) : undefined })),
          name: [fields.get("firstName"), fields.get("lastName")].map((value) => String(value ?? "").trim()).filter(Boolean).join(" "),
          email: fields.get("email"), phone: normalizePhoneNumber(String(fields.get("phone") ?? "")), address: fields.get("address"),
          secondaryEmail: fields.get("secondaryEmail") || undefined, secondaryPhone: normalizePhoneNumber(String(fields.get("secondaryPhone") ?? "")) || undefined,
          apartment: fields.get("apartment") || undefined, notes: fields.get("notes"), smsConsent: fields.has("sms"),
          termsAccepted: needsTerms && fields.has("terms"), termsUrl: config.termsUrl, termsVersion: config.termsVersion,
          ...(admin ? { offlinePaid: paymentMethod === "cash" && offlinePaid } : {}),
        });
        requestBody.current = body;
        const response = await fetch(admin ? "/api/admin/bookings" : "/api/bookings", {
          method: "POST", headers: { "Content-Type": "application/json" }, body,
        });
        const result = await response.json();
        if (!response.ok) {
          if (response.status < 500) setRequestId(undefined);
          if (promo && response.status === 409) {
            setPromo(null);
            setPromoError("Check or remove the promo code before retrying.");
          }
          throw new Error(result.error);
        }
        if (admin) { setAdminResult(result); return; }
        setReference(result.id);
        setCheckoutUrl(result.checkoutUrl ?? undefined);
        if (result.paymentPending) { setPaymentSubmitted(true); return; }
        secret = result.paymentIntentClientSecret;
        setPaymentIntentSecret(secret);
        if (!secret) return;
      }
      if (inlinePayment && stripe && elements && secret) {
        const result = await stripe.confirmPayment({
          elements, clientSecret: secret, redirect: "if_required",
          confirmParams: { return_url: window.location.origin + "/payment-return?result=complete" },
        });
        if (result.error) throw new Error(result.error.message || "Payment could not be completed. Try again.");
        setPaymentSubmitted(true);
        // Reconcile immediately when the browser returns a result; signed webhooks and the
        // scheduled worker also reconcile if the browser closes or authentication redirects.
        if (requestBody.current) {
          await fetch("/api/bookings", {
            method: "POST", headers: { "Content-Type": "application/json" }, body: requestBody.current,
          }).catch(() => undefined);
        }
      }
    } catch (error) {
      setError(error instanceof Error ? error.message : "Unable to complete your booking.");
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  if (adminResult) return <section className="grid gap-4 rounded-xl border border-edge bg-white p-6">
    <h2 className="text-xl font-semibold">{adminResult.status === "confirmed" ? "Booking confirmed" : "Draft saved — appointment reserved"}</h2>
    <p>{selectedWindow && <>Pickup: {labelWindow(selectedWindow)} · Drop-off: {date.format(new Date(selectedWindow.dropoff))} · </>}{formatPrice(total)}</p>
    <p className="break-all text-sm">Reference: {adminResult.id}</p>
    {adminResult.paymentUrl && <PrivateLink url={adminResult.paymentUrl} label="Customer payment link" />}
    <PrivateLink url={adminResult.managementUrl} label="Customer reschedule / cancel link" />
    <p className="text-sm text-muted">Share these private links only with the customer.</p>
    <div className="flex flex-wrap gap-4"><a className="underline" href="/admin?module=jobs">View bookings</a><a className="underline" href="/admin?module=create-booking">Create another booking</a></div>
  </section>;

  if (checkoutUrl) return <section className="rounded-xl border border-edge bg-white p-6">
    <h2 className="text-xl font-semibold">Complete your payment</h2>
    <p className="mt-2">Your appointment is confirmed after payment.</p>
    <a className="mt-4 inline-block rounded-lg bg-ink px-5 py-3 font-semibold text-cream" href={checkoutUrl} target="_blank" rel="noopener noreferrer">
      Continue to secure checkout (opens in a new tab)
    </a>
  </section>;

  if (reference && !paymentIntentSecret && !paymentSubmitted) return <section className="rounded-xl border border-edge bg-white p-6" role="status">
    <h2 className="text-xl font-semibold">Your booking is confirmed</h2>
    {selectedWindow && <div className="mt-2"><p>Pickup: {labelWindow(selectedWindow)}</p><p>Drop-off: {date.format(new Date(selectedWindow.dropoff))}</p></div>}
    <p>Booking reference <strong className="break-all">{reference}</strong></p>
    <p>{free ? "No payment required" : paymentMethod === "cash" ? "Cash due on pickup" : "Total paid"} <strong>{formatPrice(total)}</strong></p>
  </section>;

  const resetDate = () => { setDay(""); setWindow(""); };
  const summaryRows = [
    ["Industry", "Car Seat and Stroller Cleaning"],
    ["Service", service.name],
    ["Items", items.map((item) => item.quantity + " × " + item.name + " · " + formatPrice(item.total)).join(", ") || "None selected"],
    ["Extras", attachedExtras.map(({ extra, item }) => extra.name + " (" + item + ")").join(", ") || "None"],
    ["Pickup", selectedWindow ? labelWindow(selectedWindow) : "Not selected"],
  ];

  return <form onSubmit={submit} className="booking-columns">
    <div className="booking-card booking-main-card">
      <fieldset className="booking-locked-details" disabled={submitting || Boolean(paymentIntentSecret) || paymentSubmitted}>
      <Section title="Service area">
        <p>Enter your ZIP code to confirm we service your area and see your pricing.</p>
        <div className="booking-zip">
          <label htmlFor="zip">Enter ZIP code for pricing</label>
          <div>
            <input className="booking-input" id="zip" required inputMode="numeric" autoComplete="postal-code"
              maxLength={5} pattern="[0-9]{5}" value={zip} onChange={(event) => { setZip(event.target.value.replace(/\D/g, "").slice(0, 5)); resetDate(); }} />
            <Button type="button" disabled={!/^\d{5}$/.test(zip) || checking} onClick={checkAvailability}>
              {checking ? "Checking…" : "Check availability"}
            </Button>
          </div>
        </div>
        <div role="status" aria-live="polite">
          {selectionKey === checkedKey && (covered
            ? <p className="booking-zip-success"><BookingIcon kind="check" size={22} />Congrats! We are operating in your Area</p>
            : <p className="booking-error">{availability}</p>)}
        </div>
      </Section>
      <Section title="Select your items">
        <p>Choose the items you would like cleaned. You can add more than one.</p>
        <div className="booking-tiles">{catalog.filter((row) => row.kind === "item").map((row) => {
          const quantity = itemUnits[row.id]?.length ?? 0;
          return <article className="booking-tile" key={row.id} data-selected={quantity > 0}>
            <div className="booking-tile-icon"><BookingIcon kind={itemIcons[row.name] ?? "seat"} /></div>
            <strong>{row.name}</strong>
            <span className="booking-item-price">{quantity ? formatPrice(itemTotal(row.price, quantity, row.quantityPrices)) + " total" : formatPrice(row.price) + " each"}</span>
            {row.quantityPrices.length > 0 && <div className="text-xs text-muted">{[...row.quantityPrices].sort((a, b) => a.quantity - b.quantity).map((tier) => <div key={tier.quantity}>{tier.quantity} for {formatPrice(tier.total)}</div>)}</div>}
            <div className="booking-stepper">
              <button type="button" aria-label={"Remove one " + row.name} disabled={!quantity}
                onClick={() => setItemUnits((current) => ({ ...current, [row.id]: (current[row.id] ?? []).slice(0, -1) }))}>−</button>
              <output aria-label={row.name + " quantity"}>{quantity}</output>
              <button type="button" aria-label={"Add one " + row.name} disabled={quantity >= row.maxQuantity}
                onClick={() => setItemUnits((current) => {
                  const units = current[row.id] ?? [];
                  return units.length >= row.maxQuantity ? current : { ...current, [row.id]: [...units, { extras: [], makeModel: "" }] };
                })}>+</button>
            </div>
          </article>;
        })}</div>
        {items.some((item) => item.requiresMakeModel || extrasForItem(item.id).length) && <div className="booking-item-extras">
          <h3>Item details &amp; extras</h3>
          {items.filter((item) => item.requiresMakeModel || extrasForItem(item.id).length).flatMap((item) => item.units.map((selected, index) => {
            const label = item.name + (item.quantity > 1 ? " " + (index + 1) : "");
            return <fieldset className="booking-extra-group" key={item.id + ":" + index}>
              <legend>{label}</legend>
              {item.requiresMakeModel && <div className="mb-3">
                <div className="flex items-center gap-2">
                  <label htmlFor={item.id + "-model-" + index}>Make and model of car seat/stroller <span className="font-semibold">(required)</span></label>
                  <MakeModelHelp />
                </div>
                <input id={item.id + "-model-" + index} className="booking-input mt-1 w-full" required pattern={".*\\S.*"} maxLength={200}
                  placeholder="e.g. Graco Extend2Fit" value={selected.makeModel}
                  onChange={(event) => setItemUnits((current) => ({ ...current, [item.id]: current[item.id].map((unit, i) =>
                    i === index ? { ...unit, makeModel: event.target.value } : unit) }))} />
              </div>}
              <div className="booking-extra-options">
                {extrasForItem(item.id).map((extra) => <label key={extra.id} className="booking-extra-option">
                  <input type="checkbox" checked={selected.extras.includes(extra.id)} onChange={() => setItemUnits((current) => ({
                    ...current,
                    [item.id]: current[item.id].map((unit, i) => i !== index ? unit : { ...unit, extras: unit.extras.includes(extra.id) ? unit.extras.filter((id) => id !== extra.id) : [...unit.extras, extra.id] }),
                  }))} />
                  <span>{extra.name}</span><span>+{formatPrice(extra.price)}</span>
                </label>)}
              </div>
            </fieldset>;
          }))}
        </div>}
      </Section>
      <Section title="Pickup date and time">
        <p className="font-bold"><strong>Note: Your cleaned items will be dropped off by 9:00 AM the next day.{selectedWindow && <> Scheduled drop-off: {date.format(new Date(selectedWindow.dropoff)).replace(/, (\d+:\d+)/, ", by $1")}.</>}</strong></p>
        <p role="status">{checking ? "Checking appointment availability…" : selectionKey === checkedKey && covered ? availability : "Check availability with your ZIP code to see dates."}</p>
        <BookingCalendar key={selectionKey} days={availableDays} timeZone={config.timeZone} enabled={covered && selectionKey === checkedKey} value={day} onChange={(value) => { setDay(value); setWindow(""); }} />
        {day && <div className="booking-date-times">
          <p>Select pickup time</p>
          <div className="booking-choices" role="group" aria-label="Appointment window">
            {visibleWindows.filter((window) => dateKey(window) === day).map((window) => (
              <button type="button" key={window.id} className="booking-choice booking-time" aria-pressed={windowId === window.id}
                onClick={() => setWindow(window.id)}>{labelTime(window)}</button>
            ))}
          </div>
        </div>}
      </Section>
      <Section title="Customer details">
        <div className="booking-fields">
          {[
            { name: "firstName", label: "First name", type: "text", autocomplete: "given-name", placeholder: "Ex: James", max: 79, required: true },
            { name: "lastName", label: "Last name", type: "text", autocomplete: "family-name", placeholder: "Ex: Lee", max: 79, required: true },
            { name: "email", label: "Email address", type: "email", autocomplete: "email", placeholder: "Ex: example@xyz.com", max: 254, required: true },
            ...(admin ? [{ name: "secondaryEmail", label: "Secondary email address", type: "email", placeholder: "Ex: example@xyz.com", max: 254 }] : []),
            { name: "phone", label: "Phone no", type: "tel", autocomplete: "tel", placeholder: "(555) 123-4567", max: 32, required: true },
            ...(admin ? [{ name: "secondaryPhone", label: "Secondary phone no", type: "tel", placeholder: "(555) 123-4567", max: 32 }] : []),
          ].map((field) => <label key={field.name}>{field.label}
            <input required={field.required} name={field.name} type={field.type} autoComplete={field.autocomplete} placeholder={field.placeholder}
              maxLength={field.max} className="booking-input"
              onChange={field.type === "tel" ? (event) => { event.currentTarget.value = formatUsPhoneNumber(event.currentTarget.value); } : undefined} pattern={field.type === "tel" ? "\\([0-9]{3}\\) [0-9]{3}-[0-9]{4}" : undefined} />
          </label>)}
        </div>
        {smsAvailable && <label className="booking-check"><input type="checkbox" name="sms" defaultChecked={!admin} /> {admin ? "Customer has consented to receive booking updates by SMS." : "Send booking updates by SMS. (Recommended; if unchecked, booking updates will be sent by email only.)"} US numbers automatically use +1. Message frequency varies; message and data rates may apply. Reply STOP to opt out or HELP for help.</label>}
        <div className="booking-address">
          <label>Pickup and delivery address<input name="address" required maxLength={500} autoComplete="street-address" placeholder="Type address" className="booking-input" /></label>
          <label>Apt / Suite<input name="apartment" maxLength={80} autoComplete="address-line2" placeholder="#" className="booking-input" /></label>
        </div>
      </Section>
      <Section title="Special notes or instructions">
        <label>Would you like to add any notes?
          <textarea name="notes" placeholder="e.g. Gate code, leave at front door" maxLength={2000} className="booking-input booking-notes" />
        </label>
      </Section>
      <Section title="Promo code">
        <p>Discounts apply to cleaning, extras and transport, not tips.</p>
        <div className="flex flex-wrap items-end gap-2">
          <label className="min-w-0 flex-1">Promo code
            <input className="booking-input mt-1 w-full" maxLength={40} autoComplete="off" value={promoText}
              disabled={checkingPromo} onChange={(event) => { setPromoText(event.target.value); setPromo(null); setPromoError(""); }}
              onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); if (promoText.trim() && !checkingPromo) void applyPromo(); } }} />
          </label>
          {promo ? <Button type="button" onClick={() => { setPromo(null); setPromoText(""); setPromoError(""); }}>Remove</Button>
            : <Button type="button" disabled={!promoText.trim() || checkingPromo} onClick={applyPromo}>{checkingPromo ? "Checking…" : "Apply code"}</Button>}
          {!promo && promoText && <Button type="button" disabled={checkingPromo} onClick={() => { setPromoText(""); setPromoError(""); }}>Clear</Button>}
        </div>
        {promo && <p role="status">Code {promo.code} applied: {promo.kind === "percentage" ? promo.value / 100 + "%" : formatPrice(promo.value)} off before tip.</p>}
        {promoError && <p role="alert" className="booking-error">{promoError}</p>}
      </Section>
      <Section title="Tip your cleaner">
        <p>Optional. Your entire tip goes to your cleaner.{!admin && " Percentage tips are based on cleaning and extras, before transport and tax."}</p>
        <div className="booking-choices" role="group" aria-label="Tip amount">
          {(admin ? [0, ...service.tipPresets] : publicTipPercentages).map((amount) => <button type="button" key={amount} className="booking-choice" aria-pressed={tipChoice === amount}
            onClick={() => setTipChoice(amount)}>{amount === 0 ? "No tip" : admin ? formatPrice(amount) : amount + "%"}</button>)}
          <button type="button" className="booking-choice" aria-pressed={tipChoice === "custom"} onClick={() => setTipChoice("custom")}>Custom tip</button>
        </div>
        {tipChoice === "custom" && <label className="mt-3 block">Custom tip ({config.currency})
          <input className="booking-input mt-1 w-full" type="number" inputMode="decimal" required min={0} max={maxTip / config.scale} step={1 / config.scale}
            value={customTip} onChange={(event) => setCustomTip(event.target.value)} />
        </label>}
        {!admin && !invalidTip && <p className="mt-3">Selected tip: <strong>{formatPrice(tip)}</strong></p>}
        {tipChoice !== "custom" && invalidTip && <p role="alert" className="booking-error">Choose a custom tip up to {formatPrice(maxTip)}.</p>}
      </Section>
      </fieldset>
      <Section title="Payment information">
        {paymentSubmitted ? <div role="status">
          <h3 className="font-semibold">Payment submitted</h3>
          <p>Your booking is confirmed once Stripe verifies the payment.</p>
          <p>Booking reference <strong className="break-all">{reference}</strong></p>
        </div> : <>
        {!free && methods.card && methods.cash && <fieldset className="booking-locked-details" disabled={submitting || Boolean(paymentIntentSecret)}>
          <div className="booking-payment">
            <label className="booking-check"><input type="radio" name="payment" checked={paymentMethod === "card"}
              onChange={() => setPaymentMethod("card")} /> {admin ? "Create card payment link" : "New credit card"}</label>
            <label className="booking-check"><input type="radio" name="payment" checked={paymentMethod === "cash"}
              onChange={() => { setPaymentMethod("cash"); setCardComplete(false); setCardReady(false); }} /> {admin ? "Offline payment" : "Cash on Pickup"}</label>
          </div>
        </fieldset>}
        {inlinePayment && <>
          {stripeLoadFailed || cardLoadError ? <p role="alert" className="booking-error">Secure card fields could not load. Check your connection and reload.</p> : !cardReady && <p role="status">Loading secure card fields…</p>}
          <PaymentElement onReady={() => { setCardReady(true); setCardLoadError(false); }}
            onChange={(event) => { setCardComplete(event.complete); if (event.complete) { setCardReady(true); setCardLoadError(false); } }}
            onLoadError={() => { setCardReady(false); setCardLoadError(true); }} />
          {paymentIntentSecret && <p>Your appointment is temporarily reserved. You can retry your payment here.</p>}
        </>}
        {admin && !free && paymentMethod === "cash" && <label className="booking-check"><input type="checkbox" checked={offlinePaid} onChange={(event) => setOfflinePaid(event.target.checked)} /> Payment already received (confirm booking now)</label>}
        {needsTerms && <fieldset className="booking-locked-details" disabled={submitting || Boolean(paymentIntentSecret)}>
          {admin && <p className="text-sm">Confirm that the customer has accepted the booking terms.</p>}
          <BookingTermsDialog url={config.termsUrl} version={config.termsVersion} builtIn={config.useTermsDialog} accepted={acceptedTerms}
            onChange={(value) => { setAcceptedTerms(value); setError(""); }} />
        </fieldset>}
        {!admin && <p className="text-sm">Read our <a href={config.privacyUrl} target="_blank" rel="noopener noreferrer" className="underline">Privacy Policy</a> (opens in a new tab).</p>}
        {free ? <p>No payment required with this discount.</p> : admin ? <p>{paymentMethod === "card" ? "Reserve the slot and share the payment link. The customer accepts the terms and pays online." : offlinePaid ? "Confirm booking and record offline payment." : "Save a draft and reserve the slot until you record payment or cancel it."}</p> : !inlinePayment && <p>{paymentMethod === "cash" ? "Pay in cash when we pick up your items." : "Complete payment securely through Stripe Checkout in a new tab."}</p>}
        {!paymentIntentSecret && missingMakeModel && <p className="booking-error">Enter the make and model for every required item before booking.</p>}
        <Button type="submit" className="booking-submit" disabled={!selectedWindow || !items.length || submitting || checkingPromo || Boolean(promoText.trim() && !promo) || (needsTerms && !acceptedTerms) ||
          (!paymentIntentSecret && (missingMakeModel || invalidTip)) || (inlinePayment && (!stripe || !cardComplete || !cardReady))}>
          {submitting ? "Processing…" : free ? "Confirm booking" : admin ? (paymentMethod === "cash" && offlinePaid ? "Confirm booking" : "Save draft booking") : inlinePayment ? "Book and pay " + formatPrice(total) : "Save Booking"}
        </Button>
        {error && <p role="alert" className="booking-error">{error}</p>}
        </>}
      </Section>
    </div>
    <aside className="booking-sidebar">
      <details className="booking-card booking-how"><summary>How it works?</summary>
        <p>Choose the cleaning service, add your items and select an available appointment. Review the total, then save your booking.</p>
      </details>
      <section className="booking-card booking-summary" aria-labelledby="booking-summary-title">
        <h2 id="booking-summary-title">Booking summary</h2>
        <dl>{summaryRows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
        <div className="booking-amount"><span>Cleaning and extras</span><strong>{formatPrice(subtotal - service.price)}</strong></div>
        <div className="booking-amount"><span>Transport fee</span><strong>{formatPrice(service.price)}</strong></div>
        {promo && <div className="booking-amount"><span>Promo code ({promo.code})</span><strong>−{formatPrice(discount)}</strong></div>}
        {tax > 0 && <div className="booking-amount"><span>Tax</span><strong>{formatPrice(tax)}</strong></div>}
        <div className="booking-amount"><span>Tip</span><strong>{formatPrice(tip)}</strong></div>
        <div className="booking-total" aria-live="polite"><span>TOTAL</span><span>{formatPrice(total)}</span></div>
      </section>
      <section className="booking-card booking-faq">
        <h2>Popular questions</h2>
        {questions.map(([question, answer]) => <details key={question}>
          <summary><span aria-hidden="true">›</span>{question}</summary><p>{answer}</p>
        </details>)}
      </section>
    </aside>
  </form>;
}

