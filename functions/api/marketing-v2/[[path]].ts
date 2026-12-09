/**
 * Phase 6: real Pages Functions boundary, administrative read-only increment.
 * No service role, public activation, uploads, commercial links or telemetry.
 * Deliberately separate from the loopback QA gateway. All public paths fail closed in onRequest.
 */
type Env = { MARKETING_V2_ADMIN_READ_ENABLED?: string; MARKETING_V2_PUBLIC_ENABLED?:string; MARKETING_V2_PUBLIC_RELAY_SECRET_HEX?:string; SUPABASE_URL?: string; SUPABASE_ANON_KEY?: string };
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


/** Isolated server-side seam only: production onRequest never supplies this capability.
 * A browser flag, URL, JWT claim or environment flag cannot construct a runtime.
 * Page DTO intentionally has no active commercial destinations, source URLs or telemetry.
 */
type PublicRuntime<H> = {
  mode: "isolated" | "publisher";
  enabled: () => boolean;
  resolveSession: (jwt: string, signal: AbortSignal) => Promise<H | null>;
  page: (path: string, device: "desktop" | "mobile", handle: H, signal: AbortSignal) => Promise<{
    pieces: readonly { placement: string; campaignId: string; partnerId: string; creativeId: string;
      title: string; disclosure: string; commercial?:{destinationUrl:string;sourceUrl:string;description:string;customText:string;customCode:string}; image: { width: number; height: number; alt: string } }[];
    validUntil: string | null; legacyFallback: false;
  }>;
  asset: (path: string, device: "desktop" | "mobile", handle: H, id: string, signal: AbortSignal) => Promise<{
    bytes: Uint8Array; mime: string;
  } | null>;
};
const PUBLIC_PAGE = "/api/marketing-v2/page";
const PUBLIC_ASSET = "/api/marketing-v2/asset/";
const publicPath = (path: string) => path === PUBLIC_PAGE || path.startsWith(PUBLIC_ASSET);
const publicHeaders = { ...headers, vary: "Authorization", "cross-origin-resource-policy": "same-origin" };
const publicDenied = () => new Response(JSON.stringify({error:"not_available"}), {status:404,headers:publicHeaders});
const idPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const safeText = (value: unknown, max: number): value is string => typeof value === "string" && value.trim().length > 0 && value.length <= max;
export async function handleProtectedPublicRequest<H>(request: Request, runtime?: PublicRuntime<H>): Promise<Response> {
  // Default OFF precedes parsing credentials or invoking any provider.
  if (!runtime || (runtime.mode !== "isolated" && runtime.mode !== "publisher")) return publicDenied();
  const u = new URL(request.url), start = Date.now(), deadline = start + 15000;
  const origin = request.headers.get("origin"), site = request.headers.get("sec-fetch-site");
  if (u.origin !== ORIGIN || u.username || u.password || u.hash || request.url.length > 1800 ||
      request.method !== "GET" || !publicPath(u.pathname) || request.body !== null ||
      request.headers.has("transfer-encoding") || (request.headers.has("content-length") && request.headers.get("content-length") !== "0") ||
      (origin !== null && origin !== ORIGIN) || (site !== null && site !== "same-origin")) return publicDenied();
  const id = u.pathname === PUBLIC_PAGE ? null : u.pathname.slice(PUBLIC_ASSET.length);
  if (id !== null && !idPattern.test(id)) return publicDenied();
  const keys = [...u.searchParams.keys()];
  const path = u.searchParams.get("path"), device = u.searchParams.get("device");
  if (keys.length !== 2 || u.searchParams.getAll("path").length !== 1 || u.searchParams.getAll("device").length !== 1 ||
      !path || path.length > 512 || !/^\/(?:[a-z0-9-]+(?:\/[a-z0-9-]+)*)?$/.test(path) ||
      (device !== "desktop" && device !== "mobile")) return publicDenied();
  const auth = request.headers.get("authorization") || "";
  if (auth.length > 8192 || !/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(auth)) return publicDenied();
  const controller = new AbortController();
  const signal = AbortSignal.any([request.signal,controller.signal]);
  const timer = setTimeout(() => controller.abort(),15000);
  let onAbort: (()=>void) | undefined;
  const current = () => !signal.aborted && Date.now() >= start && Date.now() < deadline && runtime.enabled() === true;
  try {
    if (!current()) return publicDenied();
    const aborted = new Promise<Response>(resolve => {
      onAbort = () => resolve(publicDenied());
      signal.addEventListener("abort",onAbort,{once:true});
      if (signal.aborted) onAbort();
    });
    const work = async (): Promise<Response> => {
      if (!current()) return publicDenied();
      const handle = await runtime.resolveSession(auth.slice(7),signal);
      if (handle === null || !current()) return publicDenied();
      if (id !== null) {
        const asset = await runtime.asset(path,device,handle,id,signal);
        if (!asset || !current() || asset.mime !== "image/png" || !(asset.bytes instanceof Uint8Array) ||
            asset.bytes.byteLength < 1 || asset.bytes.byteLength > 2097152) return publicDenied();
        return new Response(new Uint8Array(asset.bytes).buffer,{headers:{...publicHeaders,"content-type":"image/png","content-length":String(asset.bytes.byteLength)}});
      }
      const page = await runtime.page(path,device,handle,signal);
      const end = Math.min(Date.parse(page.validUntil || ""),deadline);
      if (!current() || !Number.isFinite(end) || end <= Date.now() || page.legacyFallback !== false ||
          !Array.isArray(page.pieces) || page.pieces.length < 1 || page.pieces.length > 12) return publicDenied();
      const seen = new Set<string>();
      const pieces = [];
      for (const p of page.pieces) {
        if (!idPattern.test(p.campaignId) || !idPattern.test(p.partnerId) || !idPattern.test(p.creativeId) ||
            seen.has(p.creativeId) || !/^[a-z_]{1,80}$/.test(p.placement) ||
            !safeText(p.title,300) || !safeText(p.disclosure,1000) || !safeText(p.image?.alt,500) ||
            !Number.isInteger(p.image.width) || !Number.isInteger(p.image.height) ||
            p.image.width < 1 || p.image.width > 970 || p.image.height < 1 || p.image.height > 405) return publicDenied();
        let commercial:typeof p.commercial;
        if(runtime.mode==="publisher"){
          const c=p.commercial;
          const https=(v:unknown)=>{try{if(typeof v!=="string"||v.length>2000||!/^https:\/\//.test(v)||/[\s\\]/.test(v))return false;const u=new URL(v);return u.protocol==="https:"&&!u.username&&!u.password&&!u.port;}catch{return false;}};
          if(!c||!https(c.destinationUrl)||!https(c.sourceUrl)||typeof c.description!=="string"||c.description.length>4000||typeof c.customText!=="string"||c.customText.length>500||typeof c.customCode!=="string"||c.customCode.length>120)return publicDenied();
          commercial={destinationUrl:c.destinationUrl,sourceUrl:c.sourceUrl,description:c.description,customText:c.customText,customCode:c.customCode};
        }
        seen.add(p.creativeId);
        pieces.push({placement:p.placement,campaignId:p.campaignId,partnerId:p.partnerId,creativeId:p.creativeId,
          title:p.title,disclosure:p.disclosure,...(commercial?{commercial}:{}),image:{src:PUBLIC_ASSET+p.creativeId+"?"+new URLSearchParams({path,device}),width:p.image.width,height:p.image.height,alt:p.image.alt}});
      }
      if (!current() || end <= Date.now()) return publicDenied();
      return new Response(JSON.stringify({pieces,validUntil:new Date(end).toISOString(),legacyFallback:false,cacheControl:"private, no-store, max-age=0"}),{headers:publicHeaders});
    };
    return await Promise.race([work().catch(publicDenied),aborted]);
  } catch { return publicDenied(); }
  finally { if (onAbort) signal.removeEventListener("abort",onAbort); clearTimeout(timer);controller.abort(); }
}

export async function handleMarketingV2Request<H = never>({request, env}: Context, transport: typeof fetch = fetch, isolatedPublicRuntime?: PublicRuntime<H>): Promise<Response> {
  const url = new URL(request.url);
  if (publicPath(url.pathname)) {
    if(isolatedPublicRuntime)return handleProtectedPublicRequest(request,isolatedPublicRuntime);
    if(env.MARKETING_V2_PUBLIC_ENABLED!=="true")return publicDenied();
    try{
      const {createPublisherRelay}=await import("./publisher-relay");
      return handleProtectedPublicRequest(request,createPublisherRelay(request,env,transport));
    }catch{return publicDenied();}
  }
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
