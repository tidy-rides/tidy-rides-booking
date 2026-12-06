"use client";

import { useEffect, useState } from "react";

type Coverage = { zip: string; covered: boolean; serviceAreaEnabled: boolean; contractors: string[] };
type Lookup = Coverage | { zip: string; error: true };

export function ZipCoverageLookup() {
  const [zip, setZip] = useState("");
  const [result, setResult] = useState<Lookup>();
  const [attempt, setAttempt] = useState(0);
  const valid = zip.length === 5 && zip !== "00000";
  const current = valid && result?.zip === zip ? result : undefined;

  useEffect(() => {
    if (!valid) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch("/api/admin/zip-coverage?zip=" + zip, { signal: controller.signal, cache: "no-store" });
        if (!response.ok) throw new Error("Lookup failed");
        const data: Coverage = await response.json();
        if (!controller.signal.aborted) setResult(data);
      } catch {
        if (!controller.signal.aborted) setResult({ zip, error: true });
      }
    }, 250);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [zip, valid, attempt]);

  return <section aria-labelledby="zip-lookup-title" className="grid gap-3 rounded-xl border border-edge bg-white p-4 sm:p-6">
    <h2 id="zip-lookup-title" className="text-lg font-semibold">Check a ZIP code</h2>
    <label className="grid max-w-xs gap-1 text-sm font-medium">
      Search ZIP code
      <input type="text" inputMode="numeric" autoComplete="off" value={zip}
        placeholder="Enter five digits" className="min-h-11 rounded-lg border border-edge px-3 text-base"
        onChange={(event) => {
          setZip(event.currentTarget.value.replace(/\D/g, "").slice(0, 5));
          setResult(undefined);
        }} />
    </label>
    <div role="status" aria-live="polite" className="min-h-6 text-sm">
      {zip === "00000" ? <p>Enter a customer ZIP code.</p> : valid && (!current ? <p>Checking coverage…</p> :
        "error" in current ? <p>Couldn’t check coverage. <button type="button" className="font-semibold underline"
          onClick={() => { setResult(undefined); setAttempt((previous) => previous + 1); }}>Try again</button></p> :
        <div className="grid gap-1 rounded-lg bg-cream p-3">
          <p className="font-semibold">{current.zip} {current.covered ? "is covered" : "is not covered"}.</p>
          {!current.serviceAreaEnabled && <p>This ZIP is outside your enabled service area.</p>}
          {current.serviceAreaEnabled && !current.contractors.length && <p>No active contractor serves this ZIP code.</p>}
          {current.contractors.length > 0 && <ul className="flex flex-wrap gap-x-4 gap-y-1" aria-label="Active contractors covering this ZIP code">
            {current.contractors.map((email) => <li key={email} className="break-all">{email}</li>)}
          </ul>}
          {current.covered && <p className="text-muted">Bookable times depend on contractor shifts and existing jobs.</p>}
        </div>)}
    </div>
  </section>;
}
