import { z } from "zod";
import { appOrigin } from "@/lib/integrations/providers";
import { completeEmployeeInvitation, invitationTokenPattern } from "@/lib/auth/employee-invitation";

const headers = { "Cache-Control": "private, no-store" };
const input = z.object({
  token: z.string().regex(invitationTokenPattern),
  password: z.string().min(14).max(256),
  confirmPassword: z.string().max(256),
});
export async function POST(request: Request) {
  if (!appOrigin() || request.headers.get("origin") !== appOrigin()) return Response.json({ error: "Invalid request origin." }, { status: 403, headers });
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json") return Response.json({ error: "Send JSON." }, { status: 415, headers });
  const parsed = input.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Use a valid invitation and a password of at least 14 characters." }, { status: 400, headers });
  const { token, password, confirmPassword } = parsed.data;
  if (password !== confirmPassword) return Response.json({ error: "Passwords do not match." }, { status: 422, headers });
  try {
    if (!await completeEmployeeInvitation(token, password)) return Response.json({ error: "This invitation is expired, invalid or already used. Ask your administrator for a new link." }, { status: 409, headers });
    return Response.json({ ok: true }, { headers });
  } catch {
    return Response.json({ error: "Unable to set your password. Try again later." }, { status: 500, headers });
  }
}
