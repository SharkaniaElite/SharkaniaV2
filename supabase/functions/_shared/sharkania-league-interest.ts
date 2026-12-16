export const INTEREST_SEASON = "2027-01";
export const PUBLIC_THRESHOLD = 20;
// 2 January, 21:00 Chile (UTC-3); one day before first tournament.
export const CLOSES_AT = Date.parse("2027-01-03T00:00:00Z");
export const CONSENT_VERSION = "jan-2027-reminder-v1";
export function visibleInterest(count: number | null): number | null {
  return typeof count === "number" && Number.isSafeInteger(count) && count >= PUBLIC_THRESHOLD ? count : null;
}
export function normalizePhone(input: unknown): string | null {
  if (typeof input !== "string" || input.length > 40) return null;
  const phone = input.trim().replace(/[\s().-]/g, "");
  return /^\+[1-9][0-9]{7,14}$/.test(phone) ? phone : null;
}
export function parseInterest(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const body = input as Record<string, unknown>;
  const phone = normalizePhone(body.phone);
  const nickname = typeof body.nickname === "string" ? body.nickname.trim() : "";
  if (!phone || body.consent !== true || body.consentVersion !== CONSENT_VERSION ||
      (body.nickname !== undefined && typeof body.nickname !== "string") ||
      nickname.length > 40 || Array.from(nickname).some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127) ||
      typeof body.token !== "string" || body.token.length < 1 || body.token.length > 2048) return null;
  return { phone, nickname: nickname || null, token: body.token };
}
