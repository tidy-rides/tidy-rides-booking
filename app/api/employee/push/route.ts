import { and, count, eq, sql } from "drizzle-orm";
import { cookies } from "next/headers";
import { z } from "zod";
import { currentUser } from "@/lib/auth/session";
import { pushDeviceCookie } from "@/lib/auth/push-device";
import { getDb } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { employeePushSubscriptions as subscriptions } from "@/lib/db/operations";
import { appOrigin } from "@/lib/integrations/providers";
import { pushEndpoint, pushPublicKey, pushSubscription } from "@/lib/integrations/push";

const headers = { "Cache-Control": "private, no-store" };
const reply = (data: object, status = 200) => Response.json(data, { status, headers });
const input = z.discriminatedUnion("action", [
  z.object({ action: z.literal("subscribe"), subscription: pushSubscription }),
  z.object({ action: z.literal("unsubscribe"), endpoint: pushEndpoint }),
  z.object({ action: z.literal("status"), endpoint: pushEndpoint }),
]);

export async function POST(request: Request) {
  if (!appOrigin() || request.headers.get("origin") !== appOrigin()) return reply({ error: "Invalid origin." }, 403);
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json") return reply({ error: "Send JSON." }, 415);
  const user = await currentUser();
  if (!user || user.role !== "employee") return reply({ error: "Employee sign-in required." }, user ? 403 : 401);
  const parsed = input.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return reply({ error: "Invalid push subscription." }, 400);
  const data = parsed.data;
  if (data.action === "subscribe" && !pushPublicKey()) return reply({ error: "Push is not configured." }, 503);
  const endpoint = data.action === "subscribe" ? data.subscription.endpoint : data.endpoint;
  const store = await cookies();
  const registered = await getDb().transaction(async (tx) => {
    // Serialize subscription changes, including shared-device reassignment.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended('tidy-operations', 0))`);
    const [employee] = await tx.select({ id: users.id }).from(users)
      .where(and(eq(users.id, user.id), eq(users.role, "employee"), eq(users.active, true))).for("share");
    if (!employee) return { denied: true };
    const [existing] = await tx.select().from(subscriptions).where(eq(subscriptions.endpoint, endpoint));
    if (data.action === "unsubscribe") {
      await tx.delete(subscriptions).where(and(eq(subscriptions.endpoint, endpoint), eq(subscriptions.employeeId, user.id)));
      return {};
    }
    if (data.action === "status") return { id: existing?.employeeId === user.id ? existing.id : undefined };
    const [{ total }] = await tx.select({ total: count() }).from(subscriptions).where(eq(subscriptions.employeeId, user.id));
    if (total >= 10 && existing?.employeeId !== user.id) return { limit: true };
    const previousDevice = z.uuid().safeParse(store.get(pushDeviceCookie)?.value);
    if (previousDevice.success && previousDevice.data !== existing?.id) {
      await tx.delete(subscriptions).where(and(eq(subscriptions.id, previousDevice.data), eq(subscriptions.employeeId, user.id)));
    }
    const [saved] = await tx.insert(subscriptions).values({
      endpoint, employeeId: user.id, ...data.subscription.keys,
    }).onConflictDoUpdate({ target: subscriptions.endpoint, set: { employeeId: user.id, ...data.subscription.keys } })
      .returning({ id: subscriptions.id });
    return saved;
  });
  if ("denied" in registered) return reply({ error: "Employee sign-in required." }, 403);
  if ("limit" in registered) return reply({ error: "Too many registered devices. Disable push on an old device first." }, 409);
  if (registered.id) store.set(pushDeviceCookie, registered.id, {
    httpOnly: true, sameSite: "lax", secure: appOrigin()?.startsWith("https:"), path: "/", maxAge: 365 * 86400,
  });
  else if (data.action === "unsubscribe") store.delete(pushDeviceCookie);
  return reply({ enabled: Boolean(registered.id) });
}
