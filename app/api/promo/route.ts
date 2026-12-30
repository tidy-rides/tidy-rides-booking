import { bookingConfig } from "@/lib/booking/config";
import { availablePromo, promoCodeInput } from "@/lib/booking/promo";
import { getDb } from "@/lib/db";

const reply = (data: object, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
export async function POST(request: Request) {
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json") return reply({ error: "Send JSON." }, 415);
  const body = await request.json().catch(() => null);
  const code = promoCodeInput.safeParse(body?.code);
  const config = bookingConfig();
  if (!code.success) return reply({ error: "Enter a valid promo code." }, 400);
  if (!config) return reply({ error: "Booking is unavailable." }, 503);
  try {
    const promo = await availablePromo(getDb(), code.data, config.currency);
    if (!promo) return reply({ error: "This promo code is unavailable or has reached its limit." }, 422);
    return reply({ code: promo.code, kind: promo.kind, value: promo.value });
  } catch {
    return reply({ error: "Unable to check the promo code. Try again." }, 503);
  }
}
