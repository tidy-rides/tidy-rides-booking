import { BookingError, bookingInput, reserve } from "@/lib/booking/service";

export async function POST(request: Request) {
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json") {
    return Response.json({ error: "Send a JSON booking request." }, { status: 415 });
  }
  const input = bookingInput.safeParse(await request.json().catch(() => null));
  if (!input.success) return Response.json({ error: "Check your selection and customer details." }, { status: 400 });
  try {
    return Response.json(await reserve(input.data), { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof BookingError) return Response.json({ error: error.message }, { status: error.status });
    return Response.json({ error: "Booking is temporarily unavailable. Try again." }, { status: 503 });
  }
}
