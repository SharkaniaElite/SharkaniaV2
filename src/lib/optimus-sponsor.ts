/** Educational league sponsor, separate from the operator advertising inventory.
 * No user targeting, consent mutation, impressions, or affiliate-campaign fallback.
 * Cover known public pages, not arbitrary catch-all / private or partner-exclusive routes. */
const PUBLIC_PAGES = new Set([
  "/", "/ranking", "/calendar", "/clubs", "/leagues", "/compare", "/shop",
  "/sistema-elo", "/tutorial-csv", "/tools", "/tools/arbol-de-decisiones",
  "/academia", "/glosario", "/promociones", "/noticias", "/blog", "/tv",
]);
const PUBLIC_DETAIL = /^\/(?:ranking|clubs|leagues|tournament|glosario|tv)\/[^/]+$/;
const PUBLIC_ACADEMY = /^\/academia\/[^/]+(?:\/[^/]+)?$/;
export function isOptimusGeneralPage(pathname: string): boolean {
  if (!pathname.startsWith("/") || /[?#\\]/.test(pathname)) return false;
  const path = pathname.replace(/\/+$/, "") || "/";
  if (path.includes("//")) return false;
  return PUBLIC_PAGES.has(path) || PUBLIC_DETAIL.test(path) || PUBLIC_ACADEMY.test(path);
}

export function isOptimusArticleEligible({
  ready, category, exclusive, tags,
}: { ready: boolean; category: string; exclusive: boolean; tags?: readonly string[] | null }): boolean {
  return ready && category !== "Promociones" && !exclusive
    && !tags?.some(tag => tag.toLowerCase().startsWith("partner:"));
}

export type OptimusBannerFormat = "horizontal" | "vertical";

const ASSET_BASE = "https://nhpjzywfzljtlqaigzed.supabase.co/storage/v1/object/public/blog_images/banners/";
const DESTINATION = "https://optimuspoker.com/es";
export const OPTIMUS_BANNERS = {
  horizontal: { src: ASSET_BASE + "optimus_poker_banner_horizontal.webp", width: 1568, height: 404 },
  vertical: { src: ASSET_BASE + "optimus_poker_banner_vertical.webp", width: 600, height: 1200 },
} as const;

export function optimusBannerHref(format: OptimusBannerFormat): string {
  return `${DESTINATION}?utm_source=sharkania&utm_medium=sponsor&utm_campaign=collab&utm_content=banner_${format}_web`;
}
