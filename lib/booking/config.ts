import { appOrigin } from "@/lib/integrations/providers";

export function bookingConfig() {
  const currency = process.env.BOOKING_CURRENCY;
  const timeZone = process.env.BOOKING_TIME_ZONE;
  const externalTermsUrl = process.env.BOOKING_TERMS_URL?.trim();
  const origin = appOrigin();
  const termsUrl = externalTermsUrl || (origin && origin + "/booking-terms/v2");
  const taxBasisPoints = Number(process.env.BOOKING_TAX_BASIS_POINTS ?? "0");
  if (!Number.isInteger(taxBasisPoints) || taxBasisPoints < 0 || taxBasisPoints > 10000) return null;
  if (!currency || !timeZone || !termsUrl || !/^[A-Z]{3}$/.test(currency)) return null;
  try {
    if (externalTermsUrl && new URL(termsUrl).protocol !== "https:") return null;
    const { maximumFractionDigits } = new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions();
    new Intl.DateTimeFormat("en", { timeZone });
    return { currency, timeZone, termsUrl, useTermsDialog: !externalTermsUrl, taxBasisPoints, scale: 10 ** (maximumFractionDigits ?? 2) };
  } catch {
    return null;
  }
}
