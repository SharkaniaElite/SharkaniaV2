import { WPT_WELCOME_ENDPOINT, WPT_WELCOME_REVIEW_UNTIL, wptWelcomeMarket, wptWelcomeRoute, wptWelcomeArticleEligible } from "../../src/lib/wpt-welcome-banner.ts";
type EdgeRequest = Request & { cf?: { country?: unknown; botManagement?: { verifiedBot?: unknown } } };
type Env = { MARKETING_V2_PUBLIC_ENABLED?: string; MARKETING_V2_CONTEXTUAL_ENABLED?: string; WPT_WELCOME_DISABLED?: string; SUPABASE_URL?: string; SUPABASE_ANON_KEY?: string };
const ORIGIN = "https://sharkania.com";
const BACKEND = "https://nhpjzywfzljtlqaigzed.supabase.co";
const headers = { "Cache-Control": "private, no-store, max-age=0", "X-Robots-Tag": "noindex, nofollow", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "Cross-Origin-Resource-Policy": "same-origin" };
const deny = () => Response.json({ eligible: false }, { status: 404, headers });
/** Fail closed: Cloudflare's trusted country, existing public/contextual
 * runtime flags, explicit adult declaration, expiry and public route.
 * No identity, cookies or third-party tracking, and no V2 ad/asset fallback. */
export async function wptWelcomeAvailability(request: EdgeRequest, env: Env, now: number, transport: typeof fetch = fetch): Promise<Response> {
  const url = new URL(request.url), ua = request.headers.get("user-agent") ?? "";
  if (env.MARKETING_V2_PUBLIC_ENABLED !== "true" || env.MARKETING_V2_CONTEXTUAL_ENABLED !== "true"
    || env.WPT_WELCOME_DISABLED === "true" || !Number.isFinite(now) || now >= WPT_WELCOME_REVIEW_UNTIL
    || request.method !== "GET" || request.body || url.origin !== ORIGIN || url.pathname !== WPT_WELCOME_ENDPOINT
    || url.searchParams.size !== 1 || url.searchParams.getAll("path").length !== 1
    || request.headers.get("x-sharkania-age-declaration") !== "18" || !wptWelcomeMarket(request.cf?.country)
    || request.cf?.botManagement?.verifiedBot === true || !ua || ua.length > 512 || /bot|crawl|spider|headless|phantomjs|curl|wget/i.test(ua)
    || request.headers.has("authorization")
    || (request.headers.has("origin") && request.headers.get("origin") !== ORIGIN)
    || (request.headers.has("sec-fetch-site") && request.headers.get("sec-fetch-site") !== "same-origin")) return deny();
  const path = url.searchParams.get("path") ?? "", route = wptWelcomeRoute(path);
  if (!route) return deny();
  if (route === "article") {
    // Resolve only the public, published article's commercial-exclusivity metadata.
    // Never forward visitor headers, IP, cookies or credentials.
    if (env.SUPABASE_URL?.replace(/\/$/, "") !== BACKEND || !env.SUPABASE_ANON_KEY) return deny();
    const u = new URL(BACKEND + "/rest/v1/blog_posts");
    u.search = new URLSearchParams({ select: "slug,category,published,published_at,tags,custom_banner_mid_src,custom_banner_final_src", slug: "eq." + path.split("/")[2], published: "eq.true", limit: "2" }).toString();
    const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 3000);
    try {
      const res = await transport(u, { method: "GET", headers: { apikey: env.SUPABASE_ANON_KEY, Authorization: "Bearer " + env.SUPABASE_ANON_KEY, Accept: "application/json" }, signal: controller.signal, redirect: "manual" });
      if (res.status !== 200) return deny();
      const rows: unknown = await res.json();
      if (!Array.isArray(rows) || rows.length !== 1 || !wptWelcomeArticleEligible(path, rows[0], now)) return deny();
    } catch { return deny(); }
    finally { clearTimeout(timer); }
  }
  return Response.json({ eligible: true, serverNow: now, expiresAt: Math.min(now + 120000, WPT_WELCOME_REVIEW_UNTIL) }, { headers });
}
export const onRequest = ({ request, env }: { request: EdgeRequest; env: Env }) => wptWelcomeAvailability(request, env, Date.now());
