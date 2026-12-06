"use server";

import { revalidatePath } from "next/cache";
import { currentUser } from "@/lib/auth/session";
import { applyOperation, PortalError } from "@/lib/portal/operations";

export async function submitOperation(_: { message: string; ok?: boolean }, form: FormData) {
  const user = await currentUser();
  if (!user) return { message: "Sign in to continue." };
  const clean = Object.fromEntries([...form.entries()].filter(([key]) => !key.startsWith("$ACTION_")));
  const input = { ...clean, active: form.has("active"), extraIds: form.getAll("extraIds") };
  try {
    await applyOperation(user, input);
    revalidatePath("/" + user.role);
    if (form.get("action") === "progress") {
      revalidatePath("/admin");
      revalidatePath("/employee");
      revalidatePath("/customer");
    }
    if (form.get("action") === "item-extras") {
      revalidatePath("/book");
      revalidatePath("/embed/book");
    }
    return { message: "Saved.", ok: true };
  } catch (error) {
    return { message: error instanceof PortalError ? error.message : "Unable to save your changes. Try again." };
  }
}
