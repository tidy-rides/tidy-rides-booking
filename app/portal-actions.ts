"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { bookingConfig } from "@/lib/booking/config";
import { minorAmount } from "@/lib/booking/price";
import { currentUser, signOut } from "@/lib/auth/session";
import { applyOperation, PortalError } from "@/lib/portal/operations";

export async function submitOperation(_: { message: string; ok?: boolean }, form: FormData) {
  const user = await currentUser();
  if (!user) return { message: "Sign in to continue." };
  const clean = Object.fromEntries([...form.entries()].filter(([key]) => !key.startsWith("$ACTION_")));
  const input: Record<string, unknown> = { ...clean, active: form.has("active"), requiresMakeModel: form.has("requiresMakeModel"), extraIds: form.getAll("extraIds") };
  if (["employee", "employee-contact", "my-notifications"].includes(String(input.action))) input.smsConsent = form.has("smsConsent");
  let result: Awaited<ReturnType<typeof applyOperation>>;
  try {
    if (input.action === "promo") {
      const scale = input.kind === "percentage" ? 100 : bookingConfig()?.scale ?? 100;
      const parsed = minorAmount(String(input.valueMajor ?? ""), scale);
      if (!parsed || (input.kind === "percentage" && parsed > 10000)) throw new PortalError("Enter a positive discount (maximum 100% for percentage codes).", 422);
      input.value = parsed;
    }
    if (input.action === "catalog") {
      const scale = bookingConfig()?.scale ?? 100;
      const parseMoney = (value: string) => {
        const parsed = minorAmount(value, scale);
        if (parsed === undefined) throw new PortalError("Enter a valid nonnegative price.", 422);
        return parsed;
      };
      if (typeof input.priceMajor === "string") input.price = parseMoney(input.priceMajor);
      if (typeof input.quantityPricesMajor === "string") {
        input.quantityPrices = input.quantityPricesMajor.split("\n").map((line) => line.trim()).filter(Boolean).map((line) => {
          const match = /^(\d+)\s*=\s*(\d+(?:\.\d+)?)$/.exec(line);
          if (!match) throw new PortalError("Enter each tier as quantity=total price.", 422);
          return { quantity: Number(match[1]), total: parseMoney(match[2]) };
        });
      }
      if (typeof input.tipPresetsMajor === "string") {
        input.tipPresets = input.tipPresetsMajor.trim() ? input.tipPresetsMajor.split(",").map((value) => parseMoney(value.trim())) : [];
      }
    }
    if (input.action === "progress") input.photos = form.getAll("photos");
    if (input.action === "daily-availability") input.hours = form.getAll("hours").map(Number);
    if (input.action === "weekly-availability") {
      try { input.rules = JSON.parse(String(input.rules)); }
      catch { throw new PortalError("Invalid weekly schedule.", 400); }
    }
    if (input.action === "availability-exception") {
      if (!input.id) delete input.id;
      input.startMinute = input.startMinute === "" ? null : Number(input.startMinute);
      input.endMinute = input.endMinute === "" ? null : Number(input.endMinute);
    }
    result = await applyOperation(user, input);
    if (input.action === "my-password") await signOut();
    revalidatePath("/" + user.role);
    if (["progress", "refund", "cancel", "reschedule"].includes(String(form.get("action")))) {
      revalidatePath("/admin");
      revalidatePath("/employee");
      revalidatePath("/customer");
    }
    if (["item-extras", "catalog"].includes(String(form.get("action")))) {
      revalidatePath("/book");
      revalidatePath("/embed/book");
    }
  } catch (error) {
    return { message: error instanceof PortalError ? error.message : "Unable to save your changes. Try again." };
  }
  if (input.action === "my-password") redirect("/employee/login?password=changed");
  return { message: result.message ?? "Saved.", ok: !result.warning };
}

