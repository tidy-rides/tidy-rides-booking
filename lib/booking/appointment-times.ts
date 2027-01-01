import { Temporal } from "@js-temporal/polyfill";

// Slot ends are for pickup capacity only. Return delivery is at 9 AM on the
// next business-local calendar date, not a fixed number of elapsed hours.
export function dropoffAt(pickup: Date, zone = "America/Los_Angeles"): Date {
  const nextDay = Temporal.Instant.fromEpochMilliseconds(pickup.getTime())
    .toZonedDateTimeISO(zone).toPlainDate().add({ days: 1 });
  return new Date(nextDay.toPlainDateTime({ hour: 9 }).toZonedDateTime(zone).epochMilliseconds);
}

export function appointmentTimeLabel(value: Date, zone = "America/Los_Angeles") {
  return new Intl.DateTimeFormat("en-US", { timeZone: zone, year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" }).format(value);
}

export function appointmentScheduleLabel(pickup: Date, zone = "America/Los_Angeles") {
  return "Pick-up: " + appointmentTimeLabel(pickup, zone) + "\nDrop-off by: " + appointmentTimeLabel(dropoffAt(pickup, zone), zone);
}
