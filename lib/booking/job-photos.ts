import { and, asc, eq, or, isNull } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { jobPhotos } from "@/lib/db/operations";
import { bookings, users } from "@/lib/db/schema";

export function photoMetadata(bookingId: string) {
  return getDb().select({ id: jobPhotos.id, kind: jobPhotos.kind, position: jobPhotos.position })
    .from(jobPhotos).where(eq(jobPhotos.bookingId, bookingId)).orderBy(asc(jobPhotos.position));
}
export async function authorizedPhoto(id: string, user: typeof users.$inferSelect) {
  const [row] = await getDb().select({ jpeg: jobPhotos.jpeg }).from(jobPhotos)
    .innerJoin(bookings, eq(bookings.id, jobPhotos.bookingId))
    .where(and(eq(jobPhotos.id, id), user.role === "admin" ? undefined :
      user.role === "employee" ? eq(bookings.employeeId, user.id) :
      or(eq(bookings.customerId, user.id), user.emailVerifiedAt ? and(isNull(bookings.customerId), eq(bookings.email, user.email)) : undefined)));
  return row;
}
export function photoResponse(jpeg: Buffer) {
  return new Response(new Uint8Array(jpeg), { headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
}
