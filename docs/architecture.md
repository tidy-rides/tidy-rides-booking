# Architecture

The Next.js App Router serves booking, iframe and portal pages. Standalone and iframe routes share a booking UI and API. CSP allows only explicitly configured parents to embed the iframe. The standalone form uses Stripe Payment Element with a Checkout Session (when a matching publishable key is configured); the iframe and standalone deployments without a matching key use hosted Checkout in a new tab. The server computes all charges and returns only the session client secret or hosted URL for the matching booking request. The application never handles payment card details.

PostgreSQL is the source of truth. Drizzle tracks schema migrations. Public booking locks the selected window, rechecks capacity and server pricing, snapshots accepted line items and commits the booking. Request IDs prevent duplicate bookings after a lost response. Administrative changes and job assignment are serialized to prevent schedule overlap. Rescheduling locks and revalidates the destination window. All persisted appointment instants are UTC and the admin scheduling UI interprets local input in the configured business time zone.

Sign-in verifies email via an expiring, single-use link. Only token digests are stored. The browser holds its session secret in an HTTP-only cookie. Pages, server actions and APIs enforce roles and record ownership. Guest bookings are linked only to verified matching customer emails. The first admin is provisioned once from the database command and employee accounts are provisioned by the admin portal.

A pending card reservation holds capacity. Signed Stripe webhooks mark payment as paid, expired or refunded. Repeated events are safe. The recurring worker reconciles expired checkout holds if a webhook was missed. A hold without a saved Stripe session is released only after Stripe confirms there was no corresponding session. Refund initiation is an explicit admin action after cancellation.

Booking events queue notifications in the same database transaction. The worker leases jobs and tracks attempts. Resend uses idempotency keys and Twilio SMS is opt-in. Recurring frequencies schedule a reminder after completed service. The next visit is reserved and paid separately by the customer.

Catalog prices, tax, repeat reminder intervals, coverage, capacity, staff shifts and payment modes are configuration. The original design's sample values are absent from production data.
