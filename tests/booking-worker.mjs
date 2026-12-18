import assert from "node:assert/strict";
import worker from "../netlify/functions/booking-worker.mjs";

const secret = "fixture-worker-secret-at-least-32-chars";
process.env.URL = "https://current.example.test";
process.env.APP_ORIGIN = "https://old.example.test";
process.env.NOTIFICATION_WORKER_SECRET = secret;
let calls = 0;
globalThis.fetch = async (url, options) => {
  calls++;
  assert.equal(url.href, "https://current.example.test/api/internal/notifications");
  assert.equal(options.method, "POST");
  assert.equal(options.headers.Authorization, "Bearer " + secret);
  assert.equal(options.redirect, "error");
  return Response.json({ processed: 5, reconciled: 1 });
};
assert.equal((await worker()).status, 204);
assert.equal(calls, 1);
delete process.env.NOTIFICATION_WORKER_SECRET;
await assert.rejects(worker(), /NOTIFICATION_WORKER_SECRET/);
assert.equal(calls, 1);
process.env.NOTIFICATION_WORKER_SECRET = secret;
globalThis.fetch = async () => new Response(null, { status: 401 });
await assert.rejects(worker(), /HTTP 401/);
globalThis.fetch = async () => Response.json({ error: "Unexpected" });
await assert.rejects(worker(), /invalid response/);
console.log("Passed scheduled worker current-site routing, missing-secret failure, and response validation.");
