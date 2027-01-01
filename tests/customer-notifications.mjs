import assert from "node:assert/strict";
import { confirmationMessage, morningMessage, pickupMorning, pickupHour, progressMessage, reviewAfternoon, hourMessage, reviewMessage } from "../lib/booking/customer-messages.ts";
import { newManagementToken, managementDigest, validManagementToken, managementLinkActive } from "../lib/booking/manage-token.ts";

import { dropoffAt } from "../lib/booking/appointment-times.ts";
import { appointmentIcs, calendarDateTime } from "../lib/booking/calendar-export.ts";

process.env.BOOKING_TIME_ZONE = "America/Los_Angeles";
process.env.BOOKING_MORNING_REMINDER_HOUR = "8";
process.env.BOOKING_REVIEW_HOUR = "14";
const pickup = new Date("2026-03-09T01:00:00.000Z"); // 6 pm Pacific, after DST change
const dropoff = new Date("2026-03-09T16:00:00.000Z"); // 9 am Pacific next day
assert.equal(dropoffAt(pickup).toISOString(), dropoff.toISOString());
// Spring-forward, fall-back, month/year boundaries, and timezone differences.
assert.equal(dropoffAt(new Date("2026-03-08T02:00:00Z")).toISOString(), "2026-03-08T16:00:00.000Z");
assert.equal(dropoffAt(new Date("2026-11-01T01:00:00Z")).toISOString(), "2026-11-01T17:00:00.000Z");
assert.equal(dropoffAt(new Date("2027-01-01T04:00:00Z")).toISOString(), "2027-01-01T17:00:00.000Z");
assert.equal(dropoffAt(new Date("2026-12-31T22:00:00Z"), "America/New_York").toISOString(), "2027-01-01T14:00:00.000Z");
const ics = appointmentIcs("fixture", pickup, new Date(pickup.getTime() + 3600000), dropoff);
assert.equal((ics.match(/BEGIN:VEVENT/g) ?? []).length, 2);
assert.ok(ics.includes("DTSTART:" + calendarDateTime(dropoff)));
assert.ok(ics.includes("SUMMARY:Tidy Rides drop-off"));
assert.equal(pickupMorning(pickup).toISOString(), "2026-03-08T15:00:00.000Z");
assert.equal(pickupHour(pickup).toISOString(), "2026-03-09T00:00:00.000Z");
assert.equal(reviewAfternoon(dropoff).toISOString(), "2026-03-09T21:00:00.000Z");
assert.equal(reviewAfternoon(new Date("2026-03-09T22:00:00Z")).toISOString(), "2026-03-10T21:00:00.000Z");
assert.match(morningMessage(pickup).body, /this evening at 6:00 PM PDT/);
assert.match(hourMessage("Alex").body, /specialist, Alex, is scheduled/);
assert.doesNotMatch(hourMessage(null).body, /undefined|null|\[Provider Name\]/);
assert.match(progressMessage(3, null, dropoff, pickup).body, /tomorrow morning by 9:00 AM PDT/);
assert.match(progressMessage(3, null, pickup, dropoff).body, /on its way back/);
assert.equal(progressMessage(2, null, dropoff, pickup), null);
assert.match(reviewMessage().body, /https:\/\/www.google.com\/maps\/place\/Tidy\+Rides\+LLC/);
const token = newManagementToken();
assert.ok(validManagementToken(token));
assert.notEqual(token, newManagementToken());
assert.equal(managementDigest(token).length, 64);
assert.ok(managementLinkActive(dropoff, new Date("2026-04-08T15:59:59Z")));
assert.equal(managementLinkActive(dropoff, new Date("2026-04-08T16:00:00Z")), false);
assert.match(confirmationMessage(pickup, dropoff, "https://example.test/manage-booking#" + token).body, /Pick-up: Mar 8, 2026 at 6:00 PM PDT\nDrop-off: Mar 9, 2026 by 9:00 AM PDT/);
console.log("Passed customer message templates, business-time-zone/DST timing and capability token expiry.");

assert.match(progressMessage(6, "Alex Smith", dropoff, pickup).body, /specialist, Alex,/);
assert.doesNotMatch(progressMessage(6, "Alex Smith", dropoff, pickup).body, /Smith/);

import { formatUsPhoneNumber, normalizePhoneNumber, isUsPhoneNumber } from "../lib/booking/phone.ts";
import { jobPhotoKind, jobPhotoMaxCount, jobSteps } from "../lib/booking/progress.ts";
for (const raw of ["5551234567", "+1 (555) 123-4567", "1-555-123-4567", "555.123.4567"]) {
  assert.equal(formatUsPhoneNumber(raw), "(555) 123-4567");
}
assert.equal(normalizePhoneNumber("(555) 123-4567"), "+15551234567");
assert.equal(isUsPhoneNumber("+447700900000"), false);
assert.equal(jobPhotoKind(3), null);
assert.equal(jobPhotoKind(5), "cleaning");
assert.equal(jobPhotoKind(7), "dropoff");
assert.equal(jobPhotoMaxCount, 10);
assert.equal(jobSteps[3].label, "Begin Cleaning");
assert.equal(jobSteps[4].label, "Cleaning Completed");
