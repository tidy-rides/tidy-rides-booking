"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";

export function SetupPasswordForm() {
  const [token, setToken] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const candidate = new URLSearchParams(window.location.hash.slice(1)).get("token");
    if (candidate && /^[A-Za-z0-9_-]{43}$/.test(candidate)) {
      setToken(candidate);
      window.history.replaceState(null, "", window.location.pathname);
    }
    setLoaded(true);
  }, []);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token || busy) return;
    const form = new FormData(event.currentTarget);
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/employee/setup-password", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, password: form.get("password"), confirmPassword: form.get("confirmPassword") }) });
      if (!response.ok) { setError((await response.json()).error ?? "Unable to set password."); return; }
      window.location.replace("/employee/login?password=setup");
    } catch { setError("Unable to set your password. Try again."); }
    finally { setBusy(false); }
  }
  if (!loaded) return <p role="status">Loading invitation…</p>;
  if (!token) return <p role="alert">Open your password setup invitation from your email. If you need a new link, contact your administrator.</p>;
  return <form onSubmit={submit} className="grid gap-4">
    <p className="text-sm text-muted">Use at least 14 characters.</p>
    <label className="grid gap-1 text-sm font-medium">New password
      <input name="password" type="password" autoComplete="new-password" minLength={14} maxLength={256} required className="rounded-lg border border-edge p-3" />
    </label>
    <label className="grid gap-1 text-sm font-medium">Confirm password
      <input name="confirmPassword" type="password" autoComplete="new-password" minLength={14} maxLength={256} required className="rounded-lg border border-edge p-3" />
    </label>
    {error && <p role="alert" className="text-sm text-red-800">{error}</p>}
    <Button type="submit" disabled={busy}>{busy ? "Setting password…" : "Set password"}</Button>
  </form>;
}
