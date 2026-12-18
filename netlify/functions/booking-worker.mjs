export default async function bookingWorker() {
  // Netlify supplies the current site's canonical URL at runtime. Never forward
  // the worker secret to a stale APP_ORIGIN from a previous hosting project.
  const origin = process.env.URL || process.env.APP_ORIGIN;
  const secret = process.env.NOTIFICATION_WORKER_SECRET;
  if (!secret || secret.length < 32) throw new Error("NOTIFICATION_WORKER_SECRET is missing or too short.");
  if (!origin) throw new Error("Booking worker site URL is missing.");

  const target = new URL(origin);
  if (target.protocol !== "https:" || target.origin !== origin) throw new Error("Booking worker requires a public HTTPS site origin.");
  if (process.env.URL && process.env.APP_ORIGIN !== process.env.URL) {
    console.warn("Booking worker: APP_ORIGIN differs from Netlify site URL; using the current site.");
  }

  const response = await fetch(new URL("/api/internal/notifications", target), {
    method: "POST",
    headers: { Authorization: "Bearer " + secret },
    redirect: "error",
    signal: AbortSignal.timeout(25_000),
  });
  if (!response.ok) throw new Error("Booking worker returned HTTP " + response.status);
  const result = await response.json();
  if (!Number.isInteger(result.processed) || !Number.isInteger(result.reconciled)) {
    throw new Error("Booking worker received an invalid response.");
  }
  console.info("Booking worker completed", { processed: result.processed, reconciled: result.reconciled });
  return new Response(null, { status: 204 });
}
