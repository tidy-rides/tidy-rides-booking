# Tidy Rides product requirements

Tidy Rides needs a booking and operations platform for car seat and stroller cleaning. The application opens into booking and also offers an embeddable form and role-specific portals.

## Booking

Follow the supplied BookingKoala-structured HTML. Keep service area, service option, frequency, item quantities, extras, pickup date and time, customer details, notes and payment in one flow with a live summary. Use the cream background, forest green accents and a desktop summary column. Stack the layout on narrow screens and keep inputs keyboard-accessible.

Validate the ZIP and selected window before confirmation. Recalculate price on the server and preserve the accepted line items on the booking. Offer only configured services, frequencies and payment methods. Capture notification consent separately. Cash and card availability, taxes, recurring service behavior and legal copy need business configuration before production use.

## Portals

- Admins configure the catalog and service areas, publish available windows, manage shifts and assign and review jobs.
- Employees view their shifts and assigned jobs and update job progress.
- Customers view their own bookings and payment history and request eligible changes.

## Release criteria

Bookings work standalone and on approved embed origins. Concurrent requests respect capacity. An employee cannot access another employee's jobs and a customer cannot access another customer's bookings. Card payments and notifications are verified with provider test credentials before enabling live traffic.

Employee portal: responsive left navigation drawer and profile screen with contact settings, password management and sign-out. Admins manage the same contact details, login email, and password resets while preserving contractor job and scheduling history.

Contractor availability: employees and admins can set usual weekly hours, including overnight shifts, add date-specific days off/vacations and substitute hours, and retain existing one-off shifts for extra availability. Both calendars reflect effective coverage; changes must not leave an assigned active booking or unpaid draft uncovered.

Contractor onboarding: adding a contractor sends a secure password setup invitation with an expiry and admin resend capability. The contractor creates their initial password directly from the invitation without first signing in through an email login link. The employee navigation includes Profile Settings rather than a separate profile icon.
