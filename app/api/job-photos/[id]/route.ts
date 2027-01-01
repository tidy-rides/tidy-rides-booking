import { currentUser } from "@/lib/auth/session";
import { authorizedPhoto, photoResponse } from "@/lib/booking/job-photos";
import { z } from "zod";
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  const { id } = await params;
  if (!user || !z.uuid().safeParse(id).success) return new Response(null, { status: 404 });
  const photo = await authorizedPhoto(id, user);
  return photo ? photoResponse(photo.jpeg) : new Response(null, { status: 404 });
}
