import { createHash, randomBytes } from "node:crypto";
export const newManagementToken = () => randomBytes(32).toString("base64url");
export const managementDigest = (token: string) => createHash("sha256").update(token).digest("hex");
export const validManagementToken = (token: string) => /^[A-Za-z0-9_-]{43}$/.test(token);
// The link remains usable after a reschedule, and for 30 days after the current return time.
export const managementLinkActive = (end: Date, now = new Date()) => end.getTime() + 30 * 86400000 > now.getTime();
