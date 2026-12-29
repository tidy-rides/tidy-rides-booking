import { Temporal } from "@js-temporal/polyfill";

// Slot ends are for pickup capacity only. Return delivery is at 9 AM on the
// next business-local calendar date, not a fixed number of elapsed hours.
export function dropoffAt(pickup: Date, zone = process.env.BOOKING_TIME_ZONE || "UTC"): Date {
  const nextDay = Temporal.Instant.fromEpochMilliseconds(pickup.getTime())
    .toZonedDateTimeISO(zone).toPlainDate().add({ days: 1 });
  return new Date(nextDay.toPlainDateTime({ hour: 9 }).toZonedDateTime(zone).epochMilliseconds);
}

export function appointmentTimeLabel(value: Date, zone = process.env.BOOKING_TIME_ZONE || "UTC") {
  return new Intl.DateTimeFormat("en-US", { timeZone: zone, dateStyle: "medium", timeStyle: "short" }).format(value);
}

export function appointmentScheduleLabel(pickup: Date, zone = process.env.BOOKING_TIME_ZONE || "UTC") {
  return "Pick-up: " + appointmentTimeLabel(pickup, zone) + "\nDrop-off: " + appointmentTimeLabel(dropoffAt(pickup, zone), zone);
}
