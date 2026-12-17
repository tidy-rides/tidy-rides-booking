import { reconcileExpiredCheckouts } from "@/lib/integrations/payments";
import { createHash, timingSafeEqual } from "node:crypto";
import { deliverNotifications } from "@/lib/integrations/notifications";

export async function POST(request: Request) {
  const secret = process.env.NOTIFICATION_WORKER_SECRET;
  const digest = (value: string) => createHash("sha256").update(value).digest();
  if (!secret || secret.length < 32 || !timingSafeEqual(digest(request.headers.get("authorization") ?? ""), digest("Bearer " + secret))) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  const reconciled = await reconcileExpiredCheckouts();
  const processed = await deliverNotifications();
  return Response.json({ processed, reconciled }, { headers: { "Cache-Control": "no-store" } });
}
