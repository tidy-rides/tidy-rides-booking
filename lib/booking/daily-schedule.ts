import { Temporal } from "@js-temporal/polyfill";

export const hours = Array.from({ length: 14 }, (_, index) => index + 7);
export function hoursFromMask(mask: number) {
  return hours.filter((hour) => (mask & (1 << (hour - 7))) !== 0);
}
export function maskFromHours(selected: number[]) {
  return selected.reduce((mask, hour) => mask | (1 << (hour - 7)), 0);
}
export function hourLabel(hour: number) {
  const format = (h: number) => (h % 12 || 12) + " " + (h < 12 ? "AM" : "PM");
  return format(hour) + " – " + format(hour + 1);
}
export function hourlyWindow(day: string, hour: number, zone: string) {
  const date = Temporal.PlainDate.from(day);
  const instant = (h: number) => new Date(date.toPlainDateTime({ hour: h }).toZonedDateTime(zone).epochMilliseconds);
  return { startsAt: instant(hour), endsAt: instant(hour + 1) };
}
