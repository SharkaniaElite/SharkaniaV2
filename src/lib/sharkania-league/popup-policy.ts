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
const PUBLIC_ROOTS = new Set([
  "ranking", "calendar", "clubs", "leagues", "compare", "shop", "sistema-elo",
  "tutorial-csv", "tools", "academia", "como-jugar-en-clubgg", "promociones",
  "ignition", "tutorial-ignition", "tutorial-ignition-deposit", "tutorial-coinpoker",
  "noticias", "blog", "mindev", "fullnuts", "tv", "live", "liga-austral-bases",
  "terms", "privacy", "glosario",
]);
const NON_PUBLIC_ROOTS = new Set([
  "sharkania-league", "admin", "dashboard", "login", "register", "welcome",
  "forgot-password", "update-password", "api", "auth", "account", "checkout",
]);
const PRIVATE_TOOLS = new Set(["quiz", "calculadora-icm", "simulador-elo", "calculadora-banca", "replayer"]);
/** Own popup on every public App route, including the editorial catch-all
 * and partner campaign pages. Keep the destination and private flows excluded.
 * Normalize the same path variations React Router can match. */
export function isLeaguePopupRoute(path: string): boolean {
  if (typeof path !== "string" || !path.startsWith("/") || /[?#\\]/.test(path)) return false;
  const normalized = path.replace(/\/+$/, "");
  if (normalized === "") return path === "/";
  let parts: string[];
  try {
    parts = normalized.slice(1).split("/").map(segment => decodeURIComponent(segment).toLowerCase());
  } catch { return false; }
  if (parts.some(segment => !segment || segment === "." || segment === ".." || /[\/\\?#\u0000-\u001f]/.test(segment))) return false;
  const [root, second] = parts;
  if (!root || NON_PUBLIC_ROOTS.has(root) || (root === "tools" && second !== undefined && PRIVATE_TOOLS.has(second))) return false;
  if (parts.length === 1) return PUBLIC_ROOTS.has(root);
  if (parts.length === 2) return true; // App's public /:category/:slug route.
  return parts.length === 3 && root === "academia"; // Public lesson route.
}
export function isLeaguePopupWindow(now: number): boolean {
  return LEAGUE_POPUP_ENABLED && Number.isFinite(now) && now >= LEAGUE_POPUP_START && now < LEAGUE_POPUP_END;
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
