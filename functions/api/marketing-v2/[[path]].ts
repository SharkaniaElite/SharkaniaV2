/**
 * Phase 6: real Pages Functions boundary, administrative read-only increment.
 * No service role, public projection, uploads, commercial links or telemetry.
 * Deliberately separate from the loopback QA gateway. All public paths fail closed.
 */
type Env = { MARKETING_V2_ADMIN_READ_ENABLED?: string; SUPABASE_URL?: string; SUPABASE_ANON_KEY?: string };
type Context = { request: Request; env: Env };
const ORIGIN = "https://sharkania.com";
const BASE = "https://nhpjzywfzljtlqaigzed.supabase.co";
const ADMIN = "/api/marketing-v2/admin/status";
const states = ["draft", "paused", "archived", "approved"] as const;
const headers = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "private, no-store, max-age=0",
  "x-content-type-options": "nosniff",
  "x-robots-tag": "noindex, nofollow",
  "referrer-policy": "no-referrer",
};
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers });
const denied = () => json({ error: "not_available" }, 404);
const unavailable = () => json({ error: "unavailable" }, 503);
const unauthorized = () => json({ error: "not_authorized" }, 403);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function handleMarketingV2Request({request, env}: Context, transport: typeof fetch = fetch): Promise<Response> {
  const url = new URL(request.url);
  // Never activate on previews, aliases, unknown routes or methods, even with a flag.
  if (url.origin !== ORIGIN || url.pathname !== ADMIN || url.search ||
      request.method !== "GET" || env.MARKETING_V2_ADMIN_READ_ENABLED !== "true") return denied();
  const origin = request.headers.get("origin"), site = request.headers.get("sec-fetch-site");
  if ((origin !== null && origin !== ORIGIN) || (site !== null && site !== "same-origin")) return denied();
  const authorization = request.headers.get("authorization") || "";
  if (authorization.length > 8192 || !/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(authorization)) return unauthorized();
  // Reuse the existing project binding; no host, path, key or role is taken from a browser payload.
  const key = env.SUPABASE_ANON_KEY;
  if ((env.SUPABASE_URL || "").replace(/\/$/, "") !== BASE || !key || key.length > 8192) return unavailable();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  const apiHeaders = { apikey: key, authorization, accept: "application/json", "cache-control": "no-store" };
  const api = (path: string, init: RequestInit = {}) => transport(BASE + path, {
    ...init, headers: { ...apiHeaders, ...init.headers }, signal: controller.signal, redirect: "error",
  });
  async function admin(): Promise<boolean> {
    const res = await api("/rest/v1/rpc/is_super_admin", { method: "POST", headers: {"content-type":"application/json"}, body: "{}" });
    return res.ok && await res.json() === true;
  }
  try {
    const auth = await api("/auth/v1/user");
    if (!auth.ok) return unauthorized();
    const user: unknown = await auth.json();
    if (!user || typeof user !== "object" || !("id" in user) || typeof user.id !== "string" ||
        !uuid.test(user.id) || ("is_anonymous" in user && user.is_anonymous === true)) return unauthorized();
    if (!(await admin())) return unauthorized();
    // HEAD count only: no campaign titles, destination URLs, account identifiers or assets in the response.
    const entries = await Promise.all(states.map(async status => {
      const response = await api("/rest/v1/marketing_campaigns?select=id&status=eq." + status + "&limit=1", {
        method: "HEAD", headers: { prefer: "count=exact" },
      });
      const match = /^(?:\*|\d+-\d+)\/(\d+)$/.exec(response.headers.get("content-range") || "");
      const count = match ? Number(match[1]) : NaN;
      if (!response.ok || !Number.isSafeInteger(count) || count < 0) throw new Error("count_unavailable");
      return [status, count] as const;
    }));
    if (controller.signal.aborted) return unavailable();
    // Current role, not user_metadata or a role cached in the frontend.
    if (!(await admin())) return unauthorized();
    if (controller.signal.aborted) return unavailable();
    return json({ mode: "read-only", publicTransport: "disabled", counts: Object.fromEntries(entries) });
  } catch {
    return unavailable();
  } finally {
    clearTimeout(timer);
  }
}
export const onRequest = (context: Context) => handleMarketingV2Request(context);
