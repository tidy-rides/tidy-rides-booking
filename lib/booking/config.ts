import { appOrigin } from "@/lib/integrations/providers";

export function termsVersionFromUrl(url: string) {
  try { return new URL(url).pathname.match(/\/(?:booking-terms|terms)\/(v[0-9]+)\/?$/)?.[1] ?? null; } catch { return null; }
}

export function bookingPrivacyUrl() {
  const url = process.env.BOOKING_PRIVACY_URL?.trim() || "https://tidy-rides-web.netlify.app/privacy/";
  try { if (new URL(url).protocol === "https:") return url; } catch { /* fallback */ }
  return "https://tidy-rides-web.netlify.app/privacy/";
}

export function bookingConfig() {
  const currency = process.env.BOOKING_CURRENCY;
  const timeZone = process.env.BOOKING_TIME_ZONE;
  const externalTermsUrl = process.env.BOOKING_TERMS_URL?.trim();
  const origin = appOrigin();
  const termsUrl = externalTermsUrl || (origin && origin + "/booking-terms/v3");
  const termsVersion = externalTermsUrl ? process.env.BOOKING_TERMS_VERSION?.trim() || termsVersionFromUrl(externalTermsUrl) : "v3";
  const privacyUrl = bookingPrivacyUrl();
  if (!termsVersion || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(termsVersion)) return null;
  const taxBasisPoints = Number(process.env.BOOKING_TAX_BASIS_POINTS ?? "0");
  if (!Number.isInteger(taxBasisPoints) || taxBasisPoints < 0 || taxBasisPoints > 10000) return null;
  if (!currency || !timeZone || !termsUrl || !/^[A-Z]{3}$/.test(currency)) return null;
  try {
    if (externalTermsUrl && new URL(termsUrl).protocol !== "https:") return null;
    const { maximumFractionDigits } = new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions();
    new Intl.DateTimeFormat("en", { timeZone });
    return { currency, timeZone, termsUrl, termsVersion, privacyUrl, useTermsDialog: !externalTermsUrl, taxBasisPoints, scale: 10 ** (maximumFractionDigits ?? 2) };
  } catch {
    return null;
  }
}
