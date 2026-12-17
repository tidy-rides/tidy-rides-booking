import Stripe from "stripe";
import { z } from "zod";
import { and, asc, eq, isNull, lt } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { bookings } from "@/lib/db/schema";
import { queueNotification } from "./notifications";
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

export async function reconcileCheckout(session: Stripe.Checkout.Session) {
  const bookingId = z.uuid().safeParse(session.metadata?.bookingId);
  if (!bookingId.success || session.client_reference_id !== bookingId.data ||
      !["complete", "expired"].includes(session.status ?? "")) return;
  const paymentIntent = typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id;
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
      await queueNotification(tx, paid, "confirmed", "Your payment was received and your cleaning is booked.");
    }
  });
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
  if (!stale.length) return 0;
  const stripe = stripeClient();
  const results = await Promise.allSettled(stale.map(async (booking) => {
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
      await db.update(bookings).set({ status: "cancelled", paymentStatus: "expired" }).where(and(
        eq(bookings.id, booking.id), eq(bookings.status, "awaiting_payment"), isNull(bookings.stripeSessionId),
      ));
    }
  }));
  return results.filter((result) => result.status === "fulfilled").length;
}
