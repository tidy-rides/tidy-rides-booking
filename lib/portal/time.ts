import { Temporal } from "@js-temporal/polyfill";

export function businessTime(value: string) {
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(value)) {
    const local = Temporal.PlainDateTime.from(value);
    return new Date(local.toZonedDateTime("America/Los_Angeles", { disambiguation: "reject" }).epochMilliseconds);
  }
  return new Date(Temporal.Instant.from(value).epochMilliseconds);
}
