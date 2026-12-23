import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { and, eq, gt, lte, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { loginLinks } from "./schema";
import { startPasswordSession } from "./session";

const derive = promisify(scrypt);

export async function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  const digest = await derive(password, salt, 64) as Buffer;
  return salt + ":" + digest.toString("hex");
}

function credentials() {
  const email = process.env.ADMIN_PASSWORD_EMAIL?.trim().toLowerCase();
  return email ? parseHash(email, process.env.ADMIN_PASSWORD_HASH) : null;
}

function parseHash(email: string, value: string | null | undefined) {
  const match = /^([a-f0-9]{32}):([a-f0-9]{128})$/.exec(value ?? "");
  return email && match ? { email, salt: match[1], digest: Buffer.from(match[2], "hex") } : null;
}

export function adminPasswordEnabled() {
  return credentials() !== null;
}

export async function signInAdmin(email: string, password: string) {
  const config = credentials();
  if (!config || email !== config.email) return false;
  const [admin] = await getDb().select({ id: users.id }).from(users)
    .where(and(eq(users.email, email), eq(users.role, "admin")));
  return admin ? authenticate(admin.id, config, password) : false;
}

export async function signInEmployee(email: string, password: string) {
  const [employee] = await getDb().select({ id: users.id, hash: users.passwordHash }).from(users)
    .where(and(eq(users.email, email), eq(users.role, "employee"), eq(users.active, true)));
  if (!employee) return false;
  const config = parseHash(email, employee.hash);
  return config && employee.hash ? authenticate(employee.id, config, password, employee.hash) : false;
}

async function verifyPasswordAttempt(config: NonNullable<ReturnType<typeof parseHash>>, password: string) {
  const key = "staff-password:" + config.email;
  const db = getDb();
  const now = new Date();
  const permitted = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`);
    await tx.delete(loginLinks).where(and(eq(loginLinks.email, key), lte(loginLinks.expiresAt, now)));
    const attempts = await tx.select({ digest: loginLinks.digest }).from(loginLinks)
      .where(and(eq(loginLinks.email, key), gt(loginLinks.expiresAt, now))).limit(5);
    if (attempts.length >= 5) return false;
    await tx.insert(loginLinks).values({
      digest: randomBytes(32).toString("hex"), email: key, usedAt: now,
      expiresAt: new Date(now.getTime() + 15 * 60_000),
    });
    return true;
  });
  if (!permitted) return false;
  const candidate = await derive(password, config.salt, 64) as Buffer;
  return timingSafeEqual(candidate, config.digest);
}

// Self-service password changes share the existing staff credential attempt limit.
export async function verifyEmployeeCurrentPassword(email: string, storedHash: string, password: string) {
  const config = parseHash(email, storedHash);
  return config ? verifyPasswordAttempt(config, password) : false;
}

async function authenticate(userId: string, config: NonNullable<ReturnType<typeof parseHash>>, password: string, employeeHash?: string) {
  if (!await verifyPasswordAttempt(config, password)) return false;
  if (!await startPasswordSession(userId, employeeHash)) return false;
  await getDb().delete(loginLinks).where(eq(loginLinks.email, "staff-password:" + config.email));
  return true;
}
