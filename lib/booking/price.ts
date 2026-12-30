export function taxFor(subtotal: number, basisPoints: number) {
  return Math.round(subtotal * basisPoints / 10_000);
}

export function tipForPercentage(cleaningSubtotal: number, percentage: number) {
  return Math.round(cleaningSubtotal * percentage / 100);
}

export function promoDiscount(subtotal: number, promo?: { kind: "fixed" | "percentage"; value: number } | null) {
  if (!promo) return 0;
  return Math.min(subtotal, promo.kind === "fixed" ? promo.value : Math.round(subtotal * promo.value / 10000));
}

export const maxMoney = 2147483647;
export const maxTip = 100_000;

export function itemTotal(price: number, quantity: number, tiers: readonly { quantity: number; total: number }[]) {
  return tiers.find((tier) => tier.quantity === quantity)?.total ?? price * quantity;
}

// Legacy bookings have no fee snapshot and retain the historical full-total calculation.
export function contractorPayout(job: { total: number; tax: number; discountAmount?: number; transportFee: number | null; tip: number }, rate: number | null) {
  if (rate === null) return null;
  if (job.transportFee === null) return Math.round(job.total * rate / 10000);
  const cleaning = job.total + (job.discountAmount ?? 0) - job.tax - job.transportFee - job.tip;
  return Math.round(cleaning * rate / 10000) + job.transportFee + job.tip;
}

export function minorAmount(value: string, scale: number): number | undefined {
  if (!/^\d+(?:\.\d+)?$/.test(value.trim())) return undefined;
  const amount = Number(value) * scale;
  if (!Number.isFinite(amount) || Math.abs(amount - Math.round(amount)) > 1e-6 || amount > maxMoney) return undefined;
  return Math.round(amount);
}

