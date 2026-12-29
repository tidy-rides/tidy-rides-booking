export const calendarDateTime = (value: Date) => value.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");

export function appointmentIcs(id: string, startsAt: Date, endsAt: Date, dropoff: Date, now = new Date()) {
  // Keep customer contact information out of personal calendar exports.
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Tidy Rides//Assigned job//EN",
    "CALSCALE:GREGORIAN", "METHOD:PUBLISH", "BEGIN:VEVENT", "UID:" + id + "@tidyridesco.com",
    "DTSTAMP:" + calendarDateTime(now), "DTSTART:" + calendarDateTime(startsAt), "DTEND:" + calendarDateTime(endsAt),
    "SUMMARY:Tidy Rides pickup", "DESCRIPTION:View the assigned job in the Tidy Rides employee portal.",
    "END:VEVENT", "BEGIN:VEVENT", "UID:" + id + "-dropoff@tidyridesco.com",
    "DTSTAMP:" + calendarDateTime(now), "DTSTART:" + calendarDateTime(dropoff),
    "SUMMARY:Tidy Rides drop-off", "DESCRIPTION:View the assigned job in the Tidy Rides employee portal.",
    "END:VEVENT", "END:VCALENDAR", ""].join("\r\n");
}
