import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { bookings, users } from "@/lib/db/schema";
import { appOrigin, emailEnabled, sendEmail } from "@/lib/integrations/providers";
import { loginLinks, sessions } from "./schema";
import { employeePushSubscriptions } from "@/lib/db/operations";
import { pushDeviceCookie } from "./push-device";

const cookieName = "tidy_session";
const lifetime = 7 * 24 * 60 * 60;
const token = () => randomBytes(32).toString("base64url");
const hash = (value: string) => createHash("sha256").update(value).digest("hex");

export async function requestLogin(email: string) {
  const origin = appOrigin();
  if (!origin || !emailEnabled()) throw new Error("Sign-in is unavailable.");
  const db = getDb();
  const secret = token();
  const digest = hash(secret);
  const created = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended('tidy-sign-in-rate', 0))`);
    const minuteAgo = new Date(Date.now() - 60_000);
    const maximum = Number(process.env.SIGN_IN_LINKS_PER_MINUTE ?? "50");
    const cutoff = Number.isSafeInteger(maximum) && maximum > 0 ? maximum : 50;
    const [{ total }] = await tx.select({ total: sql<number>`count(*)::integer` }).from(loginLinks).where(gt(loginLinks.createdAt, minuteAgo));
    if (total >= cutoff) return false;
    const [recent] = await tx.select({ digest: loginLinks.digest }).from(loginLinks).where(and(
      eq(loginLinks.email, email), gt(loginLinks.createdAt, minuteAgo),
    )).limit(1);
    if (recent) return false;
    await tx.insert(loginLinks).values({ digest, email, expiresAt: new Date(Date.now() + 15 * 60_000) });
    return true;
  });
  if (!created) return;
  try {
    await sendEmail(email, "Sign in to Tidy Rides",
      "Continue signing in: " + origin + "/sign-in#token=" + secret + "\nThis link expires in 15 minutes.", "login/" + digest);
  } catch (error) {
    await db.update(loginLinks).set({ usedAt: new Date() }).where(eq(loginLinks.digest, digest));
    throw error;
  }
}

export async function finishLogin(value: string) {
  if (!/^[\w-]{43}$/.test(value)) return null;
  const secret = token();
  const now = new Date();
  const user = await getDb().transaction(async (tx) => {
    // Serialize identity changes with contractor email updates.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended('tidy-operations', 0))`);
    const [link] = await tx.update(loginLinks).set({ usedAt: now }).where(and(
      eq(loginLinks.digest, hash(value)), isNull(loginLinks.usedAt), gt(loginLinks.expiresAt, now),
    )).returning({ email: loginLinks.email });
    if (!link) return null;
    const [verified] = await tx.insert(users).values({ email: link.email, emailVerifiedAt: now })
      .onConflictDoUpdate({ target: users.email, set: { emailVerifiedAt: now } }).returning();
    if (!verified.active) return null;
    if (verified.role === "customer") {
      await tx.update(bookings).set({ customerId: verified.id }).where(and(
        eq(bookings.email, verified.email), isNull(bookings.customerId),
      ));
    }
    await tx.insert(sessions).values({
      digest: hash(secret), userId: verified.id, expiresAt: new Date(now.getTime() + lifetime * 1000),
    });
    return verified;
  });
  if (!user) return null;
  await setSessionCookie(secret, user.id);
  return user;
}

async function setSessionCookie(secret: string, userId: string) {
  const store = await cookies();
  const device = z.uuid().safeParse(store.get(pushDeviceCookie)?.value);
  if (device.success) {
    const [registered] = await getDb().select().from(employeePushSubscriptions).where(eq(employeePushSubscriptions.id, device.data));
    if (registered && registered.employeeId !== userId) {
      await getDb().delete(employeePushSubscriptions).where(and(eq(employeePushSubscriptions.id, device.data), eq(employeePushSubscriptions.employeeId, registered.employeeId)));
      store.delete(pushDeviceCookie);
    }
  }
  store.set(cookieName, secret, {
    httpOnly: true, sameSite: "lax", path: "/", secure: appOrigin()?.startsWith("https:") ?? true, maxAge: lifetime,
  });
}

export async function startPasswordSession(userId: string, employeeHash?: string) {
  const secret = token();
  const created = await getDb().transaction(async (tx) => {
    const [user] = await tx.select({ id: users.id }).from(users).where(and(
      eq(users.id, userId), eq(users.active, true),
      employeeHash ? and(eq(users.role, "employee"), eq(users.passwordHash, employeeHash)) : eq(users.role, "admin"),
    )).for("share");
    if (!user) return false;
    await tx.insert(sessions).values({
      digest: hash(secret), userId, expiresAt: new Date(Date.now() + lifetime * 1000),
    });
    return true;
  });
  if (created) await setSessionCookie(secret, userId);
  return created;
}

export async function currentUser() {
  const secret = (await cookies()).get(cookieName)?.value;
  if (!secret || !/^[\w-]{43}$/.test(secret)) return null;
  const [session] = await getDb().select({ user: users }).from(sessions).innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.digest, hash(secret)), gt(sessions.expiresAt, new Date()), eq(users.active, true)));
  return session?.user ?? null;
}

export async function requireRole(role: typeof users.$inferSelect.role) {
  const user = await currentUser();
  if (!user) redirect(role === "employee" ? "/employee/login" : "/sign-in");
  if (user.role !== role) redirect("/" + user.role);
  return user;
}

export async function signOut() {
  const store = await cookies();
  const value = store.get(cookieName)?.value;
  const device = z.uuid().safeParse(store.get(pushDeviceCookie)?.value);
  if (value || device.success) {
    await getDb().transaction(async (tx) => {
      if (device.success) await tx.delete(employeePushSubscriptions).where(eq(employeePushSubscriptions.id, device.data));
      if (value) await tx.delete(sessions).where(eq(sessions.digest, hash(value)));
    });
  }
  store.delete(pushDeviceCookie);
  store.delete(cookieName);
}
