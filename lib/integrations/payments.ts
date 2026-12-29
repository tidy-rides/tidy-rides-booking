import Stripe from "stripe";
import { z } from "zod";
import { and, asc, eq, gt, isNull, isNotNull, lt, or } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { appointmentWindows, bookings } from "@/lib/db/schema";
import { dispatchBookingNotifications, queueContractorAssignment, queueCustomerConfirmation } from "./notifications";
import { managementDigest } from "@/lib/booking/manage-token";
import { appOrigin } from "./providers";

export function paymentMethods() {
  return {
    cash: process.env.BOOKING_ALLOW_CASH === "true",
    card: process.env.BOOKING_ALLOW_CARD === "true" &&
      Boolean(process.env.STRIPE_SECRET_KEY && process.env.STRIPE_WEBHOOK_SECRET && appOrigin()),
  };
}

// Read on the server at runtime; only validated publishable keys reach the browser.
export function stripePublishableKey() {
  const key = process.env.STRIPE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY;
  const mode = /^(?:sk|rk)_(test|live)_/.exec(process.env.STRIPE_SECRET_KEY ?? "")?.[1];
  return mode && key?.startsWith("pk_" + mode + "_") ? key : undefined;
}

function checkoutResponse(session: Stripe.Checkout.Session) {
  if (session.status !== "open") return null;
  if (session.ui_mode === "elements") {
    return session.client_secret ? { checkoutClientSecret: session.client_secret } : null;
  }
  return session.url ? { checkoutUrl: session.url } : null;
}

export function stripeClient() {
  if (!process.env.STRIPE_SECRET_KEY) throw new Error("Stripe is unconfigured");
  return new Stripe(process.env.STRIPE_SECRET_KEY, { timeout: 8000, maxNetworkRetries: 1 });
}

export async function checkout(booking: typeof bookings.$inferSelect, checkoutMode: "hosted" | "elements") {
  if (booking.status !== "awaiting_payment" || !booking.checkoutExpiresAt) return null;
  const stripe = stripeClient();
  if (booking.stripeSessionId) {
    const session = await stripe.checkout.sessions.retrieve(booking.stripeSessionId);
    await reconcileCheckout(session);
    return checkoutResponse(session);
  }
  const origin = appOrigin();
  if (!origin || booking.checkoutExpiresAt.getTime() < Date.now() + 31 * 60_000) return null;
  const session = await stripe.checkout.sessions.create({
    mode: "payment",
    allowed_payment_method_types: ["card"],
    client_reference_id: booking.id,
    metadata: { bookingId: booking.id },
    customer_email: booking.email,
    expires_at: Math.floor(booking.checkoutExpiresAt.getTime() / 1000),
    ...(checkoutMode === "elements" ? {
      ui_mode: "elements" as const,
      return_url: origin + "/payment-return?result=complete",
      adaptive_pricing: { enabled: false },
    } : {
      success_url: origin + "/payment-return?result=complete",
      cancel_url: origin + "/payment-return?result=cancel",
    }),
    line_items: [{
      price_data: { currency: booking.currency.toLowerCase(), product_data: { name: "Tidy Rides cleaning" }, unit_amount: booking.total },
      quantity: 1,
    }],
  }, { idempotencyKey: "checkout/" + booking.id });
  await getDb().update(bookings).set({ stripeSessionId: session.id }).where(eq(bookings.id, booking.id));
  await reconcileCheckout(session);
  return checkoutResponse(session);
}

// Deferred Elements collects card details before the reservation exists. Only the server
// creates the PaymentIntent, after validating the booking amount and reserving capacity.
export async function directPayment(booking: typeof bookings.$inferSelect) {
  if (booking.status !== "awaiting_payment" || !booking.checkoutExpiresAt || booking.stripeSessionId) return null;
  const stripe = stripeClient();
  let intent: Stripe.PaymentIntent;
  if (booking.stripePaymentIntent) {
    intent = await stripe.paymentIntents.retrieve(booking.stripePaymentIntent);
  } else {
    if (booking.checkoutExpiresAt.getTime() < Date.now() + 31 * 60_000) return null;
    intent = await stripe.paymentIntents.create({
      amount: booking.total,
      currency: booking.currency.toLowerCase(),
      allowed_payment_method_types: ["card"],
      metadata: { bookingId: booking.id, paymentFlow: "direct" },
      description: "Tidy Rides cleaning",
    }, { idempotencyKey: "payment/booking/" + booking.id });
    await getDb().update(bookings).set({ stripePaymentIntent: intent.id }).where(and(
      eq(bookings.id, booking.id), eq(bookings.status, "awaiting_payment"), isNull(bookings.stripeSessionId),
    ));
  }
  if (booking.checkoutExpiresAt <= new Date()) {
    await checkDirectPayment(stripe, intent, true);
    return null;
  }
  await reconcileDirectPayment(intent);
  if (intent.status === "processing") return { paymentPending: true };
  return ["requires_payment_method", "requires_confirmation", "requires_action"].includes(intent.status) && intent.client_secret
    ? { paymentIntentClientSecret: intent.client_secret } : null;
}

type Transaction = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];
export class DraftPaymentError extends Error {
  constructor(message: string, readonly status = 409) { super(message); }
}

// The payment-start marker is committed before any provider request. Hold the booking
// row lock while resolving/creating the intent so cancellation and retries serialize.
export async function resolveAdminDraftIntent(tx: Transaction, booking: typeof bookings.$inferSelect) {
  const stripe = stripeClient();
  if (!booking.adminCreated || booking.paymentMethod !== "card" || !booking.adminPaymentStartedAt) throw new DraftPaymentError("This draft has no payment attempt.");
  let intent: Stripe.PaymentIntent | undefined;
  if (booking.stripePaymentIntent) intent = await stripe.paymentIntents.retrieve(booking.stripePaymentIntent);
  else {
    const previous = await stripe.paymentIntents.list({ created: { gte: Math.floor(booking.adminPaymentStartedAt.getTime() / 1000) - 120 } }).autoPagingToArray({ limit: 1000 });
    const matching = previous.filter((item) => item.metadata.bookingId === booking.id && item.metadata.paymentFlow === "direct");
    if (matching.length > 1 || (!matching.length && previous.length >= 1000)) throw new DraftPaymentError("Payment history needs review before continuing.");
    intent = matching[0] ?? await stripe.paymentIntents.create({
      amount: booking.total, currency: booking.currency.toLowerCase(), allowed_payment_method_types: ["card"],
      metadata: { bookingId: booking.id, paymentFlow: "direct" }, description: "Tidy Rides cleaning",
    }, { idempotencyKey: "payment/booking/" + booking.id });
  }
  if (intent.metadata.bookingId !== booking.id || intent.metadata.paymentFlow !== "direct" ||
      intent.amount !== booking.total || intent.currency !== booking.currency.toLowerCase()) throw new DraftPaymentError("Payment details need review.");
  await tx.update(bookings).set({ stripePaymentIntent: intent.id }).where(eq(bookings.id, booking.id));
  return intent;
}

export async function startAdminDraftPayment(token: string, termsVersion: string, termsUrl: string) {
  if (!paymentMethods().card || !stripePublishableKey()) throw new DraftPaymentError("Card payments are unavailable.", 503);
  const digest = managementDigest(token);
  const db = getDb();
  await db.transaction(async (tx) => {
    const [booking] = await tx.select().from(bookings).where(eq(bookings.managementDigest, digest)).for("update");
    if (!booking?.adminCreated || booking.paymentMethod !== "card") throw new DraftPaymentError("Invalid payment link.", 404);
    if (booking.status !== "awaiting_payment") throw new DraftPaymentError("This booking is no longer awaiting payment.");
    if (!booking.termsVersion || booking.termsVersion !== termsVersion || booking.termsUrl !== termsUrl) throw new DraftPaymentError("The booking terms have changed or are no longer available. Contact Tidy Rides.");
    const [window] = await tx.select().from(appointmentWindows).where(eq(appointmentWindows.id, booking.windowId));
    if (window.startsAt <= new Date()) throw new DraftPaymentError("The appointment time has passed. Contact Tidy Rides.");
    await tx.update(bookings).set({ termsAcceptedAt: booking.termsAcceptedAt ?? new Date(), adminPaymentStartedAt: booking.adminPaymentStartedAt ?? new Date() }).where(eq(bookings.id, booking.id));
  });
  const intent = await db.transaction(async (tx) => {
    const [booking] = await tx.select().from(bookings).where(eq(bookings.managementDigest, digest)).for("update");
    if (!booking?.adminCreated || booking.status !== "awaiting_payment" || booking.paymentMethod !== "card") throw new DraftPaymentError("This booking is no longer awaiting payment.");
    return resolveAdminDraftIntent(tx, booking);
  });
  await reconcileDirectPayment(intent);
  if (intent.status === "succeeded" || intent.status === "processing") return { paymentPending: true, paid: intent.status === "succeeded" };
  if (["requires_payment_method", "requires_confirmation", "requires_action"].includes(intent.status) && intent.client_secret) return { clientSecret: intent.client_secret };
  throw new DraftPaymentError("This payment is unavailable. Contact Tidy Rides.");
}

export async function cancelAdminDraftPayment(tx: Transaction, booking: typeof bookings.$inferSelect) {
  if (booking.paymentMethod !== "card" || !booking.adminPaymentStartedAt) return;
  const stripe = stripeClient();
  const intent = await resolveAdminDraftIntent(tx, booking);
  if (intent.status === "succeeded") throw new DraftPaymentError("Payment has succeeded. Refresh the booking before cancelling.");
  if (intent.status !== "canceled") {
    const cancelled = await stripe.paymentIntents.cancel(intent.id);
    if (cancelled.status !== "canceled") throw new DraftPaymentError("Payment could not be cancelled safely. The slot remains reserved.");
  }
}

export async function reconcileDirectPayment(intent: Stripe.PaymentIntent) {
  const bookingId = z.uuid().safeParse(intent.metadata?.bookingId);
  if (!bookingId.success || intent.metadata.paymentFlow !== "direct" ||
      !["succeeded", "canceled"].includes(intent.status)) return;
  let notifyBooking: string | undefined;
  let notifyContractor = false;
  await getDb().transaction(async (tx) => {
    const [booking] = await tx.select().from(bookings).where(eq(bookings.id, bookingId.data)).for("update");
    if (!booking || booking.paymentMethod !== "card" || booking.status !== "awaiting_payment" || booking.stripeSessionId ||
        (booking.stripePaymentIntent && booking.stripePaymentIntent !== intent.id) ||
        booking.total !== intent.amount || booking.currency.toLowerCase() !== intent.currency ||
        (booking.adminCreated && !booking.termsAcceptedAt)) return;
    if (intent.status === "canceled") {
      await tx.update(bookings).set({ status: "cancelled", paymentStatus: "expired", stripePaymentIntent: intent.id })
        .where(eq(bookings.id, booking.id));
    } else if (intent.amount_received === booking.total) {
      const [paid] = await tx.update(bookings).set({
        status: "confirmed", paymentStatus: "paid", paidAt: new Date(), stripePaymentIntent: intent.id,
      }).where(eq(bookings.id, booking.id)).returning();
      await queueCustomerConfirmation(tx, paid);
      notifyContractor = await queueContractorAssignment(tx, paid);
      notifyBooking = paid.id;
    }
  });
  if (notifyBooking) dispatchBookingNotifications(notifyBooking, notifyContractor);
}

async function checkDirectPayment(stripe: Stripe, intent: Stripe.PaymentIntent, expired: boolean) {
  // A failed/abandoned payment can still be retried until the hold expires.
  // Cancel the intent in Stripe before releasing the appointment to avoid a late charge.
  if (expired && ["requires_payment_method", "requires_confirmation", "requires_action", "requires_capture"].includes(intent.status)) {
    intent = await stripe.paymentIntents.cancel(intent.id);
  }
  await reconcileDirectPayment(intent);
}

export async function reconcileCheckout(session: Stripe.Checkout.Session) {
  const bookingId = z.uuid().safeParse(session.metadata?.bookingId);
  if (!bookingId.success || session.client_reference_id !== bookingId.data ||
      !["complete", "expired"].includes(session.status ?? "")) return;
  const paymentIntent = typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id;
  let notifyBooking: string | undefined;
  let notifyContractor = false;
  await getDb().transaction(async (tx) => {
    const [booking] = await tx.select().from(bookings).where(eq(bookings.id, bookingId.data)).for("update");
    if (!booking || booking.paymentMethod !== "card" || booking.status !== "awaiting_payment" ||
        (booking.stripeSessionId && booking.stripeSessionId !== session.id) ||
        booking.total !== session.amount_total || booking.currency.toLowerCase() !== session.currency) return;
    if (session.status === "expired") {
      await tx.update(bookings).set({ status: "cancelled", paymentStatus: "expired", stripeSessionId: session.id })
        .where(eq(bookings.id, booking.id));
    } else if (session.payment_status === "paid" && paymentIntent) {
      const [paid] = await tx.update(bookings).set({
        status: "confirmed", paymentStatus: "paid", paidAt: new Date(),
        stripeSessionId: session.id, stripePaymentIntent: paymentIntent,
      }).where(eq(bookings.id, booking.id)).returning();
      await queueCustomerConfirmation(tx, paid);
      notifyContractor = await queueContractorAssignment(tx, paid);
      notifyBooking = paid.id;
    }
  });
  if (notifyBooking) dispatchBookingNotifications(notifyBooking, notifyContractor);
}

export async function reconcileRefund(charge: Stripe.Charge) {
  const intent = typeof charge.payment_intent === "string" ? charge.payment_intent : charge.payment_intent?.id;
  if (!intent || !charge.amount_refunded) return;
  await getDb().update(bookings).set({
    refundedAmount: charge.amount_refunded,
    paymentStatus: charge.amount_refunded >= charge.amount ? "refunded" : "partially_refunded",
  }).where(and(eq(bookings.stripePaymentIntent, intent), lt(bookings.refundedAmount, charge.amount_refunded)));
}

export async function reconcileExpiredCheckouts() {
  if (!process.env.STRIPE_SECRET_KEY) return 0;
  const db = getDb();
  const stale = await db.select().from(bookings).where(and(
    eq(bookings.status, "awaiting_payment"),
    lt(bookings.checkoutExpiresAt, new Date()),
  )).orderBy(asc(bookings.checkoutExpiresAt)).limit(10);
  const activeDirect = await db.select().from(bookings).where(and(
    eq(bookings.status, "awaiting_payment"), isNull(bookings.stripeSessionId), isNotNull(bookings.stripePaymentIntent),
    or(gt(bookings.checkoutExpiresAt, new Date()), and(eq(bookings.adminCreated, true), isNull(bookings.checkoutExpiresAt))),
  )).orderBy(asc(bookings.checkoutExpiresAt)).limit(10);
  const stripe = stripeClient();
  const expiredIds = new Set(stale.map(({ id }) => id));
  const results = await Promise.allSettled([...stale, ...activeDirect.filter(({ id }) => !expiredIds.has(id))].map(async (booking) => {
    if (booking.stripePaymentIntent && !booking.stripeSessionId) {
      await checkDirectPayment(stripe, await stripe.paymentIntents.retrieve(booking.stripePaymentIntent),
        Boolean(booking.checkoutExpiresAt && booking.checkoutExpiresAt <= new Date()));
      return;
    }
    if (booking.stripeSessionId) {
      await reconcileCheckout(await stripe.checkout.sessions.retrieve(booking.stripeSessionId));
      return;
    }
    // A Stripe request may have created a session before its ID reached PostgreSQL.
    // Release capacity only after confirming no matching session was created.
    const created = await stripe.checkout.sessions.list({
      created: {
        gte: Math.floor(booking.createdAt.getTime() / 1000) - 120,
        lte: Math.floor(booking.checkoutExpiresAt!.getTime() / 1000),
      },
    }).autoPagingToArray({ limit: 1000 });
    const matching = created.find((session) => session.client_reference_id === booking.id);
    if (matching) {
      await reconcileCheckout(matching);
    } else if (created.length < 1000) {
      // A deferred PaymentIntent may likewise have been created before its ID was persisted.
      const intents = await stripe.paymentIntents.list({
        created: { gte: Math.floor(booking.createdAt.getTime() / 1000) - 120,
          lte: Math.floor(booking.checkoutExpiresAt!.getTime() / 1000) },
      }).autoPagingToArray({ limit: 1000 });
      const direct = intents.find((intent) => intent.metadata?.bookingId === booking.id && intent.metadata.paymentFlow === "direct");
      if (direct) {
        await checkDirectPayment(stripe, direct, true);
        return;
      }
      if (intents.length >= 1000) return;
      await db.update(bookings).set({ status: "cancelled", paymentStatus: "expired" }).where(and(
        eq(bookings.id, booking.id), eq(bookings.status, "awaiting_payment"), isNull(bookings.stripeSessionId), isNull(bookings.stripePaymentIntent),
      ));
    }
  }));
  return results.filter((result) => result.status === "fulfilled").length;
}
