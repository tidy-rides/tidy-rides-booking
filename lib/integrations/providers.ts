export function appOrigin() {
  try {
    const url = new URL(process.env.APP_ORIGIN ?? "");
    if (url.origin === process.env.APP_ORIGIN &&
      (url.protocol === "https:" || (url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname)))) {
      return url.origin;
    }
  } catch { /* Unconfigured */ }
  return null;
}

export function emailEnabled() {
  return Boolean(process.env.RESEND_API_KEY && process.env.EMAIL_FROM);
}

export function smsEnabled() {
  return Boolean(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_API_KEY &&
    process.env.TWILIO_API_SECRET && process.env.TWILIO_MESSAGING_SERVICE_SID);
}

export class DeliveryError extends Error {
  constructor(readonly retryable: boolean, readonly ambiguous = false) { super("Notification delivery failed"); }
}

export async function sendEmail(to: string, subject: string, text: string, key: string, attachment?: { filename: string; content: string }) {
  if (!emailEnabled()) throw new DeliveryError(false);
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + process.env.RESEND_API_KEY,
      "Content-Type": "application/json",
      "Idempotency-Key": key,
    },
    body: JSON.stringify({ from: process.env.EMAIL_FROM, to: [to], subject, text, ...(attachment ? { attachments: [attachment] } : {}) }),
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new DeliveryError(response.status === 429 || response.status >= 500);
}

export async function sendSms(to: string, body: string) {
  if (!smsEnabled()) throw new DeliveryError(false);
  const account = process.env.TWILIO_ACCOUNT_SID;
  const credentials = Buffer.from(process.env.TWILIO_API_KEY + ":" + process.env.TWILIO_API_SECRET).toString("base64");
  const response = await fetch("https://api.twilio.com/2010-04-01/Accounts/" + account + "/Messages.json", {
    method: "POST",
    headers: { Authorization: "Basic " + credentials },
    body: new URLSearchParams({ To: to, Body: body, MessagingServiceSid: process.env.TWILIO_MESSAGING_SERVICE_SID! }),
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new DeliveryError(response.status === 429, response.status >= 500);
}
