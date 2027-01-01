"use client";
import { useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";

type Booking = {
  photos: { id: string; kind: "cleaning" | "dropoff"; position: number }[];
  reference: string; status: string; jobLabel?: string | null; pickup: string; dropoff: string; timeZone: string; canChange: boolean;
  alternatives: { id: string; startsAt: string; endsAt: string }[];
  requests: { status: string; windowId: string | null; createdAt: string }[];
};
async function operation(token: string, data: object): Promise<Booking> {
  const res = await fetch("/api/manage-booking", {
    method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store", body: JSON.stringify({ ...data, token }),
  });
  const result = await res.json();
  if (!res.ok) throw new Error(result.error ?? "Unable to load your booking.");
  return result;
}
const status = (value: string) => value.replaceAll("_", " ").replace(/^./, (c) => c.toUpperCase());

export function ManageBooking() {
  const [token, setToken] = useState("");
  const [booking, setBooking] = useState<Booking | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [mode, setMode] = useState<"cancel" | "reschedule" | null>(null);
  const [target, setTarget] = useState("");
  const [reason, setReason] = useState("");
  const [success, setSuccess] = useState("");
  useEffect(() => {
    const secret = window.location.hash.slice(1);
    if (!/^[A-Za-z0-9_-]{43}$/.test(secret)) { setError("Open the private link in your booking confirmation to continue."); setLoading(false); return; }
    setToken(secret);
    let active = true;
    operation(secret, { action: "view" }).then((result) => { if (active) setBooking(result); })
      .catch((err) => { if (active) setError(err.message); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);
  const format = (date: string) => new Intl.DateTimeFormat("en-US", { timeZone: booking?.timeZone, year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" }).format(new Date(date));
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoading(true); setError(""); setSuccess("");
    try {
      setBooking(await operation(token, { action: "change", windowId: mode === "cancel" ? "" : target, reason }));
      setMode(null); setReason(""); setTarget("");
      setSuccess("Your request has been sent. We’ll notify you once Tidy Rides reviews it.");
    } catch (err) { setError(err instanceof Error ? err.message : "Unable to submit your request."); } finally { setLoading(false); }
  }
  return <>
    {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}</p>}
    {loading && !booking && <p role="status">Loading your booking…</p>}
    {booking && <section className="grid gap-5 rounded-xl border border-edge bg-white p-5 sm:p-7">
      <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-xl font-semibold">Appointment details</h2><span className="rounded-full bg-cream px-3 py-1 text-sm font-medium">{booking.status === "refunded" || booking.status === "cancelled" ? status(booking.status) : booking.jobLabel ?? status(booking.status)}</span></div>
      <dl className="grid gap-4 sm:grid-cols-2">
        <div><dt className="text-sm text-muted">Pick-up</dt><dd className="font-medium">{format(booking.pickup)}</dd></div>
        <div><dt className="text-sm text-muted">Drop-off by</dt><dd className="font-medium">{format(booking.dropoff)}</dd></div>
      </dl>
      <p className="break-all text-xs text-muted">Reference: {booking.reference}</p>
      <p className="text-xs text-muted">Keep this private booking link secure. Anyone with the link can view booking photos and submit eligible change requests.</p>
      {(["cleaning", "dropoff"] as const).map(kind => { const photos = booking.photos.filter(photo => photo.kind === kind); return photos.length > 0 && <section key={kind}><h3 className="mb-2 font-semibold">{kind === "cleaning" ? "Cleaning Images" : "Drop off Images"}</h3><div className="grid grid-cols-2 gap-2 sm:grid-cols-3">{photos.map(photo => <PrivatePhoto key={photo.id} token={token} id={photo.id} alt={kind + " photo " + photo.position} />)}</div></section>; })}
      {booking.requests.map((item, index) => <p className="rounded-lg border border-edge p-3 text-sm" key={index}>{item.windowId ? "Rescheduling" : "Cancellation"} request · {status(item.status)}</p>)}
      {success && <p role="status" className="rounded-lg bg-cream p-3 text-sm">{success}</p>}
      {booking.canChange && !mode && <div className="flex flex-wrap gap-3">
        <Button type="button" disabled={!booking.alternatives.length || loading} onClick={() => setMode("reschedule")}>Reschedule booking</Button>
        <Button type="button" variant="outline" disabled={loading} onClick={() => setMode("cancel")}>Cancel booking</Button>
      </div>}
      {booking.canChange && !booking.alternatives.length && <p className="text-sm text-muted">No alternative times are available right now. Contact us for help.</p>}
      {booking.canChange && mode && <form onSubmit={submit} className="grid gap-4 border-t border-edge pt-4">
        <h3 className="font-semibold">{mode === "cancel" ? "Request cancellation" : "Request rescheduling"}</h3>
        <p className="text-sm text-muted">Your original appointment remains in place until your request is approved. Please give at least 24 hours’ notice; late changes may incur a fee.</p>
        {mode === "reschedule" && <label className="grid gap-1 text-sm font-medium">New appointment
          <select value={target} onChange={(event) => setTarget(event.target.value)} required className="rounded-lg border border-edge p-2">
            <option value="">Select an available time</option>
            {booking.alternatives.map((item) => <option key={item.id} value={item.id}>{format(item.startsAt)}</option>)}
          </select>
        </label>}
        <label className="grid gap-1 text-sm font-medium">Reason
          <textarea required maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} className="min-h-24 rounded-lg border border-edge p-3" />
        </label>
        <div className="flex flex-wrap gap-3"><Button type="submit" disabled={loading}>{loading ? "Sending…" : "Send request"}</Button><Button type="button" variant="outline" disabled={loading} onClick={() => setMode(null)}>Back</Button></div>
      </form>}
    </section>}
    <section className="grid gap-3 rounded-xl border border-edge bg-white p-5 sm:p-7">
      <h2 className="text-xl font-semibold">Need help?</h2>
      <p className="text-sm text-muted">Contact Tidy Rides for questions about your appointment, or sign in to view all your bookings.</p>
      <a className="font-medium underline" href={"mailto:tidyridesco@gmail.com?subject=" + encodeURIComponent("Tidy Rides booking support" + (booking ? " – " + booking.reference : ""))}>Email Tidy Rides</a>
      <a className="font-medium underline" href="/sign-in">Sign in to your customer account</a>
    </section>
  </>;
}

function PrivatePhoto({ token, id, alt }: { token: string; id: string; alt: string }) {
  const [src, setSrc] = useState("");
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let cancelled = false, url = "";
    fetch("/api/manage-booking", { method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store", body: JSON.stringify({ action: "photo", token, photoId: id }) })
      .then(response => { if (!response.ok) throw new Error(); return response.blob(); })
      .then(blob => { if (!cancelled) { url = URL.createObjectURL(blob); setSrc(url); } })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; if (url) URL.revokeObjectURL(url); };
  }, [token, id]);
  return src ? <a href={src} target="_blank" rel="noreferrer"><img src={src} alt={alt} className="aspect-square w-full rounded object-cover" /></a> : <p className="text-sm">{failed ? "Photo unavailable" : "Loading photo…"}</p>;
}
