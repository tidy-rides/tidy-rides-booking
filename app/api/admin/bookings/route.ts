import { currentUser } from "@/lib/auth/session";
import { adminBookingInput, BookingError, reserve } from "@/lib/booking/service";
import { appOrigin } from "@/lib/integrations/providers";

const reply = (data: object, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
export async function POST(request: Request) {
  if (!appOrigin() || request.headers.get("origin") !== appOrigin()) return reply({ error: "Invalid origin." }, 403);
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json") return reply({ error: "Send JSON." }, 415);
  const user = await currentUser();
  if (!user || user.role !== "admin") return reply({ error: "Admin access required." }, user ? 403 : 401);
  const input = adminBookingInput.safeParse(await request.json().catch(() => null));
  if (!input.success) return reply({ error: "Check your booking details." }, 400);
  try {
    return reply(await reserve(input.data, { actorId: user.id, offlinePaid: input.data.offlinePaid }), 201);
  } catch (error) {
    return reply({ error: error instanceof BookingError ? error.message : "Unable to save the booking. Try again." }, error instanceof BookingError ? error.status : 503);
  }
}
