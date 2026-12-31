/** Exact creatives supplied and confirmed by the publisher on 29 Dec 2026.
 * Separate, static WPT welcome placement. Never a fallback for Marketing V2.
 * This module contains no visitor identity, tracking events or consent writes. */
export const WPT_WELCOME_ENDPOINT = "/api/wpt-welcome-banner";
export const WPT_WELCOME_REVIEW_UNTIL = Date.parse("2027-02-01T02:59:59Z");
export const WPT_WELCOME_HREF = "https://tracking.wptpartners.com/visit/?bta=35660&nci=13413";
const base = "https://nhpjzywfzljtlqaigzed.supabase.co/storage/v1/object/public/blog_images/banners/";
export const WPT_WELCOME_ASSETS = {
  horizontal: { src: base + "WPT_Global_banner_horizontal_1568x404.webp", width: 1568, height: 404 },
  vertical: { src: base + "wpt_global_banner_welcome_vertical_1080x1920.webp", width: 1080, height: 1920 },
} as const;
export type WptWelcomeFormat = keyof typeof WPT_WELCOME_ASSETS;
const MARKETS = new Set(["BO","CL","DO","EC","GT","GY","HN","PY","SV","UY","ZA"]);
const PUBLIC_DIRECTORIES = new Set([
  "/", "/ranking", "/calendar", "/clubs", "/leagues", "/compare", "/shop",
  "/sistema-elo", "/tutorial-csv", "/tools", "/tools/arbol-de-decisiones",
  "/academia", "/glosario", "/promociones", "/noticias", "/blog", "/tv",
]);
const EXCLUSIVE_SLUGS = new Set(["liga-sharkania-noviembre-2026-fechas-puntos-premios-ignition","bases-oficiales-liga-sharkania-noviembre-2026"]);
export function wptWelcomeMarket(country: unknown): boolean {
  return typeof country === "string" && MARKETS.has(country);
}
export function wptWelcomeRoute(path: string): "general" | "article" | null {
  if (PUBLIC_DIRECTORIES.has(path)) return "general";
  const match = /^\/(?:noticias|blog)\/([a-z0-9]+(?:-[a-z0-9]+)*)$/.exec(path);
  return match?.[1] && !EXCLUSIVE_SLUGS.has(match[1]) ? "article" : null;
}
export function wptWelcomeArticleEligible(path: string, row: unknown, now: number): boolean {
  if (wptWelcomeRoute(path) !== "article" || !row || typeof row !== "object") return false;
  const p = row as Record<string, unknown>;
  if (typeof p.slug !== "string" || typeof p.category !== "string" || p.category === "Promociones"
    || p.published !== true || typeof p.published_at !== "string" || !Number.isFinite(Date.parse(p.published_at))
    || Date.parse(p.published_at) > now || p.custom_banner_mid_src || p.custom_banner_final_src
    || (p.tags !== null && !Array.isArray(p.tags))) return false;
  if (Array.isArray(p.tags) && p.tags.some(t => typeof t !== "string" || t.toLowerCase().startsWith("partner:"))) return false;
  const section = p.category === "Noticias" ? "noticias" : "blog";
  return path === "/" + section + "/" + p.slug;
}

/** First-party January 2027 creative, supplied by the owner on 31 Dec 2026.
 * Replaces the horizontal slot only; the existing reviewed availability is a
 * conservative boundary, not authorization for the league in new markets. */
export const LEAGUE_HEADER_ASSET = { src: base + "sharkania_league_banner.webp", width: 1568, height: 404 } as const;
export const LEAGUE_HEADER_HREF = "/sharkania-league";
