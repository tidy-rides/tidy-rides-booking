import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { employeePushSubscriptions } from "@/lib/db/operations";
import { employeeInvitations, loginLinks, sessions } from "./schema";
import { hashPassword } from "./admin-password";
import { appOrigin, sendEmail } from "@/lib/integrations/providers";

type Transaction = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];
const digest = (token: string) => createHash("sha256").update(token).digest("hex");
const lifetimeMs = 48 * 60 * 60 * 1000;
export const invitationTokenPattern = /^[A-Za-z0-9_-]{43}$/;

export async function stageEmployeeInvitation(tx: Transaction, employee: { id: string; email: string }) {
  const token = randomBytes(32).toString("base64url");
  const now = new Date();
  const values = { employeeId: employee.id, email: employee.email, digest: digest(token), createdAt: now, expiresAt: new Date(now.getTime() + lifetimeMs) };
  await tx.insert(employeeInvitations).values(values).onConflictDoUpdate({
    target: employeeInvitations.employeeId, set: values,
  });
  return { ...values, token };
}

export async function deliverEmployeeInvitation(invite: Awaited<ReturnType<typeof stageEmployeeInvitation>>) {
  try {
    const origin = appOrigin();
    if (!origin) throw new Error("Missing application origin");
    await sendEmail(invite.email, "Welcome to Tidy Rides — set your password",
      "Welcome to Tidy Rides!\n\nYour contractor account is ready. Set your own password using this secure link:\n" +
      origin + "/employee/setup-password#token=" + invite.token +
      "\n\nThis link expires in 48 hours and can only be used once. After setting your password, sign in to the employee portal using your email and new password.\n\nIf you were not expecting this invitation, contact your Tidy Rides administrator.\n\n– Tidy Rides",
      "employee-invite/" + invite.digest);
    return true;
  } catch {
    // A failed or ambiguous request can be retried explicitly by the admin.
    // Never delete a newer invite if two admin operations overlap.
    await getDb().delete(employeeInvitations).where(eq(employeeInvitations.digest, invite.digest)).catch(() => undefined);
    return false;
  }
}

export async function completeEmployeeInvitation(token: string, password: string) {
  if (!invitationTokenPattern.test(token)) return false;
  const key = digest(token);
  // Reject arbitrary tokens before expensive password hashing.
  const [candidate] = await getDb().select({ id: employeeInvitations.employeeId }).from(employeeInvitations)
    .innerJoin(users, eq(users.id, employeeInvitations.employeeId)).where(and(
      eq(employeeInvitations.digest, key), gt(employeeInvitations.expiresAt, new Date()),
      eq(users.email, employeeInvitations.email), eq(users.role, "employee"), eq(users.active, true), isNull(users.passwordHash),
    ));
  if (!candidate) return false;
  const passwordHash = await hashPassword(password);
  return getDb().transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended('tidy-operations', 0))`);
    const now = new Date();
    const [invite] = await tx.select().from(employeeInvitations).where(and(
      eq(employeeInvitations.digest, key), gt(employeeInvitations.expiresAt, now),
    )).for("update");
    if (!invite) return false;
    const [employee] = await tx.update(users).set({ passwordHash, emailVerifiedAt: now }).where(and(
      eq(users.id, invite.employeeId), eq(users.email, invite.email), eq(users.role, "employee"),
      eq(users.active, true), isNull(users.passwordHash),
    )).returning({ id: users.id, email: users.email });
    if (!employee) return false;
    await tx.delete(employeeInvitations).where(eq(employeeInvitations.employeeId, employee.id));
    await tx.delete(sessions).where(eq(sessions.userId, employee.id));
    await tx.delete(employeePushSubscriptions).where(eq(employeePushSubscriptions.employeeId, employee.id));
    await tx.delete(loginLinks).where(inArray(loginLinks.email, [employee.email, "staff-password:" + employee.email]));
    return true;
  });
}
