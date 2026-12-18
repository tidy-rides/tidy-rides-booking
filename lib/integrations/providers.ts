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

function smsProvider() {
  const provider = process.env.SMS_PROVIDER?.trim().toLowerCase() || "twilio";
  if (provider === "quo") {
    const from = process.env.QUO_PHONE_NUMBER_ID?.trim();
    return process.env.QUO_API_KEY?.trim() && from && /^PN\S+$/.test(from) ? "quo" : null;
  }
  if (provider === "twilio" && process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_API_KEY &&
    process.env.TWILIO_API_SECRET && process.env.TWILIO_MESSAGING_SERVICE_SID) return "twilio";
  return null;
}

export function smsEnabled() {
  return smsProvider() !== null;
}

export class DeliveryError extends Error {
  constructor(readonly retryable: boolean, readonly ambiguous = false, readonly status?: number) { super("Notification delivery failed"); }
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
  if (!response.ok) throw new DeliveryError(response.status === 429 || response.status >= 500, false, response.status);
}

export async function sendSms(to: string, body: string) {
  const provider = smsProvider();
  if (!provider) throw new DeliveryError(false);
  const content = body + " Reply STOP to opt out.";
  if (provider === "quo") {
    // A 202 response means accepted for delivery, not necessarily received by the handset.
    // As with Twilio, only retry explicit rate limits; unknown acceptance risks duplicate texts.
    const response = await fetch("https://api.quo.com/messages", {
      method: "POST",
      headers: {
        Authorization: process.env.QUO_API_KEY!.trim(),
        "Content-Type": "application/json",
        "Quo-Api-Version": "2026-03-30",
      },
      body: JSON.stringify({ content, from: process.env.QUO_PHONE_NUMBER_ID!.trim(), to: [to] }),
      signal: AbortSignal.timeout(8000),
      redirect: "error",
    });
    if (response.status !== 202) throw new DeliveryError(response.status === 429, response.status >= 500, response.status);
    return;
  }
  const account = process.env.TWILIO_ACCOUNT_SID;
  const credentials = Buffer.from(process.env.TWILIO_API_KEY + ":" + process.env.TWILIO_API_SECRET).toString("base64");
  const response = await fetch("https://api.twilio.com/2010-04-01/Accounts/" + account + "/Messages.json", {
    method: "POST",
    headers: { Authorization: "Basic " + credentials },
    body: new URLSearchParams({ To: to, Body: content, MessagingServiceSid: process.env.TWILIO_MESSAGING_SERVICE_SID! }),
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new DeliveryError(response.status === 429, response.status >= 500, response.status);
}
