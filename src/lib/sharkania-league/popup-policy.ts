/** First-party, time-limited notice for the January 2027 league.
 * All instants are UTC; Santiago is UTC-3 on these dates.
 * No partner campaigns, tracking, or personal data. */
export const LEAGUE_POPUP_ENABLED = true;
export const LEAGUE_POPUP_DESTINATION = "/sharkania-league";
export const LEAGUE_POPUP_ENDPOINT = "/api/sharkania-league-popup";
export const LEAGUE_POPUP_DELAY_MS = 12_000;
export const LEAGUE_POPUP_COOLDOWN_MS = 86_400_000;
export const LEAGUE_POPUP_STORAGE_KEY = "sharkania_league_jan2027_popup_last_shown";
export const LEAGUE_POPUP_START = Date.parse("2026-12-16T00:00:00Z");
export const LEAGUE_POPUP_END = Date.parse("2027-01-11T00:30:00Z");
const REGISTRATION_MS = 30 * 60_000;
const DATES = [
  {number:1, start:Date.parse("2027-01-04T00:00:00Z"), day:"domingo 3 de enero"},
  {number:2, start:Date.parse("2027-01-05T00:00:00Z"), day:"lunes 4 de enero"},
  {number:3, start:Date.parse("2027-01-11T00:00:00Z"), day:"domingo 10 de enero"},
] as const;
const LIST_ROUTES = new Set(["/", "/ranking", "/calendar", "/clubs", "/leagues", "/noticias", "/blog"]);
/** No private pages, promotion directories, sponsored articles/club details, or the league itself. */
export function isLeaguePopupRoute(path: string): boolean {
  return LIST_ROUTES.has(path) || /^\/ranking\/[a-z0-9]+(?:-[a-z0-9]+)*$/.test(path);
}
export function isLeaguePopupWindow(now: number): boolean {
  return LEAGUE_POPUP_ENABLED && Number.isFinite(now) && now >= LEAGUE_POPUP_START && now < LEAGUE_POPUP_END;
}
export function isLeaguePopupMarket(country: unknown, now: number): boolean {
  // Use only trusted same-site Cloudflare metadata, never a user-supplied country or IP.
  return country === "CL" && isLeaguePopupWindow(now);
}
export function leaguePopupDate(now: number): {text:string; nextChangeAt:number} | null {
  if (!isLeaguePopupWindow(now)) return null;
  for (const date of DATES) {
    if (now < date.start) {
      const prefix = date.number === 1 ? "Comienza el" : "Próxima fecha:";
      return {text: `${prefix} ${date.day} · 21:00 Chile · ClubGG`, nextChangeAt:date.start};
    }
    if (now < date.start + REGISTRATION_MS) {
      return {text:`Fecha ${date.number} en curso · Registro tardío hasta las 21:30 Chile · ClubGG`,nextChangeAt:date.start + REGISTRATION_MS};
    }
  }
  return null;
}
export function cooldownAllows(lastShown: string | null, now: number): boolean {
  if (!Number.isFinite(now)) return false;
  if (lastShown === null) return true;
  if (!/^\d+$/.test(lastShown)) return false;
  const timestamp = Number(lastShown);
  return Number.isSafeInteger(timestamp) && now - timestamp >= LEAGUE_POPUP_COOLDOWN_MS;
}
