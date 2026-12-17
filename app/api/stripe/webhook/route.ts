import type Stripe from "stripe";
import { reconcileCheckout, reconcileDirectPayment, reconcileRefund, stripeClient } from "@/lib/integrations/payments";

export async function POST(request: Request) {
  const signature = request.headers.get("stripe-signature");
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret || !signature) return Response.json({ error: "Webhook unavailable or unsigned." }, { status: 400 });
  let event: Stripe.Event;
  try {
    event = stripeClient().webhooks.constructEvent(await request.text(), signature, secret);
  } catch {
    return Response.json({ error: "Invalid webhook signature." }, { status: 400 });
  }
  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.expired":
      await reconcileCheckout(event.data.object);
      break;
    case "payment_intent.succeeded":
    case "payment_intent.canceled":
      await reconcileDirectPayment(event.data.object);
      break;
    case "charge.refunded":
      await reconcileRefund(event.data.object);
      break;
  }
  return Response.json({ received: true });
}
