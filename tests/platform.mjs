import assert from "node:assert/strict";
import { createHash, createHmac, createECDH, randomBytes, randomUUID } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createServer } from "node:http";
import { Temporal } from "@js-temporal/polyfill";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { chromium } from "playwright";
import pg from "pg";
import { generateVAPIDKeys } from "web-push";
import { contractorPayout, minorAmount, promoDiscount, tipForPercentage } from "../lib/booking/price.ts";

assert.equal(minorAmount("155.25", 100), 15525);
assert.equal(tipForPercentage(17500, 15), 2625);
assert.equal(tipForPercentage(17500, 20), 3500);
assert.equal(tipForPercentage(999, 15), 150);
assert.equal(tipForPercentage(0, 15), 0);
assert.equal(minorAmount("155.251", 100), undefined);
assert.equal(contractorPayout({ total: 22965, tax: 215, transportFee: 4000, tip: 1250 }, 5000), 14000);
assert.equal(contractorPayout({ total: 18180, tax: 180, transportFee: null, tip: 0 }, 5000), 9090);
assert.equal(promoDiscount(21500, { kind: "percentage", value: 2000 }), 4300);
assert.equal(promoDiscount(15000, { kind: "fixed", value: 50000 }), 15000);
assert.equal(promoDiscount(15000, null), 0);
assert.equal(contractorPayout({ total: 19997, tax: 172, discountAmount: 4300, transportFee: 4000, tip: 2625 }, 5000), 15375);
assert.equal(contractorPayout({ total: 0, tax: 0, discountAmount: 15000, transportFee: 4000, tip: 0 }, 5000), 9500);


import { dropoffAt } from "../lib/booking/appointment-times.ts";
import { calendarDateTime } from "../lib/booking/calendar-export.ts";

const allowedParent = "https://booking-parent.example.test";
const build = spawnSync(process.execPath, ["node_modules/next/dist/bin/next", "build"], {
  env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1", BOOKING_EMBED_ORIGINS: allowedParent },
  stdio: "inherit",
});
assert.equal(build.status, 0, "Production build failed");

const email = "customer@example.test";
const adminEmail = "admin@example.test";
const employeeEmail = "employee@example.test";
const unrelatedEmail = "other@example.test";
const secret = "whsec_local_fixture";
const workerSecret = "local-fixture-worker-key-not-used-in-production";
const messages = [];
const sessions = new Map();
const intents = new Map();
let smsAttempts = 0;
let failInvitationEmail = false;
const pushRequests = [];
const vapid = generateVAPIDKeys();

const providers = createServer(async (request, response) => {
  const buffers = [];
  for await (const chunk of request) buffers.push(chunk);
  const payload = Buffer.concat(buffers).toString();
  const form = new URLSearchParams(payload);
  let result;
  if (request.url === "/emails") {
    assert.equal(request.headers.authorization, "Bearer local_resend_key");
    const emailMessage = JSON.parse(payload);
    if (failInvitationEmail && emailMessage.subject === "Welcome to Tidy Rides — set your password") {
      response.statusCode = 503;
      result = { error: "Fixture email failure" };
    } else {
      messages.push(emailMessage);
      result = { id: randomUUID() };
    }
  } else if (request.url === "/messages") {
    assert.equal(request.method, "POST");
    assert.equal(request.headers.authorization, "quo_fixture_key");
    assert.equal(request.headers["quo-api-version"], "2026-03-30");
    assert.equal(request.headers["content-type"], "application/json");
    const { from, to, content } = JSON.parse(payload);
    assert.equal(from, "PNfixture");
    assert.equal(to.length, 1);
    assert.match(content, /Reply STOP to opt out\.$/);
    if (!["+15550000001", "+15550000002"].includes(to[0])) smsAttempts++;
    if (!["+15550000001", "+15550000002"].includes(to[0]) && smsAttempts === 1) response.statusCode = 429;
    else {
      response.statusCode = 202;
      messages.push({ smsTo: to[0], text: content });
    }
    result = { data: { id: randomUUID(), status: "queued" } };
  } else if (request.url === "/fcm/send/assignment-fixture") {
    assert.equal(request.method, "POST");
    assert.match(request.headers.authorization, /^vapid t=/i);
    assert.equal(request.headers["content-encoding"], "aes128gcm");
    assert.ok(Buffer.concat(buffers).length > 100);
    pushRequests.push(request.url);
    response.statusCode = 201;
    result = { ok: true };
  } else if (request.url?.endsWith("/Messages.json")) {
    assert.fail("Twilio must not be called when Quo is selected");
  } else if (request.url === "/v1/checkout/sessions" && request.method === "POST") {
    const bookingId = form.get("client_reference_id");
    const inline = form.get("ui_mode") === "elements";
    assert.equal(form.get("allowed_payment_method_types[0]"), "card");
    assert.equal(form.get(inline ? "return_url" : "success_url"), base + "/payment-return?result=complete");
    assert.equal(form.get(inline ? "success_url" : "return_url"), null);
    if (inline) {
      assert.equal(form.get("cancel_url"), null);
      assert.equal(form.get("adaptive_pricing[enabled]"), "false");
    }
    const existing = [...sessions.values()].find((item) => item.client_reference_id === bookingId);
    result = existing ?? {
      id: "cs_test_" + randomUUID().replaceAll("-", ""), object: "checkout.session", status: "open", payment_status: "unpaid",
      client_reference_id: bookingId, metadata: { bookingId: form.get("metadata[bookingId]") },
      amount_total: Number(form.get("line_items[0][price_data][unit_amount]")),
      currency: form.get("line_items[0][price_data][currency]"),
      ui_mode: inline ? "elements" : "hosted_page",
      url: inline ? null : "https://checkout.stripe.com/c/pay/test_fixture",
      client_secret: inline ? "cs_test_fixture_secret_" + randomUUID() : null,
    };
    sessions.set(result.id, result);
  } else if (request.url?.startsWith("/v1/checkout/sessions/")) {
    result = sessions.get(request.url.split("/").pop());
  } else if (request.url === "/v1/payment_intents" && request.method === "POST") {
    const bookingId = form.get("metadata[bookingId]");
    assert.equal(form.get("metadata[paymentFlow]"), "direct");
    assert.equal(form.get("allowed_payment_method_types[0]"), "card");
    result = [...intents.values()].find((intent) => intent.metadata.bookingId === bookingId) ?? {
      id: "pi_" + randomUUID().replaceAll("-", ""), object: "payment_intent", status: "requires_payment_method",
      amount: Number(form.get("amount")), amount_received: 0, currency: form.get("currency"),
      metadata: { bookingId, paymentFlow: "direct" }, client_secret: "pi_fixture_secret_" + randomUUID(),
    };
    intents.set(result.id, result);
  } else if (request.url?.startsWith("/v1/payment_intents?")) {
    result = { object: "list", data: [...intents.values()], has_more: false };
  } else if (request.url?.startsWith("/v1/payment_intents/")) {
    const [, , , id, action] = request.url.split("/");
    result = intents.get(id);
    if (result && action === "cancel") {
      result.status = "canceled";
    }
  } else if (request.url === "/v1/refunds") {
    result = { id: "re_fixture", object: "refund", status: "succeeded", amount: Number(form.get("amount")) };
  }
  response.setHeader("Content-Type", "application/json");
  if (!result) response.statusCode = 404;
  response.end(JSON.stringify(result ?? { error: { message: "Unknown fixture request" } }));
});

const listen = (server) => new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));
const fixturePort = await listen(providers);
const reservePort = createServer();
const appPort = await listen(reservePort);
await new Promise((resolve) => reservePort.close(resolve));
const base = "http://127.0.0.1:" + appPort;
const termsUrl = base + "/booking-terms/v3";
const database = new PGlite();
const socket = new PGLiteSocketServer({ db: database, host: "127.0.0.1", port: 0, maxConnections: 32 });
let app, browser, pool;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const settle = (session, status) => ({
  ...session, status, payment_status: status === "complete" ? "paid" : "unpaid",
  payment_intent: status === "complete" ? "pi_" + session.id : null,
});

async function webhook(type, object, valid = true) {
  const body = JSON.stringify({ id: "evt_" + randomUUID(), object: "event", type, data: { object } });
  const time = Math.floor(Date.now() / 1000);
  const signature = createHmac("sha256", valid ? secret : "wrong").update(time + "." + body).digest("hex");
  return fetch(base + "/api/stripe/webhook", { method: "POST", body, headers: { "stripe-signature": "t=" + time + ",v1=" + signature } });
}

async function signIn(address) {
  const context = await browser.newContext();
  context.setDefaultTimeout(8000);
  const page = await context.newPage();
  await page.goto(base + "/sign-in");
  await page.getByLabel("Email address").fill(address);
  await page.getByRole("button", { name: "Email me a sign-in link" }).click();
  await page.getByText("Check your email", { exact: false }).waitFor();
  const message = messages.find((entry) => entry.to?.includes(address) && entry.subject === "Sign in to Tidy Rides");
  assert.ok(message);
  const link = message.text.match(/http[^\s]+/)[0];
  await page.goto(link);
  await page.getByRole("button", { name: "Confirm sign-in" }).click();
  await page.waitForURL(/\/(admin|employee|customer)$/);
  return { context, page, link };
}

async function operate(context, data, expected = 200) {
  const response = await context.request.post(base + "/api/portal", { data, headers: { origin: base } });
  assert.equal(response.status(), expected, await response.text());
}

async function list(context) {
  return (await context.request.get(base + "/api/portal")).json();
}

const book = (data) => fetch(base + "/api/bookings", {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data),
});
const details = async (response, status) => {
  assert.equal(response.status, status, await response.clone().text());
  return response.json();
};

try {
  await socket.start();
  const connectionString = "postgres://postgres:postgres@" + socket.getServerConn();
  pool = new pg.Pool({ connectionString });
  await migrate(drizzle(pool), { migrationsFolder: "./drizzle" });

  // Validate the rollout catalog before isolating the earlier regression fixtures.
  const { rows: seeded } = await database.query("select * from catalog where active order by sort_order");
  const seedService = seeded.find((row) => row.kind === "service");
  const seedSeat = seeded.find((row) => row.name === "Car Seat");
  const seedExtra = seeded.find((row) => row.kind === "extra");
  assert.equal(seedService.price, 4000);
  assert.deepEqual(seedService.tip_presets, [1000, 1500, 2000]);
  assert.deepEqual(seeded.filter((row) => row.kind === "item").map((row) => [row.name, row.price]), [
    ["Doona", 10000], ["Car Seat", 9000], ["High Back Booster (does not have 5 point harness)", 6000],
    ["Single Stroller", 11000], ["Double Stroller", 14000], ["Stroller Bassinet", 5000],
  ]);
  assert.deepEqual(seedSeat.quantity_prices, [{ quantity: 2, total: 15500 }, { quantity: 3, total: 21000 }, { quantity: 4, total: 27000 }]);
  assert.ok(seeded.filter((row) => row.kind === "item").every((row) => row.requires_make_model));
  assert.equal(seedExtra.price, 2000);
  await database.query("update catalog set active=false");
  const [service, frequency, item, employee, admin, stain, odor] = Array.from({ length: 7 }, () => randomUUID());
  await database.query("insert into users (id,email,role) values ($1,$2,'employee'),($3,$4,'admin')", [employee, employeeEmail, admin, adminEmail]);
  await database.query("insert into catalog (id,kind,name,price,max_quantity,repeat_months) values ($1,'service','Pickup & Delivery',500,1,0),($2,'frequency','Every 3 months',0,1,3),($3,'item','Stroller',7000,2,0),($4,'extra','Stain Treatment',1000,1,0),($5,'extra','Odor Removal',1500,1,0)", [service, frequency, item, stain, odor]);
  await database.query("insert into catalog_item_extras (item_id,extra_id) values ($1,$2),($1,$3)", [item, stain, odor]);
  await database.query("insert into service_areas (zip) values ('92626')");
  const day = (days) => new Date(Date.now() + days * 86400000).toISOString();
  const windows = Array.from({ length: 4 }, () => randomUUID());
  for (const [index, id] of windows.entries()) {
    await database.query("insert into appointment_windows (id,zip,service_id,starts_at,ends_at,capacity) values ($1,'92626',$2,$3,$4,1)",
      [id, service, day(index + 2), new Date(Date.parse(day(index + 2)) + 3600000).toISOString()]);
  }
  const env = {
    ...process.env, NEXT_TELEMETRY_DISABLED: "1", APP_ORIGIN: base, DATABASE_URL: connectionString,
    ADMIN_PASSWORD_EMAIL: "", ADMIN_PASSWORD_HASH: "",
    BOOKING_CURRENCY: "USD", BOOKING_TIME_ZONE: "America/Los_Angeles", BOOKING_TERMS_URL: "", BOOKING_PRIVACY_URL: "", BOOKING_TAX_BASIS_POINTS: "100",
    BOOKING_STAFF_CAPACITY: "false", BOOKING_ALLOW_ALL_US_ZIPS: "true", BOOKING_ALLOW_CASH: "true", BOOKING_ALLOW_CARD: "true", STRIPE_SECRET_KEY: "sk_test_fixture",
    STRIPE_WEBHOOK_SECRET: secret, STRIPE_PUBLISHABLE_KEY: "pk_test_fixture", RESEND_API_KEY: "local_resend_key", EMAIL_FROM: "Tidy Rides <sender@example.test>",
    SMS_PROVIDER: "quo", QUO_API_KEY: "quo_fixture_key", QUO_PHONE_NUMBER_ID: "PNfixture",
    TWILIO_ACCOUNT_SID: "ACfixture", TWILIO_API_KEY: "SKfixture", TWILIO_API_SECRET: "fixture",
    TWILIO_MESSAGING_SERVICE_SID: "MGfixture", NOTIFICATION_WORKER_SECRET: workerSecret,
    CUSTOMER_NOTIFICATION_IMMEDIATE_DELIVERY: "false",
    VAPID_PUBLIC_KEY: vapid.publicKey, VAPID_PRIVATE_KEY: vapid.privateKey, VAPID_SUBJECT: "mailto:push@example.test",
    TIDY_TEST_PROVIDER_ORIGIN: "http://127.0.0.1:" + fixturePort,
  };
  app = spawn(process.execPath, ["--import", new URL("./fixtures/providers.mjs", import.meta.url).href,
    "node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", String(appPort)], {
    env, stdio: "inherit",
  });
  let ready;
  for (let i = 0; i < 60 && !ready; i++) {
    try { ready = (await fetch(base + "/book")).ok; } catch { await wait(200); }
  }
  assert.ok(ready, "Next.js did not start");
  assert.equal((await fetch(base + "/api/portal")).status, 401);
  assert.equal((await fetch(base + "/admin", { redirect: "manual" })).headers.get("location"), "/sign-in");
  assert.equal((await fetch(base + "/employee", { redirect: "manual" })).headers.get("location"), "/employee/login");
  const installHtml = await (await fetch(base + "/employee/install")).text();
  assert.match(installHtml, /Install Tidy Rides/);
  assert.match(installHtml, /rel="manifest" href="\/employee-app\/manifest.webmanifest"/);
  assert.match(installHtml, /apple-touch-icon\.png\?v=2/);
  assert.match(installHtml, /favicon\.ico\?v=2/);
  assert.match(installHtml, /name="theme-color" content="#4A6CF7"/i);
  const appleIcon = Buffer.from(await (await fetch(base + "/employee-app/apple-touch-icon.png?v=2")).arrayBuffer());
  assert.equal(appleIcon.readUInt32BE(16), 180);
  assert.equal(appleIcon.readUInt32BE(20), 180);
  assert.doesNotMatch(await (await fetch(base + "/book")).text(), /employee-app\/manifest.webmanifest/);
  const manifestResponse = await fetch(base + "/employee-app/manifest.webmanifest");
  assert.equal(manifestResponse.status, 200);
  const manifest = await manifestResponse.json();
  assert.equal(manifest.scope, "/employee");
  assert.equal(manifest.start_url, "/employee/login");
  assert.equal(manifest.display, "standalone");
  assert.equal(manifest.theme_color, "#4A6CF7");
  assert.equal(manifest.background_color, "#FFF6F0");
  assert.ok(manifest.icons.some((icon) => icon.purpose === "maskable" && icon.sizes === "512x512"));
  const faviconResponse = await fetch(base + "/favicon.ico?v=2");
  assert.equal(faviconResponse.status, 200);
  const favicon = Buffer.from(await faviconResponse.arrayBuffer());
  assert.equal(favicon.readUInt16LE(2), 1);
  const faviconSizes = Array.from({ length: favicon.readUInt16LE(4) }, (_, i) => [favicon[6 + i * 16], favicon[7 + i * 16]]);
  assert.deepEqual(faviconSizes, [[48, 48], [32, 32], [16, 16]]);
  for (const route of ["/book", "/embed/book", "/pay-booking"]) {
    assert.match(await (await fetch(base + route)).text(), /favicon\.ico\?v=2/, route);
  }
  for (const icon of manifest.icons) {
    const iconResponse = await fetch(base + icon.src);
    assert.equal(iconResponse.status, 200);
    assert.match(icon.src, /\?v=2$/);
    const image = Buffer.from(await iconResponse.arrayBuffer());
    const [width, height] = icon.sizes.split("x").map(Number);
    assert.equal(image.readUInt32BE(16), width);
    assert.equal(image.readUInt32BE(20), height);
  }
  const workerResponse = await fetch(base + "/employee-sw.js");
  assert.equal(workerResponse.status, 200);
  assert.match(workerResponse.headers.get("content-type"), /javascript/);
  assert.match(workerResponse.headers.get("cache-control"), /no-store|no-cache|max-age=0/);
  console.log("Passed employee-only PWA metadata, install route, icon sizes and service worker response.");
  const embed = await fetch(base + "/embed/book");
  assert.equal(embed.headers.get("content-security-policy"), "frame-ancestors " + allowedParent);
  assert.equal((await fetch(base + "/book")).headers.get("content-security-policy"), "frame-ancestors 'none'");
  const embedHtml = await embed.text();
  assert.match(embedHtml, /Select your items/);
  assert.match(embedHtml, /tidy-rides-logo\.webp/);
  assert.match(embedHtml, /Made for the Messy Years/);
  for (const asset of ["/brand/tidy-rides-logo.webp", "/fonts/bagel-fat-one-latin.woff2", "/fonts/dm-sans-latin.woff2", "/fonts/fraunces-italic-latin.woff2"]) {
    assert.equal((await fetch(base + asset)).status, 200, asset);
  }
  assert.doesNotMatch(embedHtml, /pk_test_fixture/);
  assert.match(await (await fetch(base + "/book")).text(), /pk_test_fixture/);

  // Exercise the new catalog against the real booking API and simulated Stripe.
  const seedIds = seeded.map((row) => row.id);
  await database.query("update catalog set active=true where id=any($1::uuid[])", [seedIds]);
  const newWindow = randomUUID();
  await database.query("insert into appointment_windows (id,zip,service_id,starts_at,ends_at,capacity) values ($1,'92626',$2,$3,$4,20)",
    [newWindow, seedService.id, day(15), new Date(Date.parse(day(15)) + 3600000).toISOString()]);
  const pricingBooking = (quantity, cleaning, tip = 0) => {
    const subtotal = cleaning + 4000 + 2000;
    return { requestId: randomUUID(), zip: "92626", serviceId: seedService.id, windowId: newWindow,
      items: [{ id: seedSeat.id, quantity, makeModels: Array.from({ length: quantity }, (_, i) => "Model " + (i + 1)),
        unitExtras: Array.from({ length: quantity }, (_, i) => i === 0 ? [seedExtra.id] : []) }],
      expectedTotal: subtotal + Math.round(subtotal / 100) + tip, tip, name: "Pricing Fixture",
      email: "pricing@example.test", phone: "+15550000000", address: "100 Fixture Street", notes: "", smsConsent: false,
      termsAccepted: true, termsUrl, termsVersion: "v3", paymentMethod: "card", checkoutMode: "intent" };
  };
  for (const [quantity, cleaning, tip] of [[1, 9000, 0], [2, 15500, 1000], [3, 21000, 1250], [4, 27000, 2000]]) {
    const data = pricingBooking(quantity, cleaning, tip);
    const result = await details(await book(data), 201);
    const { rows: [saved] } = await database.query("select total,transport_fee,tip,lines from bookings where id=$1", [result.id]);
    assert.equal(saved.total, data.expectedTotal);
    assert.equal(saved.transport_fee, 4000);
    assert.equal(saved.tip, tip);
    const line = saved.lines.find((line) => line.id === seedSeat.id);
    assert.equal(line.lineTotal, cleaning);
    assert.deepEqual(line.makeModels, data.items[0].makeModels);
    assert.equal([...intents.values()].find((intent) => intent.metadata.bookingId === result.id).amount, data.expectedTotal);
    assert.deepEqual(await details(await book(data), 201), result);
  }
  const bad = pricingBooking(2, 15500);
  await details(await book({ ...bad, items: [{ ...bad.items[0], makeModels: ["only one"] }] }), 422);
  await details(await book({ ...bad, items: [{ ...bad.items[0], makeModels: undefined }] }), 422);
  await details(await book({ ...bad, items: [{ ...bad.items[0], makeModels: ["   ", "Model B"] }] }), 400);
  await details(await book({ ...bad, expectedTotal: bad.expectedTotal - 1 }), 409);
  await details(await book({ ...bad, tip: -1 }), 400);
  await details(await book({ ...bad, termsUrl: base + "/booking-terms/v1" }), 409);
  await details(await book({ ...bad, termsVersion: "v1" }), 409);
  await details(await book({ ...bad, termsVersion: "v2", termsUrl: base + "/booking-terms/v2" }), 409);
  const currentTermsHtml = await (await fetch(termsUrl)).text();
  assert.match(currentTermsHtml, /Effective Date: November 23, 2026/);
  assert.match(currentTermsHtml, /22\. Contact Information/);
  const archivedTermsHtml = await (await fetch(base + "/booking-terms/v2")).text();
  assert.match(archivedTermsHtml, /10\/14\/2025/);
  // Real portal API and durable assignment outbox, with simulated email/SMS/push providers.
  const contractor = randomUUID();
  const contractorEmail = "assignment-contractor@example.test";
  await database.query("insert into users (id,email,role) values ($1,$2,'employee')", [contractor, contractorEmail]);
  const auth = async (userId) => {
    const token = randomBytes(32).toString("base64url");
    await database.query("insert into sessions (digest,user_id,expires_at) values ($1,$2,$3)",
      [createHash("sha256").update(token).digest("hex"), userId, day(1)]);
    return "tidy_session=" + token;
  };
  const adminCookie = await auth(admin), employeeCookie = await auth(contractor);
  const post = (path, data, cookie = "") => fetch(base + path, {
    method: "POST", headers: { origin: base, "content-type": "application/json", cookie }, body: JSON.stringify(data),
  });
  await details(await post("/api/portal", { action: "employee-contact", employeeId: contractor, displayName: "Alex", phone: "5550000001", smsConsent: true }, adminCookie), 200);
  const { rows: [contact] } = await database.query("select contractor_phone,contractor_sms_consent from users where id=$1", [contractor]);
  assert.equal(contact.contractor_phone, "+15550000001");
  assert.equal(contact.contractor_sms_consent, true);
  const key = createECDH("prime256v1");
  key.generateKeys();
  const subscription = { endpoint: "https://fcm.googleapis.com/fcm/send/assignment-fixture",
    keys: { p256dh: key.getPublicKey().toString("base64url"), auth: randomBytes(16).toString("base64url") } };
  const push = { action: "subscribe", subscription };
  await details(await post("/api/employee/push", push), 401);
  await details(await post("/api/employee/push", push, adminCookie), 403);
  await details(await post("/api/employee/push", { ...push, subscription: { ...subscription, endpoint: "https://example.test/push" } }, employeeCookie), 400);
  const registered = await post("/api/employee/push", push, employeeCookie);
  assert.equal((await details(registered, 200)).enabled, true);
  assert.match(registered.headers.get("set-cookie"), /tidy_employee_push_device=/);
  assert.equal((await details(await post("/api/employee/push", { action: "status", endpoint: subscription.endpoint }, employeeCookie), 200)).enabled, true);
  await database.query("insert into contractor_zips (employee_id,zip) values ($1,'92626')", [contractor]);
  await database.query("insert into shifts (employee_id,starts_at,ends_at) values ($1,$2,$3)", [contractor, day(14), day(16)]);
  const assigned = await details(await book({ ...pricingBooking(1, 9000), paymentMethod: "cash", checkoutMode: undefined, phone: "+15550000002", smsConsent: true }), 201);
  const assignment = { action: "assign", bookingId: assigned.id, employeeId: contractor };
  await details(await post("/api/portal", assignment, adminCookie), 200);
  await wait(1000);
  let contractorJobs = [];
  for (let i = 0; i < 100; i++) {
    ({ rows: contractorJobs } = await database.query("select channel,delivered_at,failed_at,attempts from notifications where contractor_id=$1 and booking_id=$2 order by channel", [contractor, assigned.id]));
    if (contractorJobs.length === 3 && contractorJobs.every((job) => job.delivered_at)) break;
    await wait(100);
  }
  assert.deepEqual(contractorJobs.map((job) => job.channel).sort(), ["email", "push", "sms"]);
  assert.ok(contractorJobs.every((job) => job.delivered_at), "All assignment channels should be delivered: " + JSON.stringify(contractorJobs));
  await details(await post("/api/portal", assignment, adminCookie), 200);
  assert.equal((await database.query("select count(*)::integer as count from notifications where contractor_id=$1 and booking_id=$2", [contractor, assigned.id])).rows[0].count, 3);
  assert.equal(pushRequests.length, 1);
  assert.ok(messages.some((message) => message.to?.includes(contractorEmail) && message.subject === "New Tidy Rides assignment"));
  assert.ok(messages.some((message) => message.smsTo === "+15550000001"));
  assert.equal((await details(await post("/api/employee/push", { action: "unsubscribe", endpoint: subscription.endpoint }, employeeCookie), 200)).enabled, false);
  // Verify the two customer channels, bearer-link scope and reminder rescheduling.
  const { rows: confirmations } = await database.query("select channel,body from notifications where booking_id=$1 and event='confirmed' order by channel", [assigned.id]);
  assert.equal(confirmations.length, 2);
  assert.equal(confirmations[0].body, confirmations[1].body);
  assert.match(confirmations[0].body, /Pick-up:.*\nDrop-off:/);
  const token = confirmations[0].body.match(/manage-booking#([A-Za-z0-9_-]{43})/)[1];
  const { rows: [digest] } = await database.query("select management_digest from bookings where id=$1", [assigned.id]);
  assert.equal(digest.management_digest, createHash("sha256").update(token).digest("hex"));
  const manage = (data) => post("/api/manage-booking", { token, ...data });
  const view = await details(await manage({ action: "view" }), 200);
  assert.equal(view.reference, assigned.id);
  assert.equal(view.canChange, true);
  assert.equal(view.dropoff, dropoffAt(new Date(view.pickup), env.BOOKING_TIME_ZONE).toISOString());
  assert.match(confirmations[0].body, /9:00 AM P[DS]T/);
  assert.equal(view.email, undefined);
  assert.equal(view.address, undefined);
  await details(await manage({ action: "view", token: randomBytes(32).toString("base64url") }), 404);
  await details(await fetch(base + "/api/manage-booking", { method: "POST", headers: { origin: "https://other.example.test", "content-type": "application/json" }, body: JSON.stringify({ action: "view", token }) }), 403);
  const managementPage = await fetch(base + "/manage-booking");
  assert.match(await managementPage.text(), /Manage your booking/);
  assert.match(managementPage.headers.get("x-robots-tag"), /noindex/);
  const targetWindow = randomUUID();
  await database.query("insert into appointment_windows (id,zip,service_id,starts_at,ends_at,capacity) values ($1,'92626',$2,$3,$4,2)", [targetWindow, seedService.id, day(18), day(19)]);
  await details(await manage({ action: "change", windowId: randomUUID(), reason: "Change" }), 409);
  const changed = await details(await manage({ action: "change", windowId: targetWindow, reason: "New time" }), 200);
  assert.equal(changed.canChange, false);
  await details(await manage({ action: "change", windowId: "", reason: "Duplicate" }), 409);
  const { rows: [request] } = await database.query("select id from booking_changes where booking_id=$1", [assigned.id]);
  await details(await post("/api/portal", { action: "decision", id: request.id, decision: "approved" }, adminCookie), 200);
  const rescheduledView = await details(await manage({ action: "view" }), 200);
  assert.ok(Math.abs(Date.parse(rescheduledView.pickup) - Date.parse(day(18))) < 30000);
  assert.equal(rescheduledView.dropoff, dropoffAt(new Date(rescheduledView.pickup), env.BOOKING_TIME_ZONE).toISOString());
  const { rows: versions } = await database.query("select distinct event from notifications where booking_id=$1 and event like 'reminder/hour/%' order by event", [assigned.id]);
  assert.deepEqual(versions.map((row) => row.event), ["reminder/hour/0", "reminder/hour/1"]);
  // Deliver old due reminders, which must be suppressed; deliver the rescheduled reminder with the latest name.
  await database.query("update notifications set available_at=now()-interval '1 minute' where booking_id=$1 and event like 'reminder/%/0'", [assigned.id]);
  await database.query("insert into shifts (employee_id,starts_at,ends_at) values ($1,$2,$3)", [contractor, day(17), day(20)]);
  await details(await post("/api/portal", assignment, adminCookie), 200);
  await wait(1000);
  await database.query("update notifications set available_at=now()-interval '1 minute' where booking_id=$1 and event='reminder/hour/1'", [assigned.id]);
  const runWorker = () => fetch(base + "/api/internal/notifications", { method: "POST", headers: { Authorization: "Bearer " + workerSecret } });
  for (let i = 0; i < 4; i++) assert.equal((await runWorker()).status, 200);
  const { rows: oldReminders } = await database.query("select delivered_at, failed_at from notifications where booking_id=$1 and event like 'reminder/%/0'", [assigned.id]);
  assert.ok(oldReminders.length >= 2 && oldReminders.every((row) => !row.delivered_at && row.failed_at));
  assert.ok(messages.some((entry) => entry.smsTo === "+15550000002" && /Alex.*approximately one hour/.test(entry.text)));
  assert.ok(messages.some((entry) => entry.smsTo === "+15550000002" && entry.text.includes("/manage-booking#" + token)));
  // Request cancellation, deny it, then complete the job. Review is only queued on completion.
  await details(await manage({ action: "change", windowId: "", reason: "Cancel" }), 200);
  const { rows: [cancelRequest] } = await database.query("select id from booking_changes where booking_id=$1 and status='pending'", [assigned.id]);
  await details(await post("/api/portal", { action: "decision", id: cancelRequest.id, decision: "declined" }, adminCookie), 200);
  for (const step of [1,2,3,4,5,6,7]) {
    await details(await post("/api/portal", { action: "progress", bookingId: assigned.id, step, ...([5, 7].includes(step) ? { photos: ["/9j/2Q=="] } : {}) }, employeeCookie), 200);
  }
  const gallery = await details(await manage({ action: "view" }), 200);
  assert.deepEqual(gallery.photos.map(photo => photo.kind).sort(), ["cleaning", "dropoff"]);
  assert.equal((await manage({ action: "photo", photoId: gallery.photos[0].id })).status, 200);
  assert.equal((await manage({ action: "photo", photoId: randomUUID() })).status, 404);
  await details(await post("/api/portal", { action: "reschedule", bookingId: assigned.id, windowId: targetWindow, reason: "Already completed" }, employeeCookie), 409);
  const { rows: progressRows } = await database.query("select event,channel,body from notifications where booking_id=$1 and event like 'job-step/%' order by event,channel", [assigned.id]);
  assert.deepEqual(progressRows.map(({ event, channel }) => ({ event, channel })), [1,3,6,7].flatMap(step => ["email","sms"].map(channel => ({ event: "job-step/" + step, channel }))));
  assert.ok(progressRows.some(row => row.body.includes("Alex")));
  const { rows: review } = await database.query("select channel, available_at, body from notifications where booking_id=$1 and event='review_request'", [assigned.id]);
  assert.equal(review.length, 2);
  assert.ok(review.every(row => new Date(row.available_at) > new Date() && row.body.includes("Tidy+Rides+LLC")));
  assert.equal((await details(await manage({ action: "view" }), 200)).canChange, false);
  await details(await manage({ action: "change", windowId: "", reason: "Too late" }), 409);
  await database.query("update appointment_windows set starts_at=now()-interval '33 days', ends_at=now()-interval '32 days' where id=$1", [targetWindow]);
  await details(await manage({ action: "view" }), 404);
  await database.query("delete from booking_changes where booking_id=$1", [assigned.id]);
  console.log("Passed branded confirmation, scoped management link, reschedule, cancellation request, reminder suppression, provider name and review scheduling.");
  await database.query("delete from notifications where booking_id=$1", [assigned.id]);
  await database.query("delete from shifts where employee_id=$1", [contractor]);
  await database.query("delete from bookings where id=$1", [assigned.id]);
  await database.query("delete from users where id=$1", [contractor]);
  await database.query("delete from appointment_windows where id=$1", [targetWindow]);
  console.log("Passed contractor contact, push access control, encrypted delivery, all assignment channels and duplicate prevention.");

  // Initial contractor invitations use a dedicated, hashed single-use token.
  const invitationEmail = "invited-contractor@example.test", invitePassword = "invitation-fixture-password";
  const welcome = (email) => messages.filter((message) => message.subject === "Welcome to Tidy Rides — set your password" && message.to?.includes(email));
  const inviteLink = (email) => welcome(email).at(-1).text.match(/https?:\/\/[^\s]+\/employee\/setup-password#token=[A-Za-z0-9_-]{43}/)[0];
  const inviteToken = (email) => inviteLink(email).split("#token=")[1];
  const addInvitation = { action: "employee", email: invitationEmail, displayName: "Jordan" };
  await details(await post("/api/portal", addInvitation, employeeCookie), 401); // former contractor was deleted
  failInvitationEmail = true;
  const failedDelivery = await details(await post("/api/portal", addInvitation, adminCookie), 200);
  assert.equal(failedDelivery.warning, true);
  const { rows: [invited] } = await database.query("select id,password_hash from users where email=$1", [invitationEmail]);
  assert.equal(invited.password_hash, null);
  assert.equal(welcome(invitationEmail).length, 0);
  failInvitationEmail = false;
  const inviteAgain = { action: "employee-invite", employeeId: invited.id };
  const fixtureEmployeeCookie = await auth(employee);
  await details(await post("/api/portal", inviteAgain, fixtureEmployeeCookie), 403);
  await details(await post("/api/portal", inviteAgain, adminCookie), 200);
  const token1 = inviteToken(invitationEmail);
  const { rows: [storedInvite] } = await database.query("select digest,created_at,expires_at from employee_invitations where employee_id=$1", [invited.id]);
  assert.equal(storedInvite.digest, createHash("sha256").update(token1).digest("hex"));
  assert.equal(new Date(storedInvite.expires_at).getTime() - new Date(storedInvite.created_at).getTime(), 48 * 60 * 60 * 1000);
  await details(await post("/api/portal", addInvitation, adminCookie), 200);
  assert.equal(welcome(invitationEmail).length, 1);
  await details(await post("/api/portal", inviteAgain, adminCookie), 429);
  const setup = (token, password = invitePassword, confirmPassword = password) =>
    post("/api/employee/setup-password", { token, password, confirmPassword });
  await database.query("update employee_invitations set expires_at=now()-interval '1 minute',created_at=now()-interval '2 minutes' where employee_id=$1", [invited.id]);
  await details(await setup(token1), 409);
  await details(await post("/api/portal", inviteAgain, adminCookie), 200);
  const token2 = inviteToken(invitationEmail);
  assert.notEqual(token2, token1);
  await details(await setup(token1), 409);
  await details(await setup(token2, invitePassword, "mismatch"), 422);
  await details(await setup(token2, "short"), 400);
  // A contractor email change invalidates an outstanding invite.
  const newInvitationEmail = "invited-updated@example.test";
  await details(await post("/api/portal", { action: "employee-contact", employeeId: invited.id, email: newInvitationEmail }, adminCookie), 200);
  await details(await setup(token2), 409);
  await details(await post("/api/portal", inviteAgain, adminCookie), 200);
  const token3 = inviteToken(newInvitationEmail);
  await details(await post("/api/portal", { action: "employee-state", employeeId: invited.id, active: false }, adminCookie), 200);
  await details(await setup(token3), 409);
  await details(await post("/api/portal", inviteAgain, adminCookie), 404);
  await details(await post("/api/portal", { action: "employee-state", employeeId: invited.id, active: true }, adminCookie), 200);
  await details(await post("/api/portal", inviteAgain, adminCookie), 200);
  const token4 = inviteToken(newInvitationEmail);
  const race = await Promise.all([setup(token4), setup(token4)]);
  assert.deepEqual(race.map((response) => response.status).sort(), [200, 409]);
  const { rows: [initialized] } = await database.query("select password_hash,email_verified_at from users where id=$1", [invited.id]);
  assert.match(initialized.password_hash, /^[a-f0-9]{32}:[a-f0-9]{128}$/);
  assert.ok(initialized.email_verified_at);
  await details(await post("/api/portal", inviteAgain, adminCookie), 409);
  await details(await setup(token4), 409);
  const { rows: [inviteCount] } = await database.query("select count(*)::integer as count from employee_invitations where employee_id=$1", [invited.id]);
  assert.equal(inviteCount.count, 0);
  // Existing invitation cannot overwrite a password assigned by the administrator.
  const manualEmail = "manual-password-invite@example.test";
  await details(await post("/api/portal", { action: "employee", email: manualEmail }, adminCookie), 200);
  const { rows: [manualEmployee] } = await database.query("select id from users where email=$1", [manualEmail]);
  const manualToken = inviteToken(manualEmail);
  await details(await post("/api/portal", { action: "employee-password", employeeId: manualEmployee.id, password: invitePassword }, adminCookie), 200);
  await details(await setup(manualToken), 409);
  await database.query("delete from users where id in ($1,$2)", [invited.id, manualEmployee.id]);
  console.log("Passed contractor invitation delivery failure, admin resend, token hash, expiry, email change, deactivation, single use and password reset protection.");

  // Recurring scheduling and date-specific exceptions use the real assignment and calendar queries.
  const recurringId = randomUUID(), recurringEmail = "recurring@example.test", recurringWindow = randomUUID();
  const zone = "America/Los_Angeles";
  const nowDate = Temporal.Now.plainDateISO(zone);
  // Saturday overnight crossing the next US spring daylight-saving transition.
  const springSaturday = (year) => {
    const march = Temporal.PlainDate.from({ year, month: 3, day: 1 });
    return march.add({ days: (7 - march.dayOfWeek) % 7 + 6 });
  };
  const currentSpring = springSaturday(nowDate.year);
  const scheduleDay = Temporal.PlainDate.compare(currentSpring, nowDate.add({ days: 7 })) > 0 ? currentSpring : springSaturday(nowDate.year + 1);
  const followingDay = scheduleDay.add({ days: 1 });
  const instant = (date, time) => date.toPlainDateTime(time).toZonedDateTime(zone).toInstant().toString();
  const pickup = instant(scheduleDay, "17:30"), dropoff = instant(followingDay, "09:30");
  await database.query("insert into users (id,email,role) values ($1,$2,'employee')", [recurringId, recurringEmail]);
  await database.query("insert into contractor_zips (employee_id,zip) values ($1,'92626')", [recurringId]);
  await database.query("insert into appointment_windows (id,zip,service_id,starts_at,ends_at,capacity) values ($1,'92626',$2,$3,$4,1)",
    [recurringWindow, seedService.id, pickup, dropoff]);
  const recurringCookie = await auth(recurringId), otherEmployeeCookie = await auth(employee);
  const schedule = { action: "weekly-availability", rules: [{ weekday: scheduleDay.dayOfWeek, startMinute: 1020, endMinute: 2040 }] };
  await details(await post("/api/portal", { ...schedule, employeeId: recurringId }, otherEmployeeCookie), 403);
  await details(await post("/api/portal", { ...schedule, rules: [{ weekday: 8, startMinute: 1020, endMinute: 2040 }] }, recurringCookie), 400);
  await details(await post("/api/portal", schedule, recurringCookie), 200);
  const recurringBooking = await details(await book({ ...pricingBooking(1, 9000), windowId: recurringWindow, paymentMethod: "cash", checkoutMode: undefined }), 201);
  const assignRecurring = { action: "assign", bookingId: recurringBooking.id, employeeId: recurringId };
  const vacation = { action: "availability-exception", kind: "unavailable", startsOn: followingDay.toString(), endsOn: followingDay.add({ days: 2 }).toString() };
  await details(await post("/api/portal", vacation, recurringCookie), 200);
  await details(await post("/api/portal", vacation, recurringCookie), 409);
  await details(await post("/api/portal", assignRecurring, adminCookie), 409);
  const { rows: [vacationRow] } = await database.query("select id from availability_exceptions where employee_id=$1", [recurringId]);
  const removeVacation = { action: "remove-availability-exception", id: vacationRow.id };
  await details(await post("/api/portal", removeVacation, otherEmployeeCookie), 404);
  await details(await post("/api/portal", { ...removeVacation, employeeId: recurringId }, adminCookie), 200);
  const modified = { action: "availability-exception", kind: "modified", startsOn: scheduleDay.toString(), endsOn: scheduleDay.toString(), startMinute: 1080, endMinute: 2040 };
  await details(await post("/api/portal", modified, recurringCookie), 200);
  await details(await post("/api/portal", assignRecurring, adminCookie), 409);
  const { rows: [modifiedRow] } = await database.query("select id from availability_exceptions where employee_id=$1", [recurringId]);
  await details(await post("/api/portal", { ...modified, id: modifiedRow.id, startMinute: 960, employeeId: recurringId }, adminCookie), 200);
  await details(await post("/api/portal", assignRecurring, adminCookie), 200);
  await details(await post("/api/portal", vacation, recurringCookie), 409);
  await details(await post("/api/portal", { ...modified, id: modifiedRow.id }, recurringCookie), 409);
  await details(await post("/api/portal", { action: "remove-availability-exception", id: modifiedRow.id }, recurringCookie), 200);
  await details(await post("/api/portal", { ...schedule, rules: [] }, recurringCookie), 409);
  // Protected pending reservations must retain coverage, too.
  await database.query("update bookings set status='awaiting_payment' where id=$1", [recurringBooking.id]);
  await details(await post("/api/portal", vacation, recurringCookie), 409);
  const calendarMonth = scheduleDay.toString().slice(0, 7);
  const recurringEmployeePage = await fetch(base + "/employee?month=" + calendarMonth, { headers: { cookie: recurringCookie } });
  assert.equal(recurringEmployeePage.status, 200);
  const recurringHtml = await recurringEmployeePage.text();
  assert.match(recurringHtml, /Availability for /);
  assert.match(recurringHtml, /Availability exceptions/);
  const recurringAdminPage = await fetch(base + "/admin?module=schedule&contractor=" + recurringId + "&month=" + calendarMonth, { headers: { cookie: adminCookie } });
  assert.equal(recurringAdminPage.status, 200);
  assert.match(await recurringAdminPage.text(), /Availability for /);
  const filteredWindows = await fetch(base + "/admin?module=windows&contractor=" + recurringId + "&month=" + calendarMonth, { headers: { cookie: adminCookie } });
  assert.equal(filteredWindows.status, 200);
  assert.match(await filteredWindows.text(), new RegExp(recurringWindow));
  const testDailyDate = scheduleDay.add({ days: 7 }).toString();
  const dailyChange = { action: "daily-availability", day: testDailyDate, hours: [7, 10, 20], maxBookings: 2 };
  await details(await post("/api/portal", { ...dailyChange, employeeId: recurringId }, otherEmployeeCookie), 403);
  await details(await post("/api/portal", { ...dailyChange, hours: [6] }, recurringCookie), 400);
  await details(await post("/api/portal", dailyChange, recurringCookie), 200);
  const { rows: [dailyRecord] } = await database.query("select hour_mask,max_bookings from daily_availability where employee_id=$1 and day=$2", [recurringId, testDailyDate]);
  assert.deepEqual(dailyRecord, { hour_mask: (1 | (1 << 3) | (1 << 13)), max_bookings: 2 });
  await details(await post("/api/portal", { action: "add-contractor-zips", employeeId: recurringId, zips: "00509" }, recurringCookie), 403);
  await details(await post("/api/portal", { action: "add-contractor-zips", employeeId: recurringId, zips: "00509" }, adminCookie), 200);
  await details(await post("/api/portal", { action: "remove-contractor-zip", employeeId: recurringId, zip: "00509" }, adminCookie), 200);
  await database.query("delete from notifications where booking_id=$1", [recurringBooking.id]);
  await database.query("delete from bookings where id=$1", [recurringBooking.id]);
  await database.query("delete from appointment_windows where id=$1", [recurringWindow]);
  await database.query("delete from users where id=$1", [recurringId]);
  console.log("Passed recurring overnight schedules, exceptions, full booking coverage, ownership, pending holds and calendar filtering.");

  // Admin-created drafts must reserve capacity without charging or notifying.
  const manualWindow = randomUUID();
  await database.query("insert into appointment_windows (id,zip,service_id,starts_at,ends_at,capacity) values ($1,'92626',$2,$3,$4,1)", [manualWindow, seedService.id, day(22), day(23)]);
  const adminCreatePage = await fetch(base + "/admin?module=create-booking", { headers: { cookie: adminCookie } });
  assert.equal(adminCreatePage.status, 200);
  assert.match(await adminCreatePage.text(), /Create card payment link/);
  const manualData = (method, offlinePaid = false) => ({ ...pricingBooking(1, 9000), windowId: manualWindow, paymentMethod: method, checkoutMode: undefined, offlinePaid, termsAccepted: method === "cash" });
  const manual = (data, cookie = adminCookie) => post("/api/admin/bookings", data, cookie);
  const regularEmployeeCookie = await auth(employee);
  const offlineData = manualData("cash");
  await details(await manual(offlineData, ""), 401);
  await details(await manual(offlineData, regularEmployeeCookie), 403);
  await details(await manual({ ...offlineData, termsAccepted: false }), 422);
  const draftOffline = await details(await manual(offlineData), 201);
  assert.equal(draftOffline.status, "awaiting_payment");
  assert.equal(draftOffline.paymentUrl, undefined);
  assert.deepEqual(await details(await manual(offlineData), 201), draftOffline);
  const { rows: [offlineStored] } = await database.query("select status,payment_status,checkout_expires_at,admin_created from bookings where id=$1", [draftOffline.id]);
  assert.equal(offlineStored.admin_created, true);
  assert.equal(offlineStored.payment_status, "due");
  assert.equal(offlineStored.checkout_expires_at, null);
  assert.equal((await database.query("select count(*)::integer as count from notifications where booking_id=$1", [draftOffline.id])).rows[0].count, 0);
  await details(await book({ ...manualData("cash"), termsAccepted: true }), 409);
  const offlineToken = draftOffline.managementUrl.split("#")[1];
  await details(await post("/api/portal", { action: "cash-received", bookingId: draftOffline.id }, regularEmployeeCookie), 403);
  await details(await post("/api/portal", { action: "cash-received", bookingId: draftOffline.id }, adminCookie), 200);
  const { rows: [offlinePaid] } = await database.query("select status,payment_status from bookings where id=$1", [draftOffline.id]);
  assert.deepEqual(offlinePaid, { status: "confirmed", payment_status: "paid" });
  const { rows: [offlineConfirmation] } = await database.query("select body from notifications where booking_id=$1 and event='confirmed' and channel='email'", [draftOffline.id]);
  assert.equal((await database.query("select count(*)::integer as count from notifications where booking_id=$1 and channel='sms'", [draftOffline.id])).rows[0].count, 0);
  assert.ok(offlineConfirmation.body.includes("#" + offlineToken));
  const adminBookingsPage = await fetch(base + "/admin?module=jobs&month=" + new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit" }).format(new Date(day(22))), { headers: { cookie: adminCookie } });
  assert.match(await adminBookingsPage.text(), new RegExp("manage-booking#" + offlineToken));
  // If older booking token storage is missing, recover the original from the outbox.
  await database.query("delete from booking_link_tokens where booking_id=$1", [draftOffline.id]);
  await details(await post("/api/portal", { action: "management-link", bookingId: draftOffline.id }, adminCookie), 200);
  assert.equal((await database.query("select token from booking_link_tokens where booking_id=$1", [draftOffline.id])).rows[0].token, offlineToken);
  await details(await post("/api/portal", { action: "cancel", bookingId: draftOffline.id, reason: "Fixture cleanup" }, adminCookie), 200);

  const cardData = manualData("card");
  const draftCard = await details(await manual(cardData), 201);
  assert.equal(draftCard.status, "awaiting_payment");
  assert.match(draftCard.paymentUrl, /\/pay-booking#[A-Za-z0-9_-]{43}$/);
  assert.ok(![...intents.values()].some(intent => intent.metadata.bookingId === draftCard.id));
  const cardToken = draftCard.paymentUrl.split("#")[1];
  const pay = (data) => post("/api/pay-booking", { token: cardToken, ...data });
  const quote = await details(await pay({ action: "view" }), 200);
  assert.equal(quote.canPay, true);
  assert.equal(quote.total, cardData.expectedTotal);
  assert.equal(quote.termsVersion, "v3");
  assert.equal(quote.privacyUrl, "https://tidy-rides-web.netlify.app/privacy/");
  assert.equal(quote.email, undefined);
  assert.equal(quote.address, undefined);
  assert.equal((await database.query("select terms_accepted_at from bookings where id=$1", [draftCard.id])).rows[0].terms_accepted_at, null);
  await details(await pay({ action: "start", termsAccepted: false }), 400);
  await details(await pay({ action: "start", termsAccepted: true, termsVersion: "v1", termsUrl }), 409);
  await details(await pay({ action: "start", termsAccepted: true, termsVersion: "v3", termsUrl: base + "/booking-terms/v1" }), 409);
  await details(await pay({ action: "view", token: randomBytes(32).toString("base64url") }), 404);
  assert.equal((await fetch(base + "/pay-booking")).status, 200);
  const started = await details(await pay({ action: "start", termsAccepted: true, termsVersion: "v3", termsUrl }), 200);
  assert.match(started.clientSecret, /^pi_fixture_secret_/);
  assert.deepEqual(await details(await pay({ action: "start", termsAccepted: true, termsVersion: "v3", termsUrl }), 200), started);
  const pendingIntent = [...intents.values()].find(intent => intent.metadata.bookingId === draftCard.id);
  assert.equal([...intents.values()].filter(intent => intent.metadata.bookingId === draftCard.id).length, 1);
  assert.equal(pendingIntent.amount, cardData.expectedTotal);
  const acceptedDraft = (await database.query("select terms_accepted_at, terms_version, terms_url from bookings where id=$1", [draftCard.id])).rows[0];
  assert.ok(acceptedDraft.terms_accepted_at);
  assert.equal(acceptedDraft.terms_version, "v3");
  assert.equal(acceptedDraft.terms_url, termsUrl);
  assert.equal((await runWorker()).status, 200);
  assert.equal((await details(await pay({ action: "view" }), 200)).canPay, true);
  await details(await manual(manualData("cash")), 409);
  await details(await post("/api/portal", { action: "cancel-draft", bookingId: draftCard.id }, adminCookie), 200);
  assert.equal(pendingIntent.status, "canceled");
  assert.equal((await details(await pay({ action: "view" }), 200)).canPay, false);
  await details(await pay({ action: "start", termsAccepted: true, termsVersion: "v3", termsUrl }), 409);

  // After releasing a cancelled draft, book the same slot and confirm via signed Stripe webhook.
  const paidDraft = await details(await manual(manualData("card")), 201);
  const paidToken = paidDraft.paymentUrl.split("#")[1];
  await details(await post("/api/pay-booking", { action: "start", token: paidToken, termsAccepted: true, termsVersion: "v3", termsUrl }), 200);
  const paidIntent = [...intents.values()].find(intent => intent.metadata.bookingId === paidDraft.id);
  paidIntent.status = "succeeded";
  paidIntent.amount_received = paidIntent.amount;
  assert.equal((await webhook("payment_intent.succeeded", paidIntent)).status, 200);
  assert.equal((await webhook("payment_intent.succeeded", paidIntent)).status, 200);
  assert.equal((await details(await post("/api/pay-booking", { action: "view", token: paidToken }), 200)).status, "confirmed");
  const { rows: paidMessages } = await database.query("select body from notifications where booking_id=$1 and event='confirmed'", [paidDraft.id]);
  assert.equal(paidMessages.length, 1);
  assert.ok(paidMessages[0].body.includes(paidDraft.managementUrl));
  await details(await post("/api/portal", { action: "cancel-draft", bookingId: paidDraft.id }, adminCookie), 409);
  await details(await post("/api/portal", { action: "cancel", bookingId: paidDraft.id, reason: "Fixture cleanup" }, adminCookie), 200);
  const paidOfflineImmediately = await details(await manual(manualData("cash", true)), 201);
  assert.equal(paidOfflineImmediately.status, "confirmed");
  await database.query("delete from notifications where booking_id in (select id from bookings where window_id=$1)", [manualWindow]);
  await database.query("delete from bookings where window_id=$1", [manualWindow]);
  await database.query("delete from appointment_windows where id=$1", [manualWindow]);
  console.log("Passed admin role isolation, draft capacity holds, offline confirmation, private link recovery, repeat payment, safe cancellation and Stripe confirmation.");

  // Promo codes use authoritative prices and reserve limited uses until unpaid cancellation.
  const promo = { action: "promo", code: "SAVE20", kind: "percentage", value: 2000, maxUses: 1, startsOn: null, endsOn: null, active: true };
  await details(await post("/api/portal", promo, regularEmployeeCookie), 403);
  await details(await post("/api/portal", { ...promo, value: 10001 }, adminCookie), 422);
  await details(await post("/api/portal", promo, adminCookie), 200);
  await details(await post("/api/portal", { ...promo, code: "save20" }, adminCookie), 409);
  const checkPromo = (code) => post("/api/promo", { code });
  assert.deepEqual(await details(await checkPromo(" save20 "), 200), { code: "SAVE20", kind: "percentage", value: 2000 });
  await details(await post("/api/portal", { ...promo, code: "DISABLED", active: false }, adminCookie), 200);
  await details(await checkPromo("DISABLED"), 422);
  await details(await post("/api/portal", { ...promo, code: "PAST", endsOn: "2000-01-01" }, adminCookie), 200);
  await details(await checkPromo("PAST"), 422);
  const promoWindows = [randomUUID(), randomUUID()];
  for (let i = 0; i < promoWindows.length; i++) {
    await database.query("insert into appointment_windows (id,zip,service_id,starts_at,ends_at,capacity) values ($1,'92626',$2,$3,$4,10)",
      [promoWindows[i], seedService.id, day(26 + i), new Date(Date.parse(day(26 + i)) + 3600000).toISOString()]);
  }
  const promoData = { ...pricingBooking(2, 15500, 2625), windowId: promoWindows[0], promoCode: "SAVE20", expectedTotal: 19997 };
  await details(await book({ ...promoData, expectedTotal: promoData.expectedTotal + 1 }), 409);
  const promoDraft = await details(await manual({ ...promoData, checkoutMode: undefined, termsAccepted: false }), 201);
  await details(await checkPromo("SAVE20"), 422);
  await details(await post("/api/portal", { action: "cancel-draft", bookingId: promoDraft.id }, adminCookie), 200);
  await details(await checkPromo("SAVE20"), 200);
  const promoInputs = promoWindows.map(windowId => ({ ...promoData, windowId, requestId: randomUUID() }));
  const promoResults = await Promise.all(promoInputs.map(book));
  assert.deepEqual(promoResults.map(response => response.status).sort(), [201, 409]);
  const winnerIndex = promoResults.findIndex(response => response.status === 201);
  const discounted = await details(promoResults[winnerIndex], 201);
  assert.deepEqual(await details(await book(promoInputs[winnerIndex]), 201), discounted);
  await details(await checkPromo("SAVE20"), 422);
  const { rows: [discountedRow] } = await database.query("select total, tax, tip, transport_fee, promo_code, promo_kind, promo_value, discount_amount from bookings where id=$1", [discounted.id]);
  assert.deepEqual(discountedRow, { total: 19997, tax: 172, tip: 2625, transport_fee: 4000, promo_code: "SAVE20", promo_kind: "percentage", promo_value: 2000, discount_amount: 4300 });
  assert.equal([...intents.values()].find(intent => intent.metadata.bookingId === discounted.id).amount, 19997);
  await details(await post("/api/portal", { ...promo, code: "FREE", kind: "fixed", value: 50000, maxUses: null }, adminCookie), 200);
  const fixed = await details(await book({ ...pricingBooking(1, 9000, 1000), windowId: promoWindows[0], promoCode: "FREE", expectedTotal: 1000 }), 201);
  assert.equal([...intents.values()].find(intent => intent.metadata.bookingId === fixed.id).amount, 1000);
  const free = await details(await book({ ...pricingBooking(1, 9000), windowId: promoWindows[0], promoCode: "FREE", expectedTotal: 0 }), 201);
  assert.equal(free.status, "confirmed");
  assert.ok(![...intents.values()].some(intent => intent.metadata.bookingId === free.id));
  const { rows: [freeStored] } = await database.query("select total, discount_amount, payment_status from bookings where id=$1", [free.id]);
  assert.deepEqual(freeStored, { total: 0, discount_amount: 15000, payment_status: "paid" });
  const promoPage = await fetch(base + "/admin?module=promo-codes", { headers: { cookie: adminCookie } });
  assert.equal(promoPage.status, 200);
  assert.match(await promoPage.text(), /SAVE20/);
  const promoReport = await fetch(base + "/admin?module=promo-report", { headers: { cookie: adminCookie } });
  assert.equal(promoReport.status, 200);
  const promoHtml = await promoReport.text();
  assert.match(promoHtml, /SAVE20/);
  assert.match(promoHtml, /43\.00/);
  await database.query("delete from notifications where booking_id in (select id from bookings where window_id=any($1::uuid[]))", [promoWindows]);
  await database.query("delete from bookings where window_id=any($1::uuid[])", [promoWindows]);
  await database.query("delete from appointment_windows where id=any($1::uuid[])", [promoWindows]);
  await database.query("delete from promo_codes where code in ('SAVE20','FREE','DISABLED','PAST')");
  console.log("Passed promo permissions, duplicate and date checks, concurrent use limits, draft release, historical snapshots, tip protection, Stripe totals, fully discounted booking and admin reports.");

  // Remove only isolated pricing test records so the original scenarios retain their assumptions.
  await database.query("delete from bookings where window_id=$1", [newWindow]);
  await database.query("delete from appointment_windows where id=$1", [newWindow]);
  await database.query("update catalog set active=false where id=any($1::uuid[])", [seedIds]);
  intents.clear();
  console.log("Passed catalog migration, all quantity tiers, per-item make/model, biohazard, transport, tips, Stripe amount and stale quote checks.");

  // Account operations use a separate fixture so they are testable without a browser.
  const profileId = randomUUID(), profileEmail = "profile-fixture@example.test", profileNewEmail = "profile-updated@example.test";
  await database.query("insert into users (id,email,role,email_verified_at) values ($1,$2,'employee',now())", [profileId, profileEmail]);
  let profileCookie = await auth(profileId);
  await details(await post("/api/portal", { action: "my-notifications", displayName: "Casey", phone: "5551234567", smsConsent: true }, profileCookie), 200);
  await details(await post("/api/portal", { action: "employee-contact", employeeId: employee, email: "blocked@example.test" }, profileCookie), 403);
  const firstPassword = "initial-profile-password", changedPassword = "changed-profile-password";
  await details(await post("/api/portal", { action: "my-password", password: firstPassword, confirmPassword: firstPassword }, profileCookie), 200);
  await details(await post("/api/portal", { action: "my-notifications", phone: "" }, profileCookie), 401);
  profileCookie = await auth(profileId);
  await details(await post("/api/portal", { action: "my-password", currentPassword: "wrong", password: changedPassword, confirmPassword: changedPassword }, profileCookie), 403);
  await details(await post("/api/portal", { action: "my-password", currentPassword: firstPassword, password: changedPassword, confirmPassword: firstPassword }, profileCookie), 422);
  await details(await post("/api/portal", { action: "my-password", currentPassword: firstPassword, password: changedPassword, confirmPassword: changedPassword }, profileCookie), 200);
  await details(await post("/api/portal", { action: "my-notifications", phone: "" }, profileCookie), 401);
  profileCookie = await auth(profileId);
  await details(await post("/api/portal", { action: "employee-contact", employeeId: profileId, email: adminEmail }, adminCookie), 409);
  await details(await post("/api/portal", { action: "employee-contact", employeeId: profileId, email: profileNewEmail, displayName: "Casey", phone: "5551234567", smsConsent: true }, adminCookie), 200);
  await details(await post("/api/portal", { action: "my-notifications", phone: "" }, profileCookie), 401);
  const { rows: [newProfile] } = await database.query("select email, email_verified_at, contractor_display_name, contractor_phone, contractor_sms_consent from users where id=$1", [profileId]);
  assert.deepEqual(newProfile, { email: profileNewEmail, email_verified_at: null, contractor_display_name: "Casey", contractor_phone: "+15551234567", contractor_sms_consent: true });
  await database.query("delete from users where id=$1", [profileId]);
  console.log("Passed profile setting, employee-only password changes, current-password validation, admin email edit, and revoked sessions.");

  if (process.env.TEST_PRICING_ONLY === "1") {
    const stopped = new Promise((resolve) => app.once("exit", resolve));
    app.kill();
    await stopped;
    app = spawn(process.execPath, ["--import", new URL("./fixtures/providers.mjs", import.meta.url).href,
      "node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", String(appPort)], {
      env: { ...env, BOOKING_STAFF_CAPACITY: "true" }, stdio: "inherit",
    });
    ready = false;
    for (let attempt = 0; attempt < 60 && !ready; attempt++) {
      try { ready = (await fetch(base + "/book")).ok; } catch { await wait(200); }
    }
    assert.ok(ready);
    const dailyCookie = await auth(employee);
    const targetDay = Temporal.Now.plainDateISO(zone).add({ days: 65 });
    const daily = { action: "daily-availability", day: targetDay.toString(), hours: [7, 9, 20], maxBookings: 1 };
    const edit = (data, cookie = dailyCookie) => post("/api/portal", data, cookie);
    const lookup = async () => (await (await fetch(base + "/api/availability?zip=00503&serviceId=" + service)).json()).windows;
    await details(await edit({ action: "add-contractor-zips", employeeId: employee, zips: "00503" }, adminCookie), 200);
    await details(await edit(daily), 200);
    const slots = await lookup();
    assert.equal(slots.length, 3);
    const reserveDaily = (windowId) => book({ requestId: randomUUID(), zip: "00503", serviceId: service, windowId,
      items: [{ id: item, quantity: 1 }], expectedTotal: 7575, name: "Daily Fixture", email,
      phone: "+15550000000", address: "100 Fixture Street", notes: "", smsConsent: false, termsAccepted: true, termsUrl, termsVersion: "v3", paymentMethod: "cash" });
    const first = await details(await reserveDaily(slots[0].id), 201);
    assert.equal((await lookup()).length, 0);
    await details(await reserveDaily(slots[1].id), 409);
    await details(await edit({ ...daily, maxBookings: 2 }), 200);
    assert.equal((await lookup()).length, 2);
    const second = await details(await reserveDaily(slots[1].id), 201);
    assert.equal((await lookup()).length, 0);
    await details(await edit(daily), 409);
    await details(await edit({ ...daily, maxBookings: 2, hours: [20] }), 409);
    await details(await edit({ action: "cancel", bookingId: second.id, reason: "Daily test" }, adminCookie), 200);
    assert.equal((await lookup()).length, 2);
    const calendarFile = await fetch(base + "/api/employee/calendar/" + first.id, { headers: { cookie: dailyCookie } });
    assert.equal(calendarFile.status, 200);
    const ics = await calendarFile.text();
    assert.match(ics, /BEGIN:VCALENDAR/);
    assert.match(ics, /SUMMARY:Tidy Rides drop-off/);
    assert.ok(ics.includes("DTSTART:" + calendarDateTime(dropoffAt(new Date(slots[0].startsAt), env.BOOKING_TIME_ZONE))));
    assert.equal((await fetch(base + "/api/employee/calendar/" + first.id, { headers: { cookie: adminCookie } })).status, 403);
    console.log("Passed staffed hourly publication, daily capacity, cancellation, schedule protection and calendar export.");
  }

  if (process.env.TEST_PRICING_ONLY !== "1") {
  const executablePath = process.env.BROWSER_EXECUTABLE ||
    ["C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"].find(existsSync);
  browser = await chromium.launch(executablePath ? { executablePath } : {});
  await database.query("update catalog set active=true where id in ($1,$2)", [seedSeat.id, seedExtra.id]);
  await database.query("update catalog set price=4000 where id=$1", [service]);
  const pricingPage = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true });
  await pricingPage.goto(base + "/embed/book");
  async function assertBookingBrand(page) {
    const logo = page.getByRole("img", { name: "Tidy Rides — For the Messy Years" });
    await logo.waitFor();
    await page.evaluate(async () => { await document.fonts.ready; });
    assert.ok(await logo.evaluate((img) => img.complete && img.naturalWidth > 0));
    const brand = await page.locator(".booking-branded").evaluate((element) => ({
      background: getComputedStyle(element).backgroundColor,
      bodyFont: getComputedStyle(element).fontFamily,
      titleFont: getComputedStyle(element.querySelector("h1")).fontFamily,
      headingLoaded: document.fonts.check('400 36px "Bagel Fat One"'),
      bodyLoaded: document.fonts.check('400 15px "DM Sans"'),
      accentLoaded: document.fonts.check('italic 500 22px "Fraunces Accent"'),
      overflow: document.documentElement.scrollWidth > window.innerWidth,
    }));
    assert.equal(brand.background, "rgb(255, 246, 240)");
    assert.match(brand.bodyFont, /DM Sans/);
    assert.match(brand.titleFont, /Bagel Fat One/);
    assert.ok(brand.headingLoaded && brand.bodyLoaded && brand.accentLoaded);
    assert.equal(brand.overflow, false);
  }
  await assertBookingBrand(pricingPage);
  assert.equal(await pricingPage.getByRole("link", { name: "949 209 0293" }).getAttribute("href"), "tel:+19492090293");
  assert.equal(await pricingPage.getByRole("link", { name: "text", exact: true }).getAttribute("href"), "sms:+19492090293");
  assert.equal(await pricingPage.getByRole("button", { name: "15%", exact: true }).getAttribute("aria-pressed"), "true");
  const addSeat = pricingPage.getByRole("button", { name: "Add one Car Seat", exact: true });
  await addSeat.click();
  await addSeat.click();
  const seat1 = pricingPage.getByRole("group", { name: "Car Seat 1", exact: true });
  const seat2 = pricingPage.getByRole("group", { name: "Car Seat 2", exact: true });
  await seat1.getByLabel("Make and model of car seat/stroller").fill("Model A");
  const model2 = seat2.getByLabel("Make and model of car seat/stroller");
  assert.equal(await model2.evaluate((input) => input.checkValidity()), false);
  await model2.fill("   ");
  assert.equal(await model2.evaluate((input) => input.checkValidity()), false);
  await model2.fill("Model B");
  assert.equal(await seat2.getByLabel("Make and model of car seat/stroller").getAttribute("required"), "");
  await seat1.getByRole("button", { name: "Why we ask for make and model" }).click();
  await seat1.getByRole("tooltip").waitFor();
  await seat1.getByLabel("Biohazard - urine, vomit, blowout").check();
  const summary = pricingPage.getByRole("region", { name: "Booking summary" });
  await summary.getByText("$243.40", { exact: true }).waitFor();
  await pricingPage.getByRole("button", { name: "20%", exact: true }).click();
  await summary.getByText("$252.15", { exact: true }).waitFor();
  await pricingPage.getByRole("button", { name: "Custom tip" }).click();
  await pricingPage.getByLabel("Custom tip (USD)").fill("12.50");
  await pricingPage.getByRole("region", { name: "Booking summary" }).getByText("$229.65", { exact: true }).waitFor();
  await pricingPage.getByRole("button", { name: "No tip", exact: true }).click();
  await pricingPage.getByRole("region", { name: "Booking summary" }).getByText("$217.15", { exact: true }).waitFor();
  await pricingPage.getByRole("button", { name: "Remove one Car Seat", exact: true }).click();
  assert.equal(await seat2.count(), 0);
  await pricingPage.close();
  await database.query("update catalog set active=false where id in ($1,$2)", [seedSeat.id, seedExtra.id]);
  await database.query("update catalog set price=500 where id=$1", [service]);
  console.log("Passed mobile per-unit make/model, tooltip, tier total, biohazard, custom and no-tip controls.");
  const stripeFixture = async (page) => page.route("https://js.stripe.com/**", (route) => route.fulfill({
    contentType: "application/javascript",
    body: `window.Stripe = function () {
      return {
        createToken() {}, createPaymentMethod() {}, confirmCardPayment() {},
        elements(options) {
          if (options.amount !== 7575) throw new Error("Invalid initial amount");
          return {
            amount: options.amount,
            update(next) { this.amount = next.amount; },
            submit: async () => ({}),
            create() {
              const callbacks = {};
              let field;
              return {
                on(name, fn) { callbacks[name] = fn; if (name === "ready") setTimeout(fn, 0); },
                off(name) { delete callbacks[name]; },
                mount(container) {
                  field = document.createElement("input");
                  field.setAttribute("aria-label", "Fixture card number");
                  field.addEventListener("input", () => callbacks.change?.({ complete: !!field.value }));
                  container.appendChild(field);
                },
                update() {}, destroy() { field?.remove(); }
              };
            }
          };
        },
        async confirmPayment(options) {
          if (options.elements.amount !== 8625 || !options.clientSecret.startsWith("pi_fixture_secret_")) {
            return { error: { message: "Wrong payment amount or intent" } };
          }
          return { paymentIntent: { status: "succeeded" } };
        }
      };
    };`,
  }));
  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true });
  await stripeFixture(mobile);
  await mobile.goto(base + "/book");
  assert.ok(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await mobile.getByLabel("New credit card").check();
  await mobile.getByLabel("Fixture card number").waitFor();
  await mobile.getByLabel("Cash on Pickup").check();
  await mobile.getByLabel("ZIP code").fill("92626");
  assert.equal(await mobile.getByText("Item details & extras").count(), 0);
  const addStroller = mobile.getByRole("button", { name: "Add one Stroller" });
  const removeStroller = mobile.getByRole("button", { name: "Remove one Stroller" });
  await addStroller.click();
  await addStroller.click();
  const firstStroller = mobile.getByRole("group", { name: "Stroller 1", exact: true });
  const secondStroller = mobile.getByRole("group", { name: "Stroller 2", exact: true });
  await firstStroller.getByLabel("Stain Treatment", { exact: false }).check();
  await firstStroller.getByLabel("Odor Removal", { exact: false }).check();
  await secondStroller.getByLabel("Stain Treatment", { exact: false }).check();
  await removeStroller.click();
  assert.equal(await secondStroller.count(), 0);
  await addStroller.click();
  assert.equal(await secondStroller.getByLabel("Stain Treatment", { exact: false }).isChecked(), false);
  await secondStroller.getByLabel("Stain Treatment", { exact: false }).check();
  await mobile.getByRole("button", { name: "Check availability" }).click();
  await mobile.getByText("Congrats! We are operating in your Area").waitFor();
  await mobile.getByText("Choose an available appointment below.").waitFor();
  await mobile.getByRole("button", { name: /Select date/ }).click();
  const nextCalendarMonth = mobile.getByRole("button", { name: "Next month", exact: true });
  if (await nextCalendarMonth.isEnabled()) {
    await nextCalendarMonth.click();
    await mobile.getByRole("button", { name: "Previous month", exact: true }).click();
  }
  await mobile.getByRole("group", { name: "Choose a date" }).locator("button[aria-pressed]:enabled").first().click();
  const pickupOption = mobile.getByRole("group", { name: "Appointment window" }).getByRole("button").first();
  assert.match(await pickupOption.innerText(), /^\d{1,2}:\d{2} [AP]M P[SD]T$/);
  await pickupOption.click();
  await mobile.getByText(/Your cleaned items will be dropped off by 9:00 AM the next day/).waitFor();
  await mobile.getByLabel("First name").fill("Fixture");
  await mobile.getByLabel("Last name").fill("Customer");
  await mobile.getByLabel("Email address", { exact: true }).fill(email);
  const phoneField = mobile.getByLabel("Phone no", { exact: true });
  await phoneField.fill("(555) 000-0000");
  await phoneField.blur();
  assert.equal(await phoneField.inputValue(), "(555) 000-0000");
  assert.equal(await mobile.getByLabel("Secondary phone no").count(), 0);
  assert.equal(await mobile.getByLabel("Secondary email address").count(), 0);
  await mobile.getByLabel("Pickup and delivery address").fill("100 Fixture Street");
  await mobile.getByLabel("Apt / Suite").fill("4B");
  await mobile.getByRole("button", { name: "No tip", exact: true }).click();
  assert.equal(await mobile.getByLabel("Send booking updates by SMS.", { exact: false }).isChecked(), true);
  await mobile.getByLabel("Send booking updates by SMS.", { exact: false }).check();
  const termsLink = mobile.getByRole("link", { name: "Booking terms" });
  await termsLink.click();
  await mobile.getByRole("dialog", { name: "Booking terms" }).waitFor();
  await mobile.getByRole("button", { name: "Close", exact: true }).click();
  assert.equal(await mobile.getByRole("button", { name: "Save Booking" }).isEnabled(), false);
  assert.equal(await mobile.getByRole("checkbox", { name: /I accept the booking terms/ }).isChecked(), false);
  await mobile.getByRole("checkbox", { name: /I accept the booking terms/ }).check();
  assert.equal(mobile.url(), base + "/book");
  await mobile.getByRole("button", { name: "Save Booking" }).click();
  await mobile.getByRole("heading", { name: "Your booking is confirmed" }).waitFor();
  const { rows: [cash] } = await database.query("select id, total, tax, terms_url, terms_version, terms_accepted_at, additional_contact, lines, phone from bookings where email = $1", [email]);
  assert.equal(cash.total, 18180);
  assert.equal(cash.tax, 180);
  const extrasByUnit = cash.lines.filter((line) => line.attachedTo).map((line) => [line.id, line.attachedTo.unit]);
  assert.deepEqual(extrasByUnit, [[stain, 1], [odor, 1], [stain, 2]]);
  assert.equal(cash.terms_url, termsUrl);
  assert.equal(cash.terms_version, "v3");
  assert.ok(cash.terms_accepted_at);
  assert.equal(cash.phone, "+15550000000");
  assert.deepEqual(cash.additional_contact, { apartment: "4B" });
  const { rows: [customerConfirmation] } = await database.query("select body from notifications where booking_id=$1 and event='confirmed' and channel='email'", [cash.id]);
  const customerLink = customerConfirmation.body.match(/https?:\/\/[^\s]+\/manage-booking#[A-Za-z0-9_-]{43}/)[0];
  const guest = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await guest.goto(customerLink);
  await guest.getByRole("heading", { name: "Appointment details" }).waitFor();
  await guest.getByRole("button", { name: "Reschedule booking" }).click();
  await guest.getByLabel("New appointment").waitFor();
  await guest.getByRole("button", { name: "Back", exact: true }).click();
  await guest.getByRole("button", { name: "Cancel booking" }).click();
  await guest.getByRole("heading", { name: "Request cancellation" }).waitFor();
  await guest.getByRole("button", { name: "Back", exact: true }).click();
  assert.equal(await guest.getByText(email, { exact: true }).count(), 0);
  await guest.close();
  await mobile.close();
  const embeddedPage = await browser.newPage();
  await embeddedPage.goto(base + "/embed/book");
  const embedPhone = embeddedPage.getByLabel("Phone no", { exact: true });
  await embedPhone.fill("5550000000");
  await embedPhone.blur();
  assert.equal(await embedPhone.inputValue(), "(555) 000-0000");
  await embedPhone.fill("+44 7700 900123");
  await embedPhone.blur();
  assert.equal(await embedPhone.evaluate(input => input.checkValidity()), false);
  await embedPhone.fill("+15550000000");
  await embedPhone.blur();
  assert.equal(await embedPhone.inputValue(), "(555) 000-0000");
  await embeddedPage.getByLabel("New credit card").check();
  await embeddedPage.getByRole("button", { name: "Save Booking" }).waitFor();
  await embeddedPage.getByText("Complete payment securely through Stripe Checkout in a new tab.").waitFor();
  await embeddedPage.close();
  const inlinePage = await browser.newPage();
  await stripeFixture(inlinePage);
  await inlinePage.goto(base + "/book");
  await assertBookingBrand(inlinePage);
  // The card field is mounted before any booking details are entered or saved.
  await inlinePage.getByLabel("Fixture card number").waitFor();
  await inlinePage.getByLabel("Fixture card number").fill("fixture");
  await inlinePage.getByLabel("ZIP code").fill("92626");
  await inlinePage.getByRole("button", { name: "Add one Stroller" }).click();
  await inlinePage.getByRole("button", { name: "Check availability" }).click();
  await inlinePage.getByText("Choose an available appointment below.").waitFor();
  await inlinePage.getByRole("button", { name: /Select date/ }).click();
  await inlinePage.getByRole("group", { name: "Choose a date" }).locator("button[aria-pressed]:enabled").first().click();
  await inlinePage.getByRole("group", { name: "Appointment window" }).getByRole("button").first().click();
  await inlinePage.getByLabel("First name").fill("Fixture");
  await inlinePage.getByLabel("Last name").fill("Customer");
  await inlinePage.getByLabel("Email address", { exact: true }).fill(email);
  await inlinePage.getByLabel("Phone no", { exact: true }).fill("+15550000000");
  await inlinePage.getByLabel("Pickup and delivery address").fill("100 Fixture Street");
  await inlinePage.getByLabel("New credit card").check();
  assert.equal(await inlinePage.getByLabel("Send booking updates by SMS.", { exact: false }).isChecked(), true);
  await inlinePage.getByLabel("Send booking updates by SMS.", { exact: false }).uncheck();
  await inlinePage.getByRole("link", { name: "Booking terms" }).click();
  await inlinePage.getByRole("button", { name: "Accept booking terms" }).click();
  let inlineRequests = 0;
  await inlinePage.route("**/api/bookings", async (route) => {
    const data = route.request().postDataJSON();
    assert.equal(data.checkoutMode, "intent");
    assert.equal(data.termsAccepted, true);
    assert.equal(data.termsVersion, "v3");
    assert.equal(data.expectedTotal, 8625);
    assert.equal(data.tip, 1050);
    assert.equal(data.smsConsent, false);
    inlineRequests++;
    await route.fulfill({ status: 201, json: {
      id: randomUUID(), status: "awaiting_payment", paymentIntentClientSecret: "pi_fixture_secret_browser",
    } });
  });
  await inlinePage.getByRole("button", { name: "Book and pay $86.25" }).click();
  await inlinePage.getByText("Payment submitted", { exact: true }).waitFor();
  assert.equal(await inlinePage.getByLabel("First name").isDisabled(), true);
  assert.equal(inlinePage.url(), base + "/book");
  assert.ok(inlineRequests >= 1);
  await inlinePage.close();
  console.log("Passed mobile booking, terms checkbox/modal, iframe fallback, and pre-opened inline payment checks");

  const customer = await signIn(email);
  const operator = await signIn(adminEmail);
  const createPage = await operator.context.newPage();
  await createPage.goto(base + "/admin?module=create-booking");
  await createPage.getByRole("radio", { name: "Create card payment link" }).waitFor();
  await createPage.getByRole("radio", { name: "Offline payment" }).check();
  await createPage.getByText("Payment already received (confirm booking now)", { exact: false }).waitFor();
  await createPage.getByRole("checkbox", { name: /I accept the booking terms/ }).waitFor();
  await createPage.getByRole("radio", { name: "Create card payment link" }).check();
  assert.equal(await createPage.getByRole("checkbox", { name: /I accept the booking terms/ }).count(), 0);
  await createPage.close();

  const staff = await signIn(employeeEmail);
  const pwaPage = await staff.context.newPage();
  await pwaPage.setViewportSize({ width: 390, height: 844 });
  await pwaPage.goto(base + "/employee");
  await pwaPage.getByText("Edit weekly schedule · 0 days", { exact: true }).click();
  await pwaPage.getByRole("checkbox", { name: "Monday available" }).check();
  await pwaPage.getByRole("checkbox", { name: "Tuesday available" }).check();
  await pwaPage.getByLabel("Monday start time").fill("18:00");
  await pwaPage.getByRole("button", { name: "Copy first available day’s hours to enabled days" }).click();
  assert.equal(await pwaPage.getByLabel("Tuesday start time").inputValue(), "18:00");
  await pwaPage.getByRole("button", { name: "Save weekly schedule" }).click();
  await pwaPage.getByText("Edit weekly schedule · 2 days", { exact: true }).waitFor();
  await pwaPage.getByRole("checkbox", { name: "Monday available" }).uncheck();
  await pwaPage.getByRole("checkbox", { name: "Tuesday available" }).uncheck();
  await pwaPage.getByRole("button", { name: "Save weekly schedule" }).click();
  await pwaPage.getByText("Edit weekly schedule · 0 days", { exact: true }).waitFor();
  await pwaPage.getByText("Add an exception", { exact: true }).click();
  await pwaPage.getByLabel("First day off").fill(scheduleDay.toString());
  await pwaPage.getByLabel("Last day off (inclusive)").fill(followingDay.toString());
  await pwaPage.getByRole("button", { name: "Add exception", exact: true }).click();
  const vacationSummary = pwaPage.getByText("Day off / vacation · " + scheduleDay.toString() + " – " + followingDay.toString(), { exact: true });
  await vacationSummary.click();
  await pwaPage.getByRole("button", { name: "Remove exception", exact: true }).click();
  await vacationSummary.waitFor({ state: "hidden" });
  const menuButton = pwaPage.getByRole("button", { name: "Open employee menu" });
  await menuButton.click();
  const drawer = pwaPage.getByRole("dialog");
  const navigation = drawer.getByRole("navigation", { name: "Employee modules" });
  for (const name of ["Availability", "Jobs", "Notifications", "Profile Settings"]) {
    await navigation.getByRole("link", { name, exact: true }).waitFor();
  }
  assert.equal(await navigation.getByRole("link", { name: "Service ZIP Codes" }).count(), 0);
  await pwaPage.keyboard.press("Escape");
  await drawer.waitFor({ state: "hidden" });
  await menuButton.click();
  await navigation.getByRole("link", { name: "Notifications", exact: true }).click();
  await pwaPage.getByRole("heading", { name: "Notifications", exact: true }).waitFor();
  await drawer.waitFor({ state: "hidden" });
  assert.equal(await pwaPage.getByRole("banner").getByRole("link", { name: "My profile", exact: true }).count(), 0);
  assert.equal(await pwaPage.getByRole("banner").getByRole("link", { name: "Profile Settings", exact: true }).count(), 0);
  await menuButton.click();
  await navigation.getByRole("link", { name: "Profile Settings", exact: true }).click();
  await pwaPage.getByRole("heading", { name: "Profile Settings", exact: true }).waitFor();
  await drawer.waitFor({ state: "hidden" });
  assert.equal(await pwaPage.getByLabel("Account email").getAttribute("readonly"), "");
  await pwaPage.getByLabel("Customer-facing name").fill("Taylor");
  await pwaPage.getByLabel("Phone number (optional)").fill("(555) 123-4567");
  await pwaPage.getByRole("button", { name: "Save profile" }).click();
  await pwaPage.getByText("Saved.", { exact: true }).waitFor();
  const { rows: [savedProfile] } = await database.query("select contractor_display_name, contractor_phone from users where id=$1", [employee]);
  assert.equal(savedProfile.contractor_display_name, "Taylor");
  assert.equal(savedProfile.contractor_phone, "+15551234567");
  await pwaPage.goto(base + "/employee/install");
  await pwaPage.getByRole("heading", { name: "Install Tidy Rides" }).waitFor();
  await pwaPage.getByRole("button", { name: "Copy Android install link" }).waitFor();
  await pwaPage.getByRole("button", { name: "Copy iOS install link" }).waitFor();
  await pwaPage.waitForFunction(() => navigator.serviceWorker.controller !== null, undefined, { timeout: 20000 });
  assert.equal(await pwaPage.evaluate(async () => (await navigator.serviceWorker.ready).scope), base + "/employee");
  await pwaPage.goto(base + "/employee?module=jobs");
  await pwaPage.getByRole("heading", { name: "Jobs", exact: true }).waitFor();
  await staff.context.setOffline(true);
  await pwaPage.reload();
  await pwaPage.getByRole("heading", { name: "You’re offline" }).waitFor();
  assert.deepEqual(await pwaPage.evaluate(() => caches.keys()), []);
  await staff.context.setOffline(false);
  await pwaPage.getByRole("link", { name: "Try again" }).click();
  await pwaPage.getByRole("heading", { name: "Availability", exact: true }).waitFor();
  await pwaPage.close();
  console.log("Passed employee PWA service worker, offline fallback, and absence of caches.");
  const outsider = await signIn(unrelatedEmail);
  assert.match(await customer.page.title(), /Tidy Rides/);
  assert.ok((await list(customer.context)).some((entry) => entry.id === cash.id));
  assert.equal((await list(outsider.context)).length, 0);
  assert.equal((await list(staff.context)).length, 0);
  await customer.page.goto(base + "/admin");
  await customer.page.waitForURL(base + "/customer");
  await customer.page.goto(customer.link);
  await customer.page.getByRole("button", { name: "Confirm sign-in" }).click();
  await customer.page.getByText("This link is expired or already used.", { exact: false }).waitFor();
  await operate(staff.context, { action: "progress", bookingId: cash.id, step: 1 }, 409);
  await operate(customer.context, { action: "employee", email: "blocked@example.test" }, 403);
  await operate(outsider.context, { action: "change", bookingId: cash.id, windowId: "", reason: "Not mine" }, 409);
  await operate(operator.context, { action: "assign", bookingId: cash.id, employeeId: employee }, 409);
  await operate(operator.context, { action: "shift", employeeId: employee, startsAt: day(1), endsAt: day(7) });
  await operate(operator.context, { action: "shift", employeeId: employee, startsAt: day(2), endsAt: day(8) }, 409);
  await operate(operator.context, { action: "assign", bookingId: cash.id, employeeId: employee }, 409);
  await operate(customer.context, { action: "add-contractor-zips", employeeId: employee, zips: "92626" }, 403);
  await operate(staff.context, { action: "add-contractor-zips", employeeId: employee, zips: "92626" }, 403);
  await operate(operator.context, { action: "add-contractor-zips", employeeId: employee, zips: "00000" }, 400);
  await operator.page.goto(base + "/admin?module=contractors");
  const contractorDetails = operator.page.locator("details").filter({ has: operator.page.locator("summary").filter({ hasText: employeeEmail }) });
  await contractorDetails.locator("summary").first().click();
  await contractorDetails.getByLabel("ZIP codes to add").fill("92626, 10001\n00501");
  await contractorDetails.getByRole("button", { name: "Add ZIP codes" }).click();
  await contractorDetails.getByRole("button", { name: "Remove 00501" }).waitFor();
  await contractorDetails.getByRole("button", { name: "Remove 00501" }).click();
  await contractorDetails.getByRole("button", { name: "Remove 00501" }).waitFor({ state: "hidden" });
  await operator.page.goto(base + "/admin?module=coverage");
  assert.equal(await operator.page.getByRole("heading", { name: "Service area settings" }).count(), 0);
  await operate(operator.context, { action: "area", zip: "46201", active: true }, 400);
  const contractorZips = operator.page.getByRole("list", { name: "ZIP codes for " + employeeEmail });
  await contractorZips.getByText("92626", { exact: true }).waitFor();
  const zipSearch = operator.page.getByLabel("Search ZIP code");
  await zipSearch.fill("92626");
  await operator.page.getByText("92626 is covered.", { exact: true }).waitFor();
  await operator.page.getByRole("list", { name: "Active contractors covering this ZIP code" }).getByText(employeeEmail).waitFor();
  await zipSearch.fill("96813");
  await operator.page.getByText("96813 is not covered.", { exact: true }).waitFor();
  assert.equal((await staff.context.request.get(base + "/api/admin/zip-coverage?zip=92626")).status(), 403);
  await operate(operator.context, { action: "assign", bookingId: cash.id, employeeId: employee });
  await operate(staff.context, { action: "remove-contractor-zip", employeeId: employee, zip: "92626" }, 403);
  await operate(operator.context, { action: "remove-contractor-zip", employeeId: employee, zip: "92626" }, 409);
  assert.equal((await list(staff.context))[0].id, cash.id);
  await operate(operator.context, { action: "employee-state", employeeId: employee, active: false }, 409);
  await operate(customer.context, { action: "change", bookingId: cash.id, windowId: windows[1], reason: "New time" });
  const { rows: [change] } = await database.query("select id from booking_changes where booking_id = $1", [cash.id]);
  await operate(operator.context, { action: "decision", id: change.id, decision: "approved" });
  assert.equal((await list(staff.context)).length, 0);
  await operate(operator.context, { action: "assign", bookingId: cash.id, employeeId: employee });
  const settings = { action: "employee-settings", employeeId: employee, priority: 2, share: "50" };
  await operate(staff.context, settings, 403);
  await operate(operator.context, { ...settings, share: "100.01" }, 400);
  await operate(operator.context, settings);
  const { rows: [ownedShift] } = await database.query("select id from shifts where employee_id=$1", [employee]);
  await operate(customer.context, { action: "withdraw-shift", id: ownedShift.id }, 403);
  await operate(staff.context, { action: "update-shift", id: ownedShift.id, startsAt: day(4), endsAt: day(7) }, 409);
  await operate(staff.context, { action: "withdraw-shift", id: ownedShift.id }, 409);
  await operate(staff.context, { action: "update-shift", id: ownedShift.id, startsAt: day(2), endsAt: day(7) });
  const employeeMonth = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit",
  }).format(new Date(day(2)));
  await staff.page.goto(base + "/employee?month=" + employeeMonth);
  await staff.page.getByRole("heading", { name: "Availability", exact: true }).waitFor();
  assert.equal(await staff.page.getByRole("region", { name: "Assigned jobs list" }).count(), 0);
  await staff.page.getByRole("link", { name: "Jobs", exact: true }).click();
  await staff.page.getByRole("heading", { name: "Jobs", exact: true }).waitFor();
  assert.equal(await staff.page.getByRole("region", { name: "Upcoming shifts" }).count(), 0);
  await staff.page.goto(base + "/employee?month=" + employeeMonth);
  await staff.page.setViewportSize({ width: 375, height: 700 });
  const dailyDate = Temporal.Now.plainDateISO(zone).add({ days: 9 }).toString();
  await staff.page.goto(base + "/employee?month=" + dailyDate.slice(0, 7));
  const dateButton = staff.page.getByRole("button", { name: "Availability for " + dailyDate, exact: true });
  await dateButton.click();
  const addDialog = staff.page.getByRole("dialog", { name: "Availability for " + dailyDate });
  await addDialog.getByLabel("9 AM – 10 AM").check();
  await addDialog.getByLabel("11 AM – 12 PM").check();
  await addDialog.getByRole("radio", { name: "2 bookings" }).check();
  assert.equal(await addDialog.evaluate((dialog) => dialog.scrollWidth > dialog.clientWidth), false);
  await addDialog.getByRole("button", { name: "Save availability" }).click();
  await addDialog.waitFor({ state: "hidden" });
  await dateButton.click();
  assert.equal(await addDialog.getByLabel("9 AM – 10 AM").isChecked(), true);
  assert.equal(await addDialog.getByRole("radio", { name: "2 bookings" }).isChecked(), true);
  await addDialog.getByRole("button", { name: "Cancel" }).click();
  const calendarFile = await staff.context.request.get(base + "/api/employee/calendar/" + cash.id);
  assert.equal(calendarFile.status(), 200);
  assert.match(await calendarFile.text(), /BEGIN:VCALENDAR/);
  assert.equal((await customer.context.request.get(base + "/api/employee/calendar/" + cash.id)).status(), 403);
  const advance = (step, expected, photos) => operate(staff.context, { action: "progress", bookingId: cash.id, step, ...(photos ? { photos } : {}) }, expected);
  await advance(2, 409);
  await advance(1);
  await advance(1, 409);
  await advance(2);
  await advance(3);
  await operate(operator.context, { action: "progress", bookingId: cash.id, step: 4 }, 403);
  await advance(4);
  await advance(5, 422);
  await advance(5, 400, Array(11).fill("/9j/2Q=="));
  await advance(5, 422, ["invalid"]);
  await advance(5, 200, ["/9j/2Q==", "/9j/2Q=="]);
  await advance(6);
  await advance(7, 422);
  await advance(7, 200, ["/9j/2Q=="]);
  const { rows: photos } = await database.query("select id, kind from job_photos where booking_id=$1 order by kind, position", [cash.id]);
  assert.deepEqual(photos.map(photo => photo.kind), ["cleaning", "cleaning", "dropoff"]);
  assert.equal((await staff.context.request.get(base + "/api/job-photos/" + photos[0].id)).status(), 200);
  assert.equal((await outsider.context.request.get(base + "/api/job-photos/" + photos[0].id)).status(), 404);
  const { rows: queuedSteps } = await database.query(
    "select event, channel from notifications where booking_id=$1 and event like 'job-step/%' order by event,channel", [cash.id]);
  assert.deepEqual(queuedSteps, [1,3,6,7].flatMap(step => ["email","sms"].map(channel => ({ event: "job-step/" + step, channel }))));
  await operate(operator.context, { ...settings, share: "25" });
  await operator.page.goto(base + "/admin?module=reports");
  await operator.page.getByRole("cell", { name: "$92.50", exact: true }).waitFor();
  await operator.page.getByLabel("Contractor").selectOption(employee);
  await operator.page.getByRole("button", { name: "Generate report" }).click();
  await operator.page.waitForURL(/employee=/);
  await operator.page.getByRole("cell", { name: "$92.50", exact: true }).waitFor();
  await operate(operator.context, { action: "cash-received", bookingId: cash.id });
  assert.equal((await list(customer.context))[0].paymentStatus, "paid");
  const { rows: [reminder] } = await database.query("select available_at from notifications where booking_id = $1 and event = 'repeat_reminder' limit 1", [cash.id]);
  assert.equal(reminder, undefined);
  console.log("Passed role isolation, one-time sign-in, rescheduling, and job lifecycle checks");

  const card = {
    requestId: randomUUID(), zip: "92626", serviceId: service, frequencyId: frequency, windowId: windows[2],
    items: [{ id: item, quantity: 1 }], extras: [], expectedTotal: 7575, name: "Card Fixture",
    email, phone: "+15550000000", address: "100 Fixture Street", notes: "", smsConsent: false,
    termsAccepted: true, termsUrl, termsVersion: "v3", paymentMethod: "card",
  };
  await details(await book({ ...card, extras: [stain] }), 422);
  await details(await book({ ...card, items: [{ id: item, quantity: 1, unitExtras: [[stain, stain]] }] }), 422);
  await operate(outsider.context, { action: "item-extras", itemId: item, extraIds: [stain] }, 403);
  await operate(operator.context, { action: "item-extras", itemId: item, extraIds: [service] }, 422);
  await operator.page.goto(base + "/admin", { waitUntil: "networkidle" });
  await operator.page.getByRole("heading", { name: "Dashboard", exact: true }).waitFor();
  assert.equal(await operator.page.getByRole("heading", { name: "Catalog and pricing", exact: true }).count(), 0);
  await operator.page.getByRole("heading", { name: "Booking trends" }).waitFor();
  assert.ok(Number(await operator.page.getByText("Bookings created", { exact: true }).first().locator("xpath=following-sibling::dd").textContent()) > 0);
  await operator.page.getByRole("link", { name: "7 days" }).click();
  await operator.page.getByRole("link", { name: "7 days", current: "page" }).waitFor();
  const fixtureMonth = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit",
  }).format(new Date(day(2)));
  const calendarContractor = randomUUID();
  const calendarEmail = "calendar@example.test";
  const legacyService = randomUUID();
  const legacyWindow = randomUUID();
  await database.query("insert into users (id,email,role) values ($1,$2,'employee')", [calendarContractor, calendarEmail]);
  await database.query("insert into shifts (employee_id,starts_at,ends_at) select $1,starts_at,ends_at from appointment_windows where id=$2",
    [calendarContractor, windows[0]]);
  await database.query("insert into catalog (id,kind,name,price) values ($1,'service','Drop Off',0)", [legacyService]);
  await database.query("insert into appointment_windows (id,zip,service_id,starts_at,ends_at,capacity) select $1,zip,$2,starts_at,ends_at,1 from appointment_windows where id=$3",
    [legacyWindow, legacyService, windows[0]]);
  const legacyAvailability = await fetch(base + "/api/availability?zip=92626&serviceId=" + legacyService);
  assert.equal(legacyAvailability.status, 200);
  assert.deepEqual((await legacyAvailability.json()).windows, []);
  await operator.page.getByRole("link", { name: "Shift calendar" }).click();
  await operator.page.getByRole("heading", { name: "Shift calendar", exact: true }).waitFor();
  await operator.page.getByLabel("Month", { exact: true }).fill(fixtureMonth);
  await operator.page.getByLabel("Filter by contractor").selectOption(calendarContractor);
  await operator.page.getByRole("button", { name: "Apply filters" }).click();
  await operator.page.getByRole("button", { name: "Availability for " + Temporal.Instant.from(day(2)).toZonedDateTimeISO(zone).toPlainDate().toString(), exact: true }).waitFor();
  await operator.page.getByText("Edit weekly schedule · 0 days", { exact: true }).click();
  await operator.page.getByRole("checkbox", { name: "Friday available" }).check();
  await operator.page.getByRole("button", { name: "Save weekly schedule" }).click();
  await operator.page.getByText("Edit weekly schedule · 1 day", { exact: true }).waitFor();
  await operator.page.getByRole("checkbox", { name: "Friday available" }).uncheck();
  await operator.page.getByRole("button", { name: "Save weekly schedule" }).click();
  await operator.page.getByText("Edit weekly schedule · 0 days", { exact: true }).waitFor();
  await operator.page.getByText("Add an exception", { exact: true }).click();
  await operator.page.getByLabel("Exception type").selectOption("modified");
  await operator.page.getByLabel("Date", { exact: true }).fill(scheduleDay.toString());
  await operator.page.getByRole("button", { name: "Add exception", exact: true }).click();
  const adminException = operator.page.getByText("Modified hours · " + scheduleDay.toString(), { exact: true });
  await adminException.click();
  await operator.page.getByRole("button", { name: "Remove exception", exact: true }).click();
  await adminException.waitFor({ state: "hidden" });
  await operator.page.getByRole("link", { name: "Appointment windows" }).click();
  await operator.page.getByRole("heading", { name: "Appointment windows", exact: true }).waitFor();
  await operator.page.getByLabel("Month", { exact: true }).fill(fixtureMonth);
  await operator.page.getByLabel("Filter by contractor").selectOption(calendarContractor);
  await operator.page.getByRole("button", { name: "Apply filters" }).click();
  await operator.page.getByText("Showing windows fully covered", { exact: false }).waitFor();
  assert.deepEqual(await operator.page.locator("table input[name=id]").evaluateAll((fields) => [...new Set(fields.map((field) => field.value))]), [windows[0]]);
  await operator.page.getByRole("link", { name: "Catalog and pricing" }).click();
  assert.equal(await operator.page.getByText("Car Seat · item · Inactive", { exact: true }).count(), 0);
  await operator.page.getByRole("link", { name: "Show archived entries" }).click();
  const seatCatalog = operator.page.locator("details").filter({ has: operator.page.getByText("Car Seat · item · Inactive", { exact: true }) });
  await seatCatalog.getByText("Car Seat · item · Inactive", { exact: true }).click();
  await seatCatalog.getByLabel("Quantity pricing (optional)").fill("2=150\n3=210\n4=270");
  await seatCatalog.getByRole("button", { name: "Save entry" }).click();
  await seatCatalog.getByRole("status").getByText("Saved.", { exact: true }).waitFor();
  const { rows: [editedSeat] } = await database.query("select quantity_prices from catalog where id=$1", [seedSeat.id]);
  assert.equal(editedSeat.quantity_prices[0].total, 15000);
  await operate(operator.context, { action: "catalog", id: seedSeat.id, kind: "item", name: "Car Seat",
    price: 9000, maxQuantity: 4, active: false, sortOrder: 20, requiresMakeModel: true,
    quantityPrices: [{ quantity: 2, total: 19000 }] }, 422);
  await seatCatalog.getByText("Car Seat · item · Inactive", { exact: true }).click();
  await operator.page.getByText("Stroller · item", { exact: true }).click();
  const extrasSettings = operator.page.getByRole("group", { name: "Available extras for Stroller" });
  await extrasSettings.getByLabel("Odor Removal").uncheck();
  await operator.page.locator("details").filter({ has: operator.page.getByText("Stroller · item", { exact: true }) }).getByRole("button", { name: "Save available extras" }).click();
  await operator.page.getByRole("status").getByText("Saved.", { exact: true }).waitFor();
  const storefront = await browser.newPage();
  const openItem = async () => {
    await storefront.goto(base + "/book", { waitUntil: "domcontentloaded" });
    await storefront.getByRole("button", { name: "Add one Stroller" }).click();
  };
  await openItem();
  await storefront.getByRole("checkbox", { name: /Stain Treatment/ }).waitFor();
  assert.equal(await storefront.getByRole("checkbox", { name: /Odor Removal/ }).count(), 0);
  await details(await book({ ...card, items: [{ id: item, quantity: 1, unitExtras: [[odor]] }] }), 422);
  await operate(operator.context, { action: "item-extras", itemId: item, extraIds: [] });
  await openItem();
  assert.equal(await storefront.getByText("Item details & extras").count(), 0);
  await storefront.close();
  console.log("Passed admin extras assignment, booking visibility, and rejection of unassigned extras.");
  await details(await book({ ...card, expectedTotal: 7400 }), 409);
  const parallel = await Promise.all([book(card), book({ ...card, requestId: randomUUID() })]);
  assert.deepEqual(parallel.map((response) => response.status).sort(), [201, 409]);
  const held = await parallel.find((response) => response.status === 201).json();
  assert.match(held.checkoutUrl, /^https:\/\/checkout\.stripe\.com/);
  const initial = [...sessions.values()].find((session) => session.client_reference_id === held.id);
  assert.ok(initial);
  const completed = settle(initial, "complete");
  assert.equal((await webhook("checkout.session.completed", completed, false)).status, 400);
  assert.equal((await webhook("checkout.session.completed", completed)).status, 200);
  assert.equal((await webhook("checkout.session.completed", completed)).status, 200);
  assert.equal((await (await book({ ...card, requestId: (await database.query("select request_id from bookings where id = $1", [held.id])).rows[0].request_id })).json()).id, held.id);
  const paid = (await list(customer.context)).find((entry) => entry.id === held.id);
  assert.equal(paid.paymentStatus, "paid");
  await operate(customer.context, { action: "change", bookingId: held.id, windowId: "", reason: "Plans changed" });
  const { rows: [cancel] } = await database.query("select id from booking_changes where booking_id = $1", [held.id]);
  await operate(operator.context, { action: "decision", id: cancel.id, decision: "approved" });
  await operate(operator.context, { action: "refund", bookingId: held.id });
  assert.equal((await webhook("charge.refunded", {
    id: "ch_fixture", object: "charge", payment_intent: completed.payment_intent, amount: 7575, amount_refunded: 7575,
  })).status, 200);
  assert.equal((await list(customer.context)).find((entry) => entry.id === held.id).paymentStatus, "refunded");
  const abandoned = await details(await book({ ...card, requestId: randomUUID(), windowId: windows[3] }), 201);
  const abandonedSession = [...sessions.values()].find((session) => session.client_reference_id === abandoned.id);
  assert.equal((await webhook("checkout.session.expired", settle(abandonedSession, "expired"))).status, 200);
  assert.equal((await list(customer.context)).find((entry) => entry.id === abandoned.id).paymentStatus, "expired");
  const inline = { ...card, requestId: randomUUID(), windowId: windows[3], checkoutMode: "elements" };
  await details(await book({ ...inline, checkoutMode: "invalid" }), 400);
  await details(await book({ ...inline, paymentMethod: "cash" }), 422);
  const inlineResponse = await book(inline);
  assert.equal(inlineResponse.headers.get("cache-control"), "no-store");
  const inlineHeld = await details(inlineResponse, 201);
  assert.equal(inlineHeld.status, "awaiting_payment");
  assert.match(inlineHeld.checkoutClientSecret, /^cs_test_fixture_secret_/);
  assert.equal(inlineHeld.checkoutUrl, undefined);
  const inlineSession = [...sessions.values()].find((session) => session.client_reference_id === inlineHeld.id);
  assert.equal(inlineSession.ui_mode, "elements");
  assert.deepEqual(await details(await book(inline), 201), inlineHeld);
  await details(await book({ ...inline, checkoutMode: "hosted" }), 409);
  assert.equal([...sessions.values()].filter((session) => session.client_reference_id === inlineHeld.id).length, 1);
  const inlineComplete = settle(inlineSession, "complete");
  assert.equal((await webhook("checkout.session.completed", inlineComplete)).status, 200);
  assert.equal((await webhook("checkout.session.completed", inlineComplete)).status, 200);
  assert.equal((await list(customer.context)).find((entry) => entry.id === inlineHeld.id).paymentStatus, "paid");
  const direct = { ...card, requestId: randomUUID(), checkoutMode: "intent" };
  const directHeld = await details(await book(direct), 201);
  assert.equal(directHeld.status, "awaiting_payment");
  assert.match(directHeld.paymentIntentClientSecret, /^pi_fixture_secret_/);
  assert.deepEqual(await details(await book(direct), 201), directHeld);
  await details(await book({ ...direct, checkoutMode: "hosted" }), 409);
  const intent = [...intents.values()].find((item) => item.metadata.bookingId === directHeld.id);
  assert.equal([...intents.values()].filter((item) => item.metadata.bookingId === directHeld.id).length, 1);
  assert.equal((await webhook("payment_intent.succeeded", { ...intent, status: "succeeded", amount_received: intent.amount - 1 })).status, 200);
  assert.equal((await list(customer.context)).find((entry) => entry.id === directHeld.id).paymentStatus, "pending");
  intent.status = "succeeded";
  intent.amount_received = intent.amount;
  assert.equal((await webhook("payment_intent.succeeded", intent, false)).status, 400);
  assert.equal((await webhook("payment_intent.succeeded", intent)).status, 200);
  assert.equal((await webhook("payment_intent.succeeded", intent)).status, 200);
  assert.equal((await list(customer.context)).find((entry) => entry.id === directHeld.id).paymentStatus, "paid");
  await operate(operator.context, { action: "cancel", bookingId: directHeld.id, reason: "Fixture completed" });
  await operate(operator.context, { action: "refund", bookingId: directHeld.id });
  // Direct API clients get the same normalization and validation as the browser.
  await details(await book({ ...direct, requestId: randomUUID(), phone: "+15550000", smsConsent: true }), 422);
  await details(await book({ ...direct, requestId: randomUUID(), phone: "555-000-000", smsConsent: true }), 422);
  await details(await book({ ...direct, requestId: randomUUID(), phone: "5550000000 ext 2", smsConsent: true }), 422);
  await details(await book({ ...direct, requestId: randomUUID(), phone: "+447700900123", smsConsent: false }), 422);
  const pendingRaw = { ...direct, requestId: randomUUID(), phone: "555.000.0000", smsConsent: true };
  const expiredDirect = await details(await book(pendingRaw), 201);
  const { rows: [normalized] } = await database.query("select phone, sms_consent from bookings where id=$1", [expiredDirect.id]);
  assert.equal(normalized.phone, "+15550000000");
  assert.equal(normalized.sms_consent, true);
  assert.deepEqual(await details(await book({ ...pendingRaw, phone: "+15550000000" }), 201), expiredDirect);
  const expiredIntent = [...intents.values()].find((item) => item.metadata.bookingId === expiredDirect.id);
  await database.query("update bookings set checkout_expires_at = now() - interval '1 minute' where id=$1", [expiredDirect.id]);
  console.log("Passed hosted, legacy inline and deferred card checkout, retries, capacity race, signed webhooks and refund checks");

  const worker = (authorized) => fetch(base + "/api/internal/notifications", {
    method: "POST", headers: { Authorization: "Bearer " + (authorized ? workerSecret : "wrong") },
  });
  assert.equal((await worker(false)).status, 401);
  for (let i = 0; i < 3; i++) assert.equal((await worker(true)).status, 200);
  assert.equal(expiredIntent.status, "canceled");
  assert.equal((await list(customer.context)).find((entry) => entry.id === expiredDirect.id).paymentStatus, "expired");
  const { rows: [retried] } = await database.query(
    "select id from notifications where channel = 'sms' and attempts = 1 and delivered_at is null and failed_at is null and lease_until is null and event <> 'repeat_reminder' limit 1",
  );
  assert.ok(retried);
  await database.query("update notifications set available_at = now() - interval '1 day' where id = $1", [retried.id]);
  assert.equal((await worker(true)).status, 200);
  const { rows: [delivered] } = await database.query("select delivered_at, attempts from notifications where id = $1", [retried.id]);
  assert.ok(delivered.delivered_at);
  assert.equal(delivered.attempts, 2);
  assert.ok(messages.some((message) => message.smsTo === "+15550000000"));
  assert.ok(messages.some((message) => message.subject === "Tidy Rides booking update"));
  for (let attempt = 0; attempt < 12; attempt++) {
    const { rows: [state] } = await database.query(
      "select count(*)::integer as sent from notifications where booking_id=$1 and event like 'job-step/%' and delivered_at is not null", [cash.id]);
    if (state.sent === 4) break;
    assert.equal((await worker(true)).status, 200);
  }
  const { rows: [sentSteps] } = await database.query(
    "select count(*)::integer as count from notifications where booking_id=$1 and event like 'job-step/%' and delivered_at is not null", [cash.id]);
  assert.equal(sentSteps.count, 4);
  await customer.page.goto(base + "/customer");
  await customer.page.getByRole("button", { name: "Sign out" }).click();
  await customer.page.waitForURL(base + "/sign-in");
  assert.equal((await customer.context.request.get(base + "/api/portal")).status(), 401);
  console.log("Passed Quo SMS acceptance, transient rate-limit retry, and sign-out checks");
  const nationalStart = day(10);
  const nationalEnd = new Date(Date.parse(nationalStart) + 3600000).toISOString();
  await operate(operator.context, { action: "window", zip: "00000", serviceId: service, capacity: 1, startsAt: nationalStart, endsAt: nationalEnd }, 400);
  await database.query("insert into service_areas (zip) values ('00000') on conflict do nothing");
  await database.query("insert into appointment_windows (zip, service_id, capacity, starts_at, ends_at) values ('00000', $1, 1, $2, $3)", [service, nationalStart, nationalEnd]);
  const lookup = async (zip) => (await fetch(base + "/api/availability?zip=" + zip + "&serviceId=" + service)).json();
  const firstZip = await lookup("10001");
  const otherZip = await lookup("96813");
  assert.equal(firstZip.covered, true);
  assert.equal(firstZip.windows.length, 1);
  assert.equal(otherZip.windows[0].id, firstZip.windows[0].id);
  const nationalRequest = { ...card, requestId: randomUUID(), paymentMethod: "cash", zip: "10001", windowId: firstZip.windows[0].id };
  const nationwideBooking = await details(await book(nationalRequest), 201);
  await details(await book({ ...nationalRequest, requestId: randomUUID(), zip: "96813" }), 409);
  const { rows: [savedZip] } = await database.query("select service_zip from bookings where id=$1", [nationwideBooking.id]);
  assert.equal(savedZip.service_zip, "10001");
  console.log("Passed nationwide coverage, shared capacity, and saved customer ZIP checks.");
  let password = "contractor-test-password";
  const passwordAction = { action: "employee-password", employeeId: employee, password };
  await operate(outsider.context, passwordAction, 403);
  await operate(operator.context, passwordAction);
  assert.equal((await staff.context.request.get(base + "/api/portal")).status(), 401);

  const onboardingEmail = "onboarding-browser@example.test";
  await operator.page.goto(base + "/admin?module=contractors");
  await operator.page.getByLabel("Contractor email", { exact: true }).fill(onboardingEmail);
  await operator.page.getByRole("button", { name: "Add contractor", exact: true }).click();
  await operator.page.getByText("Password setup email sent.", { exact: true }).waitFor();
  const onboardingContext = await browser.newContext();
  const onboardingPage = await onboardingContext.newPage();
  await onboardingPage.goto(inviteLink(onboardingEmail));
  await onboardingPage.getByLabel("New password", { exact: true }).fill(invitePassword);
  await onboardingPage.getByLabel("Confirm password", { exact: true }).fill(invitePassword);
  assert.equal(new URL(onboardingPage.url()).hash, "");
  await onboardingPage.getByRole("button", { name: "Set password", exact: true }).click();
  await onboardingPage.waitForURL(base + "/employee/login?password=setup");
  await onboardingPage.getByLabel("Employee email").fill(onboardingEmail);
  await onboardingPage.getByLabel("Password", { exact: true }).fill(invitePassword);
  await onboardingPage.getByRole("button", { name: "Sign in", exact: true }).click();
  await onboardingPage.getByRole("heading", { name: "Availability", exact: true }).waitFor();
  await onboardingPage.getByRole("link", { name: "Profile Settings", exact: true }).click();
  await onboardingPage.getByLabel("Account email").waitFor();
  assert.equal(await onboardingPage.getByLabel("Account email").inputValue(), onboardingEmail);
  await onboardingContext.close();
  await database.query("delete from users where email=$1", [onboardingEmail]);
  console.log("Passed admin add contractor, invitation email, direct password setup and employee password login.");

  const contractor = await browser.newContext();
  const employeeLogin = await contractor.newPage();
  const tryPassword = async () => {
    await employeeLogin.goto(base + "/employee/login", { waitUntil: "networkidle" });
    await employeeLogin.getByLabel("Employee email").fill(employeeEmail);
    await employeeLogin.getByLabel("Password").fill(password);
    await employeeLogin.getByRole("button", { name: "Sign in", exact: true }).click();
  };
  await tryPassword();
  await employeeLogin.getByRole("heading", { name: "Availability", exact: true }).waitFor();
  await operate(operator.context, { action: "employee-state", employeeId: employee, active: false });
  assert.equal((await contractor.request.get(base + "/api/portal")).status(), 401);
  await tryPassword();
  await employeeLogin.getByRole("alert").waitFor();
  await operate(operator.context, { action: "employee-state", employeeId: employee, active: true });
  await tryPassword();
  await employeeLogin.getByRole("heading", { name: "Availability", exact: true }).waitFor();
  await employeeLogin.getByRole("link", { name: "Profile Settings", exact: true }).click();
  await employeeLogin.getByRole("heading", { name: "Profile Settings", exact: true }).waitFor();
  await employeeLogin.getByRole("button", { name: "Sign out" }).click();
  await employeeLogin.waitForURL(base + "/employee/login");
  assert.equal((await contractor.request.get(base + "/api/portal")).status(), 401);
  await tryPassword();
  await employeeLogin.getByRole("heading", { name: "Availability", exact: true }).waitFor();
  const updatedPassword = "contractor-updated-password";
  await operate(outsider.context, { action: "my-password", currentPassword: password, password: updatedPassword, confirmPassword: updatedPassword }, 403);
  await operate(contractor, { action: "employee-contact", employeeId: employee, email: "unauthorized@example.test" }, 403);
  await operate(contractor, { action: "my-password", currentPassword: "wrong", password: updatedPassword, confirmPassword: updatedPassword }, 403);
  await operate(contractor, { action: "my-password", currentPassword: password, password: updatedPassword, confirmPassword: "does-not-match" }, 422);
  await employeeLogin.getByRole("link", { name: "Profile Settings", exact: true }).click();
  await employeeLogin.getByLabel("Current password").fill(password);
  await employeeLogin.getByLabel("New password", { exact: true }).fill(updatedPassword);
  await employeeLogin.getByLabel("Confirm new password").fill(updatedPassword);
  await employeeLogin.getByRole("button", { name: "Change password" }).click();
  await employeeLogin.waitForURL(base + "/employee/login?password=changed");
  assert.equal((await contractor.request.get(base + "/api/portal")).status(), 401);
  await tryPassword();
  await employeeLogin.getByRole("alert").waitFor();
  password = updatedPassword;
  await tryPassword();
  await employeeLogin.getByRole("heading", { name: "Availability", exact: true }).waitFor();

  // The admin may edit the login email without changing the contractor's identity or jobs.
  await operate(operator.context, { action: "employee-contact", employeeId: employee, email: adminEmail }, 409);
  const newEmail = "employee-updated@example.test";
  await operator.page.goto(base + "/admin?module=contractors");
  const profileDetails = operator.page.locator("details").filter({ has: operator.page.getByText(employeeEmail + " · Active", { exact: false }) }).first();
  await profileDetails.locator("summary").click();
  await profileDetails.getByLabel("Account email").fill(newEmail);
  await profileDetails.getByRole("button", { name: "Save contractor profile" }).click();
  await operator.page.getByText(newEmail + " · Active", { exact: false }).waitFor();
  assert.equal((await contractor.request.get(base + "/api/portal")).status(), 401);
  await employeeLogin.goto(base + "/employee/login");
  await employeeLogin.getByLabel("Employee email").fill(newEmail);
  await employeeLogin.getByLabel("Password").fill(password);
  await employeeLogin.getByRole("button", { name: "Sign in", exact: true }).click();
  await employeeLogin.getByRole("heading", { name: "Availability", exact: true }).waitFor();
  await operate(operator.context, { action: "employee-contact", employeeId: employee, email: employeeEmail, displayName: "Taylor", phone: "5551234567" });
  assert.equal((await contractor.request.get(base + "/api/portal")).status(), 401);
  await tryPassword();
  await employeeLogin.getByRole("heading", { name: "Availability", exact: true }).waitFor();
  console.log("Passed employee mobile profile navigation, self-service password change, admin profile edits, session revocation and sign-out.");

  const priorityStart = day(11);
  const priorityEnd = new Date(Date.parse(priorityStart) + 3600000).toISOString();
  await operate(operator.context, { action: "window", zip: "92626", serviceId: service, capacity: 1,
    startsAt: priorityStart, endsAt: priorityEnd });
  // New nationwide windows are rejected; seed a legacy window to exercise shared capacity.
  await operate(operator.context, { action: "window", zip: "00000", serviceId: service, capacity: 1,
    startsAt: priorityStart, endsAt: priorityEnd }, 400);
  await database.query("insert into appointment_windows (zip,service_id,starts_at,ends_at,capacity) values ('00000',$1,$2,$3,1)",
    [service, priorityStart, priorityEnd]);
  await operate(contractor, { action: "add-availability", startsAt: priorityStart, endsAt: priorityEnd });
  await operate(operator.context, { action: "shift", employeeId: calendarContractor, startsAt: priorityStart, endsAt: priorityEnd });
  const { rows: [foreignShift] } = await database.query("select id from shifts where employee_id=$1 and starts_at=$2",
    [calendarContractor, priorityStart]);
  await operate(contractor, { action: "withdraw-shift", id: foreignShift.id }, 404);
  await operate(operator.context, { action: "employee-settings", employeeId: calendarContractor, priority: 1, share: "50" });
  const secondContractor = await signIn(calendarEmail);
  await operate(operator.context, { action: "add-contractor-zips", employeeId: calendarContractor, zips: "92626" });
  const { rows: [priorityWindow] } = await database.query("select id from appointment_windows where zip='92626' and starts_at=$1",
    [priorityStart]);
  const stopped = new Promise((resolve) => app.once("exit", resolve));
  app.kill();
  await stopped;
  app = spawn(process.execPath, ["--import", new URL("./fixtures/providers.mjs", import.meta.url).href,
    "node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", String(appPort)], {
    env: { ...env, BOOKING_STAFF_CAPACITY: "true" }, stdio: "inherit",
  });
  ready = false;
  for (let attempt = 0; attempt < 60 && !ready; attempt++) {
    try { ready = (await fetch(base + "/book")).ok; } catch { await wait(200); }
  }
  assert.ok(ready, "Staffed Next.js did not start");
  const recurringFuture = Temporal.Now.plainDateISO(zone).add({ days: 60 });
  const recurringEnd = recurringFuture.add({ days: 1 });
  const futureWindow = randomUUID();
  await database.query("insert into appointment_windows (id,zip,service_id,starts_at,ends_at,capacity) values ($1,'00000',$2,$3,$4,1)",
    [futureWindow, service, instant(recurringFuture, "17:30"), instant(recurringEnd, "09:30")]);
  await operate(operator.context, { action: "add-contractor-zips", employeeId: employee, zips: "00502" });
  await operate(operator.context, { action: "weekly-availability", employeeId: employee,
    rules: [{ weekday: recurringFuture.dayOfWeek, startMinute: 1020, endMinute: 2040 }] });
  assert.ok((await lookup("00502")).windows.some(({ id }) => id === futureWindow));
  await operate(contractor, { action: "availability-exception", kind: "unavailable", startsOn: recurringEnd.toString(), endsOn: recurringEnd.toString() });
  assert.ok(!(await lookup("00502")).windows.some(({ id }) => id === futureWindow));
  const recurringRequest = { ...card, requestId: randomUUID(), paymentMethod: "cash", zip: "00502", windowId: futureWindow };
  await details(await book(recurringRequest), 409);
  const { rows: [blockout] } = await database.query("select id from availability_exceptions where employee_id=$1 and starts_on=$2", [employee, recurringEnd.toString()]);
  await operate(contractor, { action: "remove-availability-exception", id: blockout.id });
  const autoRecurring = await details(await book({ ...recurringRequest, requestId: randomUUID() }), 201);
  const { rows: [autoAssigned] } = await database.query("select employee_id from bookings where id=$1", [autoRecurring.id]);
  assert.equal(autoAssigned.employee_id, employee);
  await operate(contractor, { action: "weekly-availability", rules: [] }, 409);
  await operate(operator.context, { action: "cancel", bookingId: autoRecurring.id, reason: "Fixture completed" });
  await operate(contractor, { action: "weekly-availability", rules: [] });
  console.log("Passed staffed public availability, overnight auto-assignment, blackout, and booked-slot protection.");

  const { rows: [sharedWindow] } = await database.query("select id from appointment_windows where zip='00000' and starts_at=$1",
    [priorityStart]);
  assert.deepEqual(await lookup("96813"), { covered: false, windows: [] });
  assert.ok((await lookup("10001")).windows.some(({ id }) => id === sharedWindow.id));
  const crossZip = { ...card, requestId: randomUUID(), paymentMethod: "cash", zip: "96813", windowId: sharedWindow.id };
  await details(await book(crossZip), 409);
  const zipJob = await details(await book({ ...crossZip, requestId: randomUUID(), zip: "10001" }), 201);
  const { rows: [zipAssignment] } = await database.query("select employee_id from bookings where id=$1", [zipJob.id]);
  assert.equal(zipAssignment.employee_id, employee);
  assert.ok(!(await lookup("10001")).windows.some(({ id }) => id === sharedWindow.id));
  await operate(operator.context, { action: "assign", bookingId: zipJob.id, employeeId: calendarContractor }, 409);
  await operate(operator.context, { action: "cancel", bookingId: zipJob.id, reason: "Fixture completed" });
  for (const expectedEmployee of [calendarContractor, employee]) {
    const result = await details(await book({ ...card, requestId: randomUUID(), paymentMethod: "cash", windowId: priorityWindow.id }), 201);
    const { rows: [assigned] } = await database.query("select employee_id from bookings where id=$1", [result.id]);
    assert.equal(assigned.employee_id, expectedEmployee);
  }
  await details(await book({ ...card, requestId: randomUUID(), paymentMethod: "cash", windowId: priorityWindow.id }), 409);
  const dailyFuture = Temporal.Now.plainDateISO(zone).add({ days: 65 });
  const dailyInput = { action: "daily-availability", day: dailyFuture.toString(), hours: [7, 9, 20], maxBookings: 1 };
  await operate(operator.context, { action: "add-contractor-zips", employeeId: employee, zips: "00503" });
  await operate(secondContractor.context, { ...dailyInput, employeeId: employee }, 403);
  await operate(contractor, dailyInput);
  const dailyWindows = (await lookup("00503")).windows.filter(({ startsAt }) => Temporal.Instant.from(startsAt).toZonedDateTimeISO(zone).toPlainDate().equals(dailyFuture));
  assert.equal(dailyWindows.length, 3);
  const dailyBooking = (windowId) => book({ ...card, requestId: randomUUID(), zip: "00503", windowId, paymentMethod: "cash" });
  const dailyFirst = await details(await dailyBooking(dailyWindows[0].id), 201);
  assert.ok(!(await lookup("00503")).windows.some(({ id }) => id === dailyWindows[1].id));
  await details(await dailyBooking(dailyWindows[1].id), 409);
  await operate(contractor, { ...dailyInput, maxBookings: 2 });
  assert.ok((await lookup("00503")).windows.some(({ id }) => id === dailyWindows[1].id));
  assert.ok(!(await lookup("00503")).windows.some(({ id }) => id === dailyWindows[0].id));
  const dailySecond = await details(await dailyBooking(dailyWindows[1].id), 201);
  await details(await dailyBooking(dailyWindows[2].id), 409);
  await operate(contractor, dailyInput, 409);
  await operate(contractor, { ...dailyInput, maxBookings: 2, hours: [20] }, 409);
  await operate(operator.context, { action: "cancel", bookingId: dailySecond.id, reason: "Fixture daily cap release" });
  assert.ok((await lookup("00503")).windows.some(({ id }) => id === dailyWindows[2].id));
  await operate(operator.context, { action: "cancel", bookingId: dailyFirst.id, reason: "Fixture daily cap release" });
  console.log("Passed explicit daily hourly slots, one/two booking caps, release on cancellation, and ownership.");
  console.log("Passed employee calendar, availability ownership and job protection, priority assignment and payout reports.");
  const stopForCardOnly = new Promise((resolve) => app.once("exit", resolve));
  app.kill();
  await stopForCardOnly;
  app = spawn(process.execPath, ["--import", new URL("./fixtures/providers.mjs", import.meta.url).href,
    "node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", String(appPort)], {
    env: { ...env, BOOKING_ALLOW_CASH: "false", QUO_PHONE_NUMBER_ID: "" }, stdio: "inherit",
  });
  ready = false;
  for (let attempt = 0; attempt < 60 && !ready; attempt++) {
    try { ready = (await fetch(base + "/book")).ok; } catch { await wait(200); }
  }
  assert.ok(ready);
  const cardOnly = await browser.newPage();
  await stripeFixture(cardOnly);
  await cardOnly.goto(base + "/book");
  await cardOnly.getByLabel("Fixture card number").waitFor();
  assert.equal(await cardOnly.getByText("Cash on Pickup", { exact: true }).count(), 0);
  assert.equal(await cardOnly.getByRole("button", { name: "Continue to payment" }).count(), 0);
  await details(await book({ ...card, requestId: randomUUID(), paymentMethod: "cash" }), 503);
  // Client-facing cash remains disabled; staff can still record a manual offline draft.
  const cardOnlyWindow = randomUUID();
  await database.query("insert into appointment_windows (id,zip,service_id,starts_at,ends_at,capacity) values ($1,'92626',$2,$3,$4,1)", [cardOnlyWindow, service, day(25), day(26)]);
  const manualInCardOnly = await details(await manual({ ...card, requestId: randomUUID(), windowId: cardOnlyWindow, paymentMethod: "cash", offlinePaid: false, smsConsent: false }), 201);
  assert.equal(manualInCardOnly.status, "awaiting_payment");
  await details(await post("/api/portal", { action: "cancel-draft", bookingId: manualInCardOnly.id }, adminCookie), 200);

  assert.equal(await cardOnly.getByLabel("Send booking updates by SMS.", { exact: false }).count(), 0);
  const unavailableSms = await details(await book({ ...card, requestId: randomUUID(), phone: "+15550000000", smsConsent: true }), 503);
  assert.match(unavailableSms.error, /SMS notifications are currently unavailable/);
  await cardOnly.close();
  console.log("Passed card-only configuration, rejection of cash API requests, and distinct unavailable SMS error.");
  }
} finally {
  await browser?.close();
  if (app) {
    app.kill();
    if (app.exitCode === null && app.signalCode === null) await new Promise((resolve) => app.once("exit", resolve));
  }
  await pool?.end();
  await socket.stop();
  await database.close();
  providers.close();
}

