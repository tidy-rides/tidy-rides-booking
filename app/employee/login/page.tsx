import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth/session";
import { AdminLoginForm } from "@/app/admin/login/form";
import { loginWithEmployeePassword } from "./actions";

export default async function Page({ searchParams }: { searchParams: Promise<{ password?: string }> }) {
  if ((await currentUser())?.role === "employee") redirect("/employee");
  const passwordStatus = (await searchParams).password;
  return <main className="mx-auto max-w-md px-5 py-12">
    <h1 className="mb-5 font-serif text-4xl">Employee sign-in</h1>
    {passwordStatus === "setup" && <p role="status" className="mb-4 rounded-lg border border-edge bg-white p-3 text-sm text-forest">Password set. Sign in with your email and new password.</p>}
    {passwordStatus === "changed" && <p role="status" className="mb-4 rounded-lg border border-edge bg-white p-3 text-sm text-forest">Password updated. Sign in with your new password.</p>}
    <div className="rounded-xl border border-edge bg-white p-5"><AdminLoginForm login={loginWithEmployeePassword} emailLabel="Employee email" /></div>
    <div className="mt-4 flex flex-wrap gap-4 text-sm underline underline-offset-4">
      <a href="/employee/install">Install employee app</a>
      <a href="/sign-in">Sign in with an email link</a>
    </div>
  </main>;
}
