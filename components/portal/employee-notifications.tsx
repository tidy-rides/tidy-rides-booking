"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";

async function updateSubscription(input: object) {
  const response = await fetch("/api/employee/push", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input),
  });
  if (!response.ok) throw new Error("Unable to update device registration.");
  return response.json() as Promise<{ enabled: boolean }>;
}

function decodeKey(value: string) {
  return Uint8Array.from(atob(value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "=")), (ch) => ch.charCodeAt(0));
}

export function EmployeePushSettings({ publicKey }: { publicKey: string | null }) {
  const [supported, setSupported] = useState<boolean | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [permission, setPermission] = useState<NotificationPermission>("default");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    const ok = window.isSecureContext && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
    setSupported(ok);
    if (!ok) return;
    setPermission(Notification.permission);
    let mounted = true;
    void (async () => {
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.getSubscription();
      if (subscription) {
        const result = await updateSubscription({ action: "status", endpoint: subscription.endpoint });
        if (mounted) setEnabled(result.enabled);
      }
    })().catch(() => { if (mounted) setMessage("Couldn’t check notification settings. Try again."); });
    return () => { mounted = false; };
  }, []);

  async function toggle() {
    if (!publicKey && !enabled) return;
    setBusy(true);
    setMessage("");
    try {
      if (!enabled) {
        // Permission must be requested from a direct tap, especially on iOS.
        const choice = await Notification.requestPermission();
        setPermission(choice);
        if (choice !== "granted") { setMessage("Enable notifications in your device settings to receive assignment alerts."); return; }
      }
      const registration = await navigator.serviceWorker.getRegistration("/employee");
      if (!registration?.active) throw new Error("The employee app is still starting. Refresh and try again.");
      let subscription = await registration.pushManager.getSubscription();
      if (enabled) {
        if (subscription) {
          await updateSubscription({ action: "unsubscribe", endpoint: subscription.endpoint });
          await subscription.unsubscribe();
        }
        setEnabled(false);
        setMessage("Push notifications disabled on this device.");
        return;
      }
      const key = decodeKey(publicKey!);
      const previousKey = subscription?.options.applicationServerKey;
      if (subscription && (!previousKey || Array.from(new Uint8Array(previousKey)).join(",") !== Array.from(key).join(","))) {
        await subscription.unsubscribe();
        subscription = null;
      }
      subscription ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
      const result = await updateSubscription({ action: "subscribe", subscription: subscription.toJSON() });
      setEnabled(result.enabled);
      setMessage("Assignment notifications enabled on this device.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Unable to update push notifications.");
    } finally { setBusy(false); }
  }

  return <div className="grid gap-3">
    <p className="text-sm text-muted">Get alerts when a confirmed booking is assigned to you, even when the app is closed.</p>
    {supported === null ? <p className="text-sm text-muted">Checking device support…</p>
      : !supported ? <p className="text-sm text-muted">Push is unavailable in this browser. On iPhone or iPad, install the employee app from Safari and open it from your home screen.</p>
      : <><p className="text-sm font-medium">{enabled ? "Enabled on this device" : "Not enabled on this device"}</p>
        {!publicKey && !enabled ? <p className="text-sm text-muted">Push notifications are not configured yet.</p>
          : permission === "denied" && !enabled ? <p className="text-sm text-muted">Notifications are blocked. Allow them in your browser or device settings.</p>
          : <Button type="button" disabled={busy} className="justify-self-start" onClick={toggle}>{busy ? "Saving…" : enabled ? "Disable push notifications" : "Enable push notifications"}</Button>}
      </>}
    {message && <p role="status" className="text-sm text-muted">{message}</p>}
  </div>;
}
