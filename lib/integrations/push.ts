import { createHash, createECDH } from "node:crypto";
import { generateRequestDetails } from "web-push";
import { z } from "zod";
import { DeliveryError } from "./providers";

// Push endpoints are capability URLs; only trusted browser push-service hosts may
// be contacted. Do not follow redirects or accept arbitrary user-provided hosts.
export function validPushEndpoint(value: string) {
  try {
    const url = new URL(value);
    const host = url.hostname;
    const provider = host === "fcm.googleapis.com" || host === "android.googleapis.com" ||
      host === "updates.push.services.mozilla.com" || host.endsWith(".push.services.mozilla.com") ||
      host === "web.push.apple.com" || host.endsWith(".push.apple.com") ||
      host.endsWith(".notify.windows.com");
    return provider && url.protocol === "https:" && !url.username && !url.password && !url.port && !url.hash;
  } catch { return false; }
}
const base64url = (size: number) => z.string().regex(/^[A-Za-z0-9_-]+$/).refine((value) => Buffer.from(value, "base64url").length === size);
export const pushEndpoint = z.string().max(2048).refine(validPushEndpoint);
export const pushSubscription = z.object({
  endpoint: pushEndpoint,
  keys: z.object({ p256dh: base64url(65).refine((value) => Buffer.from(value, "base64url")[0] === 4), auth: base64url(16) }),
});

function vapidConfig() {
  const publicKey = process.env.VAPID_PUBLIC_KEY?.trim();
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim();
  const subject = process.env.VAPID_SUBJECT?.trim();
  if (!publicKey || !privateKey || !subject || !/^mailto:[^\s@]+@[^\s@]+$/.test(subject)) return null;
  if (!/^[A-Za-z0-9_-]+$/.test(publicKey) || !/^[A-Za-z0-9_-]+$/.test(privateKey)) return null;
  try {
    const ecdh = createECDH("prime256v1");
    ecdh.setPrivateKey(Buffer.from(privateKey, "base64url"));
    if (ecdh.getPublicKey().toString("base64url") !== publicKey) return null;
  } catch { return null; }
  return { publicKey, privateKey, subject };
}
export function pushPublicKey() { return vapidConfig()?.publicKey ?? null; }

export async function sendAssignmentPush(subscription: z.infer<typeof pushSubscription>, notificationId: string) {
  const vapidDetails = vapidConfig();
  if (!vapidDetails || !pushSubscription.safeParse(subscription).success) throw new DeliveryError(false);
  const tag = createHash("sha256").update(notificationId).digest("base64url").slice(0, 32);
  const details = generateRequestDetails(subscription, JSON.stringify({
    title: "New Tidy Rides assignment",
    body: "You have an assigned booking. Open your employee portal for details.",
    tag,
  }), { vapidDetails, TTL: 3600, urgency: "high", topic: tag });
  const response = await fetch(details.endpoint, {
    method: "POST", headers: details.headers as Record<string, string>,
    body: details.body ? new Uint8Array(details.body) : undefined,
    redirect: "error", signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new DeliveryError(response.status === 429 || response.status >= 500, false, response.status);
}
