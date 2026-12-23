"use client";
import { useState } from "react";
import { Button } from "@/components/ui/button";
export function PrivateLink({ url, label }: { url: string; label: string }) {
  const [message, setMessage] = useState("");
  return <div className="grid gap-2">
    <label className="grid gap-1 text-sm font-medium">{label}<input readOnly value={url} onFocus={(event) => event.target.select()} className="min-w-0 rounded-lg border border-edge bg-white px-3 py-2 text-sm font-normal" /></label>
    <div className="flex flex-wrap items-center gap-3"><Button type="button" variant="outline" onClick={async () => {
      try { await navigator.clipboard.writeText(url); setMessage("Copied."); } catch { setMessage("Select the link above to copy it."); }
    }}>Copy link</Button><a className="text-sm underline" href={url} target="_blank" rel="noopener noreferrer">Open link</a>
    {message && <span role="status" className="text-sm text-muted">{message}</span>}</div>
  </div>;
}
