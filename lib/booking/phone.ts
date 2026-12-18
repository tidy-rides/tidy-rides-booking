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
