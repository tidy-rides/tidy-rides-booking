import { Temporal } from "@js-temporal/polyfill";

const zone = () => "America/Los_Angeles";
const local = (date: Date) => Temporal.Instant.fromEpochMilliseconds(date.getTime()).toZonedDateTimeISO(zone());
const asDate = (date: Temporal.ZonedDateTime) => new Date(date.epochMilliseconds);
const hour = (key: string, fallback: number) => {
  const value = Number(process.env[key] ?? fallback);
  return Number.isInteger(value) && value >= 0 && value <= 23 ? value : fallback;
};
export const pickupMorning = (date: Date) => asDate(local(date).with({ hour: hour("BOOKING_MORNING_REMINDER_HOUR", 8), minute: 0, second: 0, millisecond: 0 }));
export const pickupHour = (date: Date) => new Date(date.getTime() - 3600000);
export function reviewAfternoon(completed: Date) {
  let target = local(completed).with({ hour: hour("BOOKING_REVIEW_HOUR", 14), minute: 0, second: 0, millisecond: 0 });
  if (target.epochMilliseconds <= completed.getTime()) target = target.add({ days: 1 });
  return asDate(target);
}
const day = (date: Date) => new Intl.DateTimeFormat("en-US", { timeZone: zone(), dateStyle: "medium" }).format(date);
const time = (date: Date) => new Intl.DateTimeFormat("en-US", { timeZone: zone(), hour: "numeric", minute: "2-digit", timeZoneName: "short" }).format(date);
const signed = (body: string) => body + "\n\n– Tidy Rides";
const specialist = (name?: string | null) => "Your Tidy Rides cleaning specialist" + (name ? ", " + name + "," : "");
const reviewLink = "https://www.google.com/maps/place/Tidy+Rides+LLC/@33.6409466,-118.11072,10z/data=!4m8!3m7!1s0x4ea504ea73004d61:0xa7d79ab09a31aeb9!8m2!3d33.640814!4d-117.7803964!9m1!1b1!16s%2Fg%2F11zz0p_92q";
export function confirmationMessage(start: Date, end: Date, link?: string) {
  return { subject: "You’re officially booked with Tidy Rides!", body: signed(
    "You're officially booked with Tidy Rides! 💙\n\nPick-up: " + day(start) + " at " + time(start) + "\nDrop-off: " + day(end) + " by " + time(end) +
    "\n\nWe look forward to giving your little one's gear a much-needed refresh!" +
    (link ? "\n\nReschedule, cancel or get help: " + link : "")) };
}
export function morningMessage(start: Date) {
  const evening = local(start).hour >= 17;
  return { subject: "It’s cleaning day!", body: signed("It's cleaning day! 🫧 Your Tidy Rides appointment is scheduled for " + (evening ? "this evening at " : "today at ") + time(start) + ". Please have your items removed from your vehicle and ready for pick-up.\n\nWe can't wait to tackle the mess!") };
}
export const hourMessage = (name?: string | null) => ({ subject: "Your pick-up is in about an hour", body: signed("We're almost ready for your Tidy Rides pick-up! " + specialist(name) + " is scheduled to arrive in approximately one hour. Please have your items ready for collection.") });
export function progressMessage(step: number, name: string | null, end: Date, now: Date) {
  switch (step) {
    case 1: return { subject: "We’re on our way!", body: signed("We're on our way! 🚙 " + specialist(name) + " is headed your way to pick up your items.") };
    case 3: {
      const tomorrow = local(now).toPlainDate().add({ days: 1 }).equals(local(end).toPlainDate()) && local(end).hour < 12;
      return { subject: "Your items have been picked up", body: signed("Your items have been picked up! We'll take care of the mess while you enjoy " + (local(now).hour >= 17 ? "your evening" : "your day") + ". " + (end <= now ? "We’ll let you know when your freshly cleaned gear is on its way back." : "Your freshly cleaned gear will be returned " + (tomorrow ? "tomorrow morning by " + time(end) : "on " + day(end) + " by " + time(end)) + ".")) };
    }
    case 6: return { subject: "Your clean gear is on its way!", body: signed((local(now).hour < 12 ? "Good morning! ☀️ " : "") + "Your freshly cleaned gear is on its way back to you! " + specialist(name?.trim().split(/\s+/)[0]) + " will be arriving shortly.") };
    case 7: return { subject: "Your items have been dropped off", body: signed("Fresh, clean & ready for more adventures! ✨ Your items have been dropped off.\n\nThank you for trusting Tidy Rides with your little one's gear!\n\nMade for the Messy Years. 💙") };
    default: return null;
  }
}
export const reviewMessage = () => ({ subject: "How was your Tidy Rides experience?", body: signed("We hope you're loving your freshly cleaned gear! 💙 As a small business, your feedback means so much to us. If you enjoyed your Tidy Rides experience, we'd love a Google review!\n\n" + reviewLink + "\n\nThank you for supporting our small business!") });
