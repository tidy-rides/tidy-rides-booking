import { reconcileExpiredCheckouts } from "@/lib/integrations/payments";
import { createHash, timingSafeEqual } from "node:crypto";
import { deliverNotifications } from "@/lib/integrations/notifications";

export async function POST(request: Request) {
  const secret = process.env.NOTIFICATION_WORKER_SECRET;
  const digest = (value: string) => createHash("sha256").update(value).digest();
  if (!secret || secret.length < 32 || !timingSafeEqual(digest(request.headers.get("authorization") ?? ""), digest("Bearer " + secret))) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  // An outage in Stripe must not prevent already-queued notifications from sending.
  // Run sequentially so reconciliation can queue new confirmations for this batch,
  // without overlapping transactions on the same database connection.
  const [reconciliation] = await Promise.allSettled([reconcileExpiredCheckouts()]);
  const [delivery] = await Promise.allSettled([deliverNotifications()]);
  if (delivery.status === "rejected" || reconciliation.status === "rejected") {
    console.error("Booking worker task failed", {
      notificationsFailed: delivery.status === "rejected",
      reconciliationFailed: reconciliation.status === "rejected",
    });
    return Response.json({ error: "Booking worker task failed." }, { status: 503 });
  }
  const processed = delivery.value;
  const reconciled = reconciliation.value;
  return Response.json({ processed, reconciled }, { headers: { "Cache-Control": "no-store" } });
}
