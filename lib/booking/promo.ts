import { and, count, eq, ne, or, isNotNull } from "drizzle-orm";
import { Temporal } from "@js-temporal/polyfill";
import { z } from "zod";
import { getDb } from "@/lib/db";
import { bookings, promoCodes } from "@/lib/db/schema";

export const promoCodeInput = z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9_-]{0,39}$/);
export const consumesRedemption = or(isNotNull(bookings.paidAt), and(ne(bookings.status, "cancelled"), ne(bookings.paymentStatus, "expired")))!;
type Transaction = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];

export async function availablePromo(db: ReturnType<typeof getDb> | Transaction, code: string, currency: string, lock = false) {
  const query = db.select().from(promoCodes).where(eq(promoCodes.code, code));
  const [promo] = lock ? await query.for("update") : await query;
  const today = Temporal.Now.plainDateISO(process.env.BOOKING_TIME_ZONE || "UTC").toString();
  if (!promo || !promo.active || promo.currency !== currency ||
      (promo.startsOn && promo.startsOn > today) || (promo.endsOn && promo.endsOn < today)) return null;
  if (promo.maxUses !== null) {
    const [{ used }] = await db.select({ used: count() }).from(bookings)
      .where(and(eq(bookings.promoCodeId, promo.id), consumesRedemption));
    if (used >= promo.maxUses) return null;
  }
  return promo;
}
