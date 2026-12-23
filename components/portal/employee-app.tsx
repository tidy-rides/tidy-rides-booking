"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";

type InstallEvent = Event & {
  prompt(): Promise<unknown>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

type AppState = { prompt: InstallEvent | null; setPrompt: (value: InstallEvent | null) => void; installed: boolean };
const EmployeeAppContext = createContext<AppState | null>(null);

export function EmployeeAppProvider({ children }: { children: ReactNode }) {
  const [prompt, setPrompt] = useState<InstallEvent | null>(null);
  const [installed, setInstalled] = useState(false);

  useEffect(() => {
    const display = window.matchMedia("(display-mode: standalone)");
    const updateDisplay = () => setInstalled(display.matches || Boolean((navigator as Navigator & { standalone?: boolean }).standalone));
    updateDisplay();
    display.addEventListener("change", updateDisplay);
    const onPrompt = (event: Event) => {
      event.preventDefault();
      setPrompt(event as InstallEvent);
    };
    const onInstalled = () => { setInstalled(true); setPrompt(null); };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);

    // Only the employee portal is controlled. Never store employee data in a cache.
    if (window.isSecureContext && "serviceWorker" in navigator) {
      void navigator.serviceWorker.register("/employee-sw.js", { scope: "/employee", updateViaCache: "none" }).catch(() => {
        // Manual browser installation remains available where supported.
      });
    }
    return () => {
      display.removeEventListener("change", updateDisplay);
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  return <EmployeeAppContext.Provider value={{ prompt, setPrompt, installed }}>{children}</EmployeeAppContext.Provider>;
}

export function EmployeeInstallButton() {
  const context = useContext(EmployeeAppContext);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const prompt = context?.prompt;

  if (context?.installed) return <p role="status" className="rounded-lg bg-cream p-3 text-sm text-forest font-semibold">You’re using the installed employee app.</p>;

  return <div className="grid gap-2">
    {prompt && <Button type="button" disabled={busy} onClick={async () => {
      setBusy(true);
      setMessage("");
      try {
        await prompt.prompt();
        const choice = await prompt.userChoice;
        setMessage(choice.outcome === "accepted" ? "Installation accepted. Look for Tidy Rides on your device." : "You can still install using the browser menu.");
      } catch {
        setMessage("Use your browser menu to install the app.");
      } finally {
        context.setPrompt(null);
        setBusy(false);
      }
    }}>{busy ? "Opening install dialog…" : "Install Tidy Rides"}</Button>}
    {!prompt && !message && <p className="text-sm text-muted">If your browser offers an install button, it will appear here. Otherwise, follow the steps below.</p>}
    {message && <p role="status" className="text-sm text-muted">{message}</p>}
  </div>;
}

export function CopyInstallLink({ platform }: { platform: "android" | "ios" }) {
  const [message, setMessage] = useState("");
  const path = "/employee/install#" + platform;
  return <div className="mt-4 grid gap-2">
    <button type="button" className="min-h-11 rounded-lg border border-edge px-3 py-2 text-sm font-medium text-forest"
      onClick={async () => {
        const url = new URL(path, window.location.origin).href;
        try {
          await navigator.clipboard.writeText(url);
          setMessage("Link copied.");
        } catch {
          setMessage(url);
        }
      }}>Copy {platform === "android" ? "Android" : "iOS"} install link</button>
    {message && <p role="status" className="break-all text-xs text-muted">{message}</p>}
  </div>;
}
