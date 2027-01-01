// US service addresses imply +1 for an otherwise unqualified ten-digit number.
// Preserve explicit international country codes and leave unrecognized input intact
// rather than silently guessing or removing extension digits.
export function normalizePhoneNumber(value: string): string {
  const trimmed = value.trim();
  if (!/^[+\d().\s-]+$/.test(trimmed)) return trimmed;
  const compact = trimmed.replace(/[().\s-]/g, "");
  if (/^\d{10}$/.test(compact)) return "+1" + compact;
  if (/^1\d{10}$/.test(compact)) return "+" + compact;
  if (/^\+[1-9]\d{7,14}$/.test(compact)) return compact;
  return trimmed;
}

export function isSmsPhoneNumber(value: string): boolean {
  return /^\+[1-9]\d{7,14}$/.test(value) &&
    (!value.startsWith("+1") || /^\+1\d{10}$/.test(value));
}

export function formatUsPhoneNumber(value: string): string {
  const trimmed = value.trim();
  if (!/^[+\d().\s-]*$/.test(trimmed)) return value;
  let digits = trimmed.replace(/\D/g, "");
  if (trimmed.startsWith("+") && !trimmed.startsWith("+1")) return value;
  if (digits.length === 11 && digits.startsWith("1")) digits = digits.slice(1);
  if (digits.length > 10) return value;
  if (!digits) return "";
  if (digits.length <= 3) return "(" + digits;
  if (digits.length <= 6) return "(" + digits.slice(0, 3) + ") " + digits.slice(3);
  return "(" + digits.slice(0, 3) + ") " + digits.slice(3, 6) + "-" + digits.slice(6);
}
export const isUsPhoneNumber = (value: string) => /^\+1\d{10}$/.test(value);
