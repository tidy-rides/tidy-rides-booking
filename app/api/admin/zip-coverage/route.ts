import { and, asc, eq } from "drizzle-orm";
import { currentUser } from "@/lib/auth/session";
import { allUsZipsEnabled, customerZip } from "@/lib/booking/coverage";
import { getDb } from "@/lib/db";
import { contractorZips } from "@/lib/db/operations";
import { serviceAreas, users } from "@/lib/db/schema";

export async function GET(request: Request) {
  const headers = { "Cache-Control": "private, no-store" };
  const user = await currentUser();
  if (user?.role !== "admin") {
    return Response.json({ error: "Admin sign-in required." }, { status: user ? 403 : 401, headers });
  }
  const zip = customerZip.safeParse(new URL(request.url).searchParams.get("zip"));
  if (!zip.success) return Response.json({ error: "Enter a five-digit service ZIP code." }, { status: 400, headers });

  const db = getDb();
  const [[area], contractors] = await Promise.all([
    db.select({ active: serviceAreas.active }).from(serviceAreas).where(eq(serviceAreas.zip, zip.data)),
    db.select({ email: users.email }).from(contractorZips).innerJoin(users, eq(users.id, contractorZips.employeeId))
      .where(and(eq(contractorZips.zip, zip.data), eq(users.role, "employee"), eq(users.active, true)))
      .orderBy(asc(users.email)),
  ]);
  const serviceAreaEnabled = Boolean(area?.active || allUsZipsEnabled());
  return Response.json({
    zip: zip.data, serviceAreaEnabled, covered: serviceAreaEnabled && contractors.length > 0,
    contractors: contractors.map(({ email }) => email),
  }, { headers });
}
