# Tidy Rides Booking

Tidy Rides runs guest bookings at `/book` and `/embed/book`. Staff and customers sign in at `/sign-in`. Accounts open into `/admin`, `/employee`, or `/customer` according to their role.

## Run locally

1. Install Node.js 22 and run `npm ci`. Use a PostgreSQL database with permission to create tables and schemas.
2. Copy `.env.example` to `.env.local`. Set the database URL and the public app origin, such as `http://localhost:3000`. Set the business currency, IANA time zone, approved HTTPS terms URL and payment modes. Tax is optional and defaults to zero basis points.
3. Make `DATABASE_URL` available in the shell and run `npm run db:migrate`. Only the Next.js app reads `.env.local` automatically.
4. Set the Resend API key and verified sender. Run `npm run admin:bootstrap -- owner@example.com` once with the real owner address, then run `npm run dev` and sign in from the email link.
5. In the admin portal, add service options, frequencies and items, then activate ZIPs and publish appointment windows. Use amounts in minor units, for example 7500 for USD 75.00. Configure staff and shifts before assigning bookings. A catalog frequency can set a repeat reminder interval in months. Customers choose and pay for each repeat visit separately.

Existing bookings retain their accepted price. Review tax settings, legal copy, approved services and service area before accepting bookings.

## Embed

Set `BOOKING_EMBED_ORIGINS` to the comma-separated list of exact HTTPS origins before building. Use an iframe with a descriptive title and `src` set to the application's `/embed/book` URL. Guest bookings work without iframe cookies. Card payments from the iframe use Stripe-hosted Checkout in a new tab to avoid nested-frame restrictions. If you sandbox the iframe, permit scripts, same-origin requests and pop-ups that can escape the sandbox.

## Payments and notifications

- In Netlify, set `STRIPE_PUBLISHABLE_KEY` (or `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`), `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `BOOKING_ALLOW_CARD=true` and the existing `APP_ORIGIN` to the canonical HTTPS application URL. The publishable key and secret key must be from the same Stripe account and mode (test or live). Set `BOOKING_ALLOW_CASH=false` for card-only booking. Stripe Payment Element is visible before submission; the server creates the PaymentIntent only after validating and reserving the booking. Without a matching publishable key, the standalone form uses hosted Checkout; the iframe always uses hosted Checkout. Never expose the secret key or webhook signing secret to the browser. Register `/api/stripe/webhook` for `checkout.session.completed`, `checkout.session.expired`, `payment_intent.succeeded`, `payment_intent.canceled` and `charge.refunded`. Only server-verified Stripe payment status turns card reservations into paid bookings. Review and issue eligible cancellation refunds from the admin portal. Record cash payments from the booking.
- Resend verifies sign-ins and delivers booking notifications. SMS is opt-in and requires an international phone number. To send through Quo, set `SMS_PROVIDER=quo`, `QUO_API_KEY` (server secret), and `QUO_PHONE_NUMBER_ID` (the sender ID beginning with PN). The existing Twilio adapter remains available with `SMS_PROVIDER=twilio` (default). The selected provider is the only one used; incomplete configuration disables SMS, not a fallback to another provider. See [Quo setup](docs/quo.md).
- Set `NOTIFICATION_WORKER_SECRET` to a random value of at least 32 characters. Schedule a POST to `/api/internal/notifications` with the corresponding bearer token, for example every minute. This sends queued notifications and reconciles expired card reservations. Inspect failed notifications and sustained stale reservations in PostgreSQL. If SMS provider acceptance is uncertain, the job is marked for operator review instead of automatically resending.
- Configure edge rate limits for public booking and sign-in traffic. The application also limits sign-in email requests per address and across the installation. Keep database and provider credentials in the hosting environment.

## Verify

Run `npm run typecheck` and `npm run test:platform`. Install Chromium with `npx playwright install chromium` if the machine has no supported installed browser. Use `BROWSER_EXECUTABLE` to provide a specific Chromium executable. The platform test applies migrations to an isolated PGlite database and runs the production build, Chromium and local Stripe, Resend and Quo fixtures. Before launch, repeat payment, email and SMS flows with the business's test accounts and verify delivery, webhook routing and scheduling in the deployed environment.

See [architecture](docs/architecture.md) and the [implementation roadmap](docs/roadmap.md).

### Admin password sign-in

Set ADMIN_PASSWORD_EMAIL to a provisioned admin address and ADMIN_PASSWORD_HASH to a 16-byte hex salt, a colon, and a 64-byte hex digest produced by Node scrypt with that salt as a string. Keep the hash in the server environment. Open /admin/login to sign in. Staff and customer email-link sign-in is available separately.

## Employee app (PWA)

Share `/employee/install` with contractors; `#android` and `#ios` link to the respective installation instructions. Android Chrome can show an install prompt when available; on iPhone/iPad use Safari's Share → Add to Home Screen (enable Open as Web App when offered). Installation requires HTTPS or a localhost development environment. No app store release is needed. The installed app starts at the employee login and uses the existing role protections and camera/photo inputs. It requires a network connection for account and job operations; its scoped service worker displays an offline notice, never caches customer or employee records and never queues writes. Existing email-link sign-in remains available as a browser flow; employee password sign-in stays inside the installed app.


### Updating legal documents
- The current built-in `/booking-terms/v3` contains the client-supplied Terms & Conditions effective November 23, 2026. Historic `/booking-terms/v2` and `/booking-terms/v1` remain immutable. Do not edit any version in place.
- Publish approved new terms at a new permanent versioned URL on the marketing website, then configure `BOOKING_TERMS_URL` and `BOOKING_TERMS_VERSION` to that exact document (for example, a version ending in `/terms/v4/` and version `v4`). Keep older URLs live for records. External terms and the Privacy Policy open in a new tab; the built-in terms open in a modal.
- Leave `BOOKING_TERMS_URL` empty to use the current built-in v3; review existing Netlify overrides before deployment. Set `BOOKING_PRIVACY_URL` to the published approved policy. Booking records store the server-side acceptance timestamp, URL and version; customer payment links retain the draft's original terms. Pre-existing unknown versions remain null rather than being guessed.
- Run the new Drizzle migration against the intended database before deploying code. The admin bookings page shows acceptance date/time (UTC) and the recorded version.
