"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { signInEmployee } from "@/lib/auth/admin-password";
import { signOut } from "@/lib/auth/session";

const input = z.object({ email: z.string().trim().toLowerCase().max(254).pipe(z.email()), password: z.string().min(1).max(256) });

export async function loginWithEmployeePassword(_: string, form: FormData) {
  const parsed = input.safeParse({ email: form.get("email"), password: form.get("password") });
  if (parsed.success && await signInEmployee(parsed.data.email, parsed.data.password).catch(() => false)) redirect("/employee");
  return "Sign-in failed. Check your email and password. If you have tried several times, wait 15 minutes.";
}

export async function logoutEmployee() {
  await signOut();
  redirect("/employee/login");
}
