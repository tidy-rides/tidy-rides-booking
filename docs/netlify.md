# Deploy Tidy Rides from Git

1. Push the latest commit to GitHub. In Netlify, choose **Add new project** and **Import an existing project**. Select GitHub, choose `aamad-chaudhary/tidy-rides-booking` and select `main`. The repository sets the build command and output in `netlify.toml`.
2. Create a hosted PostgreSQL database. From a trusted local terminal, set `DATABASE_URL` to its connection string and run `npm ci`, `npm run db:migrate`, and `npm run admin:bootstrap -- your-admin-email`. Use the real admin email and an empty production database. When Neon supplies both URLs, use pooled DATABASE_URL on Netlify and provide DATABASE_URL_UNPOOLED to the local migration command. Drizzle uses the direct URL when both are present.
3. In Netlify, set `DATABASE_URL` for Functions and set `APP_ORIGIN` to the final HTTPS site origin with no trailing slash. Set `BOOKING_CURRENCY`, `BOOKING_TIME_ZONE`, and optionally `BOOKING_TERMS_URL` to override the built-in booking terms. To start with cash bookings, set `BOOKING_ALLOW_CASH=true`. Set `BOOKING_EMBED_ORIGINS` at build time only if the iframe will be used.
4. Configure Resend with a verified sender domain for email links and notifications. For optional admin password sign-in, set `ADMIN_PASSWORD_EMAIL` and a freshly generated `ADMIN_PASSWORD_HASH` using the format in the README. Keep provider keys and the password hash in Netlify's environment settings.
5. Set a random `NOTIFICATION_WORKER_SECRET` of at least 32 characters for Functions. The included scheduled function calls the booking worker every 15 minutes on the production deploy using the Netlify site URL (not a stale APP_ORIGIN). See Cloud compute → Functions → booking-worker for invocation logs and Run now. Do not manually invoke on previews against production credentials. Adjust the interval in `netlify.toml` if you need faster delivery and your hosting allowance supports it.
6. Redeploy after setting environment variables. Sign in, configure your real catalog, service ZIPs and booking windows, then check `/book`, the portal and notification delivery before taking customer bookings.

When rolling out contractor ZIP coverage, confirm which ZIP codes each active contractor serves before deploying. In staffed mode the public calendar requires a contractor who serves the customer ZIP and can cover the full appointment. The migration starts contractor ZIP lists empty, so arrange for those lists to be populated at rollout to avoid a gap in online availability.

### Notification troubleshooting

- Keep `APP_ORIGIN` equal to the current public HTTPS booking origin (no trailing slash). Update Stripe webhook endpoints and verify email-link URLs after a site migration.
- Verify `NOTIFICATION_WORKER_SECRET` (at least 32 random characters), provider credentials and sender settings in the production Functions environment. Redeploy only with explicit approval.
- Check the `booking-worker` log for its processed/reconciled counts, HTTP failures or missing configuration. The API logs provider HTTP status and retry decisions without printing recipients, message contents or secrets.
- Run the following read-only query in the production SQL editor to distinguish no queued messages from unprocessed or rejected ones (no customer details are returned):

```sql
SELECT channel, event, attempts,
  CASE WHEN delivered_at IS NOT NULL THEN 'accepted'
       WHEN failed_at IS NOT NULL THEN 'failed'
       WHEN lease_until > now() THEN 'leased'
       WHEN available_at > now() THEN 'scheduled'
       ELSE 'pending' END AS state,
  count(*) AS messages
FROM notifications
GROUP BY 1, 2, 3, 4
ORDER BY 1, 2, 3, 4;
```

Do not blindly requeue failed messages: SMS acceptance may be uncertain and customers could receive duplicates. For accepted rows check Resend/Quo delivery logs, which track actual provider outcomes.

### Catalog, transport and tip rollout (migration 0011)

Back up the production database (or create a Neon branch) before the approved rollout. Apply the versioned Drizzle migrations with a trusted production connection, coordinate the deployment in the same maintenance window, and refresh any open booking forms. This migration deactivates previous item/extra offerings, seeds the six requested item types and their per-item biohazard extra, and updates the existing Pickup & Delivery service to $40 without replacing its appointment-window IDs. Booking line snapshots and previously accepted terms remain intact. Do not apply the migration to production before deployment approval.

Admin → Catalog and pricing: edit an item's base price, maximum quantity and exact quantity-total tiers (e.g. 2=155). Quantities without a tier use the regular unit price. Edit Pickup & Delivery for the transport fee and tip presets. The default presets are $10/$15/$20; custom and no tip are always available. For new bookings, contractor reports calculate the percentage share on cleaning/extras before tax and add the entire transport fee and tip; no automatic Stripe Connect transfer is initiated. The existing tax rate applies to service and extras, not voluntary tips. Historical bookings retain their previous payout calculation. The new modal points to /booking-terms/v2; remove any BOOKING_TERMS_URL override if the built-in terms should be used. The old /booking-terms/v1 document remains available.

To run the pricing and migration API regression checks without Chromium, run `TEST_PRICING_ONLY=1 node tests/platform.mjs`. The production workflow always runs the full suite.

### Contractor assignment notifications (migration 0012)

After approved rollout, apply migration 0012 before starting the application. Contractor email notifications use the existing account email and Resend configuration. In Admin → Contractors, enter a mobile number and check SMS consent only when the contractor has agreed to receive assignment texts. Contractors can update their number and consent in Employee → Notifications. SMS uses the existing Quo/Twilio configuration; Quo number registration must be approved before live US deliveries.

For Web Push, generate a single persistent VAPID key pair in a trusted terminal:

```sh
npx web-push generate-vapid-keys
```

Set `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, and `VAPID_SUBJECT` (a contact address, e.g. `mailto:admin@example.com`) in Netlify's Functions environment. Keep the private key secret; changing the key pair requires devices to subscribe again. Use separate keys and provider credentials for local/test environments. Contractors open the employee installation page (`/employee/install`), install the app, sign in, and enable push in Notifications. Android supported browsers and iOS/iPadOS 16.4+ Home Screen web apps can receive push permission. Production requires HTTPS.

Assignment messages are queued only for confirmed bookings, including automatic payment confirmation, new manual assignments, and assignment changes during rescheduling. Post-response delivery is best-effort; the scheduled worker picks up remaining or retryable messages. Repeated assignment to the same contractor does not create duplicates. Opt-outs, expired devices, and stale assignments are checked before delivery. Push text includes no customer information. Signing out removes the device's subscription from the backend. Installation and live notification delivery should be verified on real Android/iOS devices after deployment; a provider's acceptance is not a guarantee of device delivery.

### Customer communication and booking management (migration 0013)

After deployment approval, back up the database and apply migration 0013 (which also requires 0012). New confirmed bookings generate a 256-bit random booking-specific capability; only its SHA-256 digest is stored on the booking record. The confirmation email and consented SMS contain the same private `/manage-booking#…` link. The fragment is never sent in the URL to the server; the page submits the token to a same-origin, non-cacheable POST API. Treat the link as confidential (the outbox contains the message body for delivery). It permits viewing limited appointment information and submitting cancellation/reschedule requests for that booking only. Requests remain subject to the existing admin approval and refund process. The link works through rescheduling and expires 30 days after the currently scheduled return. Previously confirmed bookings are not automatically re-messaged; the signed-in customer portal continues to work.

Customer sequence: confirmation, appointment-morning reminder (08:00 by default), one hour before pickup, contractor on the way, picked up (photo attached to email), on the way to return, delivered, and review request at 14:00 after actual completion (the next day if completion is later). These times use `BOOKING_TIME_ZONE`; override the morning/review hours with `BOOKING_MORNING_REMINDER_HOUR` and `BOOKING_REVIEW_HOUR` (0–23). Pickup/return use the scheduled window start/end rather than assuming overnight service. The notification worker skips reminders whose schedule changed, whose pickup already started, or whose time has passed. It suppresses redundant intermediate status messages; existing refund/payment/change and recurring reminders remain. Contractor customer-facing names may be configured in Admin → Contractors or Employee → Notifications; if absent, the message says “your Tidy Rides cleaning specialist.”

Immediate customer notifications use the same best-effort post-response delivery as contractor notifications. Set `CUSTOMER_NOTIFICATION_IMMEDIATE_DELIVERY=false` only if needed to rely solely on the scheduled worker. The existing 15-minute worker provides fallback and sends timed reminders; deliveries are approximate, not guaranteed at the exact minute. SMS requires consent and a registered provider. Unicode emojis and the long Google review URL may use several billable SMS segments; test provider delivery before enabling live traffic.

### Manual bookings and payment links (migration 0014)

After explicit rollout approval, back up the database and apply migration 0014 (requires 0012–0013). In Admin → Create booking, use the same catalog, quantity pricing, extras, make/model, tip, tax and live appointment availability as public checkout. Offline payment is available only through the admin workflow regardless of the public cash setting. Mark it already received to confirm immediately (after documenting customer acceptance of terms), or save it as a draft and record the payment later. For card, save a draft and copy the customer payment link. The customer accepts the terms and enters card details on the private Stripe Payment Element page; only Stripe-confirmed payment marks the booking confirmed. Existing Stripe keys and webhook events are reused; the publishable key must be configured for the payment page.

Admin drafts use the existing awaiting-payment reservation state with no 45-minute checkout expiry. They reserve the slot (and contractor capacity when staffed) until payment or explicit cancellation. They do not trigger booking confirmation/contractor notifications or appear as contractor jobs until confirmed. On cancellation, the service checks/cancels any initiated Stripe PaymentIntent before releasing the slot; if Stripe cannot be reached or payment is already successful, it refuses to release the slot until the payment is resolved. Payment links may be reopened before the appointment starts and reuse the same intent. Admins should review unpaid drafts before pickup; a new payment cannot be initiated after the pickup time, but an already initiated payment may still settle.

Admin → Bookings → Private customer links shows/copies the original booking-specific management URL and, for an active card draft, its payment URL. Previously issued links are recovered from matching confirmation messages; older bookings without recoverable links may be given a new link on demand. To support this explicit admin retrieval, the raw capability is kept in a separate restricted database table (the booking record still uses a SHA-256 digest for token lookup). Payment and management links share the same single-booking capability; neither gives access to the rest of the customer account. Keep links private and avoid exposing the token table/export or outbox. No new environment secrets are required.

### Recurring contractor availability (migration 0015)

After explicit rollout approval, back up production and apply migration 0015 before deploying the application. The migration only creates weekly availability and exception tables; it retains existing one-off shifts and requires no environment-variable changes. Contractors can configure weekly schedules under Employee → Availability; admins can filter the Shift calendar by contractor or open the management link in Admin → Contractors. No weekly rules are automatically seeded. Existing shifts continue to offer availability unless an exception overrides them. Test staffed booking availability, overnight appointments, day-off exceptions and existing booking protection.
