/**
 * Phase 6: real Pages Functions boundary, administrative read-only increment.
 * No service role, public activation, uploads, commercial links or telemetry.
 * Deliberately separate from the loopback QA gateway. All public paths fail closed in onRequest.
 */
type Env = { MARKETING_V2_ADMIN_READ_ENABLED?: string; MARKETING_V2_CONTEXTUAL_ENABLED?: string; MARKETING_V2_GUEST_MEASUREMENT_ENABLED?: string; MARKETING_V2_PUBLIC_ENABLED?:string; MARKETING_V2_PUBLIC_RELAY_SECRET_HEX?:string; SUPABASE_URL?: string; SUPABASE_ANON_KEY?: string };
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
type PublicEvent="partner_promotion_impression"|"partner_promotion_click"|"partner_promotion_terms_click";
type PublicRuntime<H> = {
  mode: "isolated" | "publisher";
  contextual?: true;
  guestMeasurement?: boolean;
  grantGuest?: (path:string,device:"desktop"|"mobile",handle:H,id:string,scope:string,version:string,noticeSha256:string,signal:AbortSignal)=>Promise<unknown>;
  withdrawGuest?: (path:string,device:"desktop"|"mobile",handle:H,id:string,capability:string,signal:AbortSignal)=>Promise<boolean>;
  enabled: () => boolean;
  resolveSession: (jwt: string, signal: AbortSignal) => Promise<H | null>;
  page: (path: string, device: "desktop" | "mobile", handle: H, signal: AbortSignal) => Promise<{
    pieces: readonly { placement: string; campaignId: string; partnerId: string; creativeId: string;
      title: string; disclosure: string; commercial?:{destinationUrl:string;sourceUrl:string;description:string;customText:string;customCode:string}; measurement?:{capability:string;expiresAt:string}; image: { width: number; height: number; alt: string } }[];
    validUntil: string | null; legacyFallback: false;
  }>;
  event?: (path:string,device:"desktop"|"mobile",handle:H,id:string,capability:string,event:PublicEvent,signal:AbortSignal)=>Promise<boolean>;
  asset: (path: string, device: "desktop" | "mobile", handle: H, id: string, signal: AbortSignal, digest?:string) => Promise<{
    bytes?: Uint8Array; unchanged?:string; mime: string;
  } | null>;
};
const PUBLIC_PAGE = "/api/marketing-v2/page";
const PUBLIC_ASSET = "/api/marketing-v2/asset/";
const PUBLIC_EVENT="/api/marketing-v2/event/";
const publicPath = (path: string) => path === PUBLIC_PAGE || path.startsWith(PUBLIC_ASSET)||path.startsWith(PUBLIC_EVENT);
const publicHeaders = { ...headers, vary: "Authorization, X-Sharkania-Contextual, X-Sharkania-Age-Declaration, X-Sharkania-Asset-Sha256, X-Sharkania-Renewal", "cross-origin-resource-policy": "same-origin" };
const publicDenied = () => new Response(JSON.stringify({error:"not_available"}), {status:404,headers:publicHeaders});
const idPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const safeText = (value: unknown, max: number): value is string => typeof value === "string" && value.trim().length > 0 && value.length <= max;
export async function handleProtectedPublicRequest<H>(request: Request, runtime?: PublicRuntime<H>): Promise<Response> {
  // Default OFF precedes parsing credentials or invoking any provider.
  if (!runtime || (runtime.mode !== "isolated" && runtime.mode !== "publisher")) return publicDenied();
  const u = new URL(request.url), start = Date.now(), deadline = start + 15000;
  const eventRoute=u.pathname.startsWith(PUBLIC_EVENT);
  const origin = request.headers.get("origin"), site = request.headers.get("sec-fetch-site");
  if (u.origin !== ORIGIN || u.username || u.password || u.hash || request.url.length > 1800 ||
      !publicPath(u.pathname) || (eventRoute ?
       (runtime.mode!=="publisher"||!runtime.event||request.method!=="POST"||origin!==ORIGIN||request.headers.get("content-type")!=="application/json"||request.body===null||
        (request.headers.has("content-length")&&!/^(?:[1-9][0-9]?|1[0-9]{2}|2[0-4][0-9]|25[0-6])$/.test(request.headers.get("content-length")??""))) :
       (request.method!=="GET"||request.body!==null||request.headers.has("transfer-encoding")||(request.headers.has("content-length")&&request.headers.get("content-length")!=="0"))) ||
      (origin !== null && origin !== ORIGIN) || (site !== null && site !== "same-origin")) return publicDenied();
  const id = u.pathname === PUBLIC_PAGE ? null : u.pathname.slice(eventRoute?PUBLIC_EVENT.length:PUBLIC_ASSET.length);
  if (id !== null && !idPattern.test(id)) return publicDenied();
  const digest=request.headers.get("x-sharkania-asset-sha256"),renewal=request.headers.get("x-sharkania-renewal");
  if(digest!==null&&(runtime.mode!=="publisher"||id===null||eventRoute||!/^[a-f0-9]{64}$/.test(digest)))return publicDenied();
  if(renewal!==null&&(runtime.mode!=="publisher"||id!==null||renewal!=="1"))return publicDenied();
  const keys = [...u.searchParams.keys()];
  const path = u.searchParams.get("path"), device = u.searchParams.get("device");
  if (keys.length !== 2 || u.searchParams.getAll("path").length !== 1 || u.searchParams.getAll("device").length !== 1 ||
      !path || path.length > 512 || !/^\/(?:[a-z0-9-]+(?:\/[a-z0-9-]+)*)?$/.test(path) ||
      (device !== "desktop" && device !== "mobile")) return publicDenied();
  const auth = request.headers.get("authorization") || "";
  const contextual=runtime.mode==="publisher"&&runtime.contextual===true;
  if(contextual?(eventRoute&&runtime.guestMeasurement!==true||auth!==""||request.headers.get("x-sharkania-contextual")!=="1"||request.headers.get("x-sharkania-age-declaration")!=="18"):(request.headers.has("x-sharkania-contextual")||auth.length>8192||!/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(auth)))return publicDenied();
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
      const handle = await runtime.resolveSession(contextual?"":auth.slice(7),signal);
      if (handle === null || !current()) return publicDenied();
      if(eventRoute){
        if(id===null||!runtime.event||!request.body)return publicDenied();
        const reader=request.body.getReader(),bytes=new Uint8Array(256);let size=0;
        try{for(;;){const {done,value}=await reader.read();if(!current())return publicDenied();if(done)break;if(size+value.length>256)return publicDenied();bytes.set(value,size);size+=value.length;}}
        finally{void reader.cancel().catch(()=>{});reader.releaseLock();}
        const value=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes.subarray(0,size)));
        if(!value||typeof value!=="object"||Array.isArray(value))return publicDenied();
        if(contextual&&runtime.guestMeasurement===true&&value.action==="grant"&&Object.keys(value).sort().join(",")==="action,noticeSha256,scope,version"&&typeof value.scope==="string"&&idPattern.test(value.scope)&&typeof value.version==="string"&&/^[a-z0-9-]{1,80}$/.test(value.version)&&typeof value.noticeSha256==="string"&&/^[a-f0-9]{64}$/.test(value.noticeSha256)&&runtime.grantGuest){
          const grant=await runtime.grantGuest(path,device,handle,id,value.scope,value.version,value.noticeSha256,signal) as {capability?:unknown;expiresAt?:unknown}|null;
          if(!current()||!grant||typeof grant.capability!=="string"||!idPattern.test(grant.capability)||typeof grant.expiresAt!=="string")return publicDenied();
          // Bind the response clock to the same strict five-minute validation.
          const serverNow=Date.now(),expires=Date.parse(grant.expiresAt);
          if(!Number.isFinite(expires)||expires<=serverNow||expires>serverNow+300000)return publicDenied();
          return new Response(JSON.stringify({capability:grant.capability,expiresAt:grant.expiresAt}),{headers:{...publicHeaders,"x-sharkania-grant-time":String(serverNow)}});
        }
        if(contextual&&runtime.guestMeasurement===true&&value.action==="withdraw"&&Object.keys(value).sort().join(",")==="action,capability"&&typeof value.capability==="string"&&idPattern.test(value.capability)&&runtime.withdrawGuest){
          return await runtime.withdrawGuest(path,device,handle,id,value.capability,signal)&&current()?new Response('{"accepted":true}',{headers:publicHeaders}):publicDenied();
        }
        if(Object.keys(value).sort().join(",")!=="capability,event"||typeof value.capability!=="string"||!idPattern.test(value.capability)||!["partner_promotion_impression","partner_promotion_click","partner_promotion_terms_click"].includes(value.event))return publicDenied();
        const accepted=await runtime.event(path,device,handle,id,value.capability,value.event,signal);
        return accepted===true&&current()?new Response('{"accepted":true}',{headers:publicHeaders}):publicDenied();
      }
      if (id !== null) {
        const asset = await runtime.asset(path,device,handle,id,signal,digest??undefined);
        if (!asset || !current() || asset.mime !== "image/png") return publicDenied();
        if(asset.unchanged!==undefined)return digest!==null&&asset.unchanged===digest&&asset.bytes===undefined?new Response(null,{status:204,headers:{...publicHeaders,"x-sharkania-asset-sha256":digest}}):publicDenied();
        if (!(asset.bytes instanceof Uint8Array) ||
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
        if(contextual&&p.measurement!==undefined)return publicDenied();
        const m=p.measurement;
        const measurement=runtime.mode==="publisher"&&m&&typeof m.capability==="string"&&idPattern.test(m.capability)&&typeof m.expiresAt==="string"&&Date.parse(m.expiresAt)>Date.now()&&Date.parse(m.expiresAt)<=Date.now()+300000&&renewal===null?{capability:m.capability,expiresAt:m.expiresAt}:undefined;
        seen.add(p.creativeId);
        pieces.push({placement:p.placement,campaignId:p.campaignId,partnerId:p.partnerId,creativeId:p.creativeId,
          title:p.title,disclosure:p.disclosure,...(commercial?{commercial}:{}),...(measurement?{measurement}:{}),image:{src:PUBLIC_ASSET+p.creativeId+"?"+new URLSearchParams({path,device}),width:p.image.width,height:p.image.height,alt:p.image.alt}});
      }
      if (!current() || end <= Date.now()) return publicDenied();
      return new Response(JSON.stringify({pieces,validUntil:new Date(end).toISOString(),legacyFallback:false,cacheControl:"private, no-store, max-age=0"}),{headers:publicHeaders});
    };
    return await Promise.race([work().catch(publicDenied),aborted]);
  } catch { return publicDenied(); }
  finally { if (onAbort) signal.removeEventListener("abort",onAbort); clearTimeout(timer);controller.abort(); }
}

// Temporary B06 server-only diagnostic. Fixed codes, no request/credential values.
// Never changes the public denial response or the relay's authorization.
type PublisherDiagnosticCode = "PUBLIC_DISABLED" | "CONTEXTUAL_DISABLED" | "ANON_KEY_FORMAT" | "PROJECT_URL" | "RELAY_KEY_FORMAT" | "COUNTRY_UNAVAILABLE" | "AGE_HEADER" | "RELAY_INIT" | "REQUEST_REJECTED" | "EDGE_HTTP_4XX" | "EDGE_HTTP_5XX" | "EDGE_RESPONSE_REJECTED" | "EDGE_TRANSPORT_ERROR" | "EDGE_PAGE_REJECTED" | "HANDLER_EXCEPTION";
export function publisherPageDiagnosticGate(request: Request & {cf?:{country?:unknown}}, env: Env): PublisherDiagnosticCode {
  if (env.MARKETING_V2_PUBLIC_ENABLED !== "true") return "PUBLIC_DISABLED";
  if (env.MARKETING_V2_CONTEXTUAL_ENABLED !== "true") return "CONTEXTUAL_DISABLED";
  const key=env.SUPABASE_ANON_KEY ?? "";
  if (key.length > 8185 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(key)) return "ANON_KEY_FORMAT";
  if (env.SUPABASE_URL?.replace(/\/$/,"") !== BASE) return "PROJECT_URL";
  if (!/^[a-f0-9]{64}$/.test(env.MARKETING_V2_PUBLIC_RELAY_SECRET_HEX ?? "")) return "RELAY_KEY_FORMAT";
  const country=request.cf?.country;
  if (typeof country !== "string" || !/^[A-Z]{2}$/.test(country) || country === "XX" || country === "ZZ") return "COUNTRY_UNAVAILABLE";
  if (request.headers.get("x-sharkania-age-declaration") !== "18") return "AGE_HEADER";
  return "RELAY_INIT";
}
const publisherDiagnosticUntil=Date.parse("2026-12-12T00:00:00Z");
let lastPublisherDiagnostic=0;
function publisherDiagnosticEligible(request:Request,url:URL,now=Date.now()){
  return now<publisherDiagnosticUntil&&url.origin===ORIGIN&&url.pathname===PUBLIC_PAGE&&request.method==="GET"&&
    request.headers.get("x-sharkania-contextual")==="1"&&!request.headers.has("authorization")&&
    request.headers.get("x-sharkania-age-declaration")==="18"&&!request.headers.has("x-sharkania-renewal")&&
    url.searchParams.get("path")==="/"&&["desktop","mobile"].includes(url.searchParams.get("device")??"");
}
function logPublisherDiagnostic(code:PublisherDiagnosticCode){
  const now=Date.now();
  if(now>=publisherDiagnosticUntil||now-lastPublisherDiagnostic<30000)return;
  lastPublisherDiagnostic=now;
  try{console.warn("SHARKANIA_B06_DIAG "+code);}catch{/* Diagnostic must never change the response. */}
}

export async function handleMarketingV2Request<H = never>({request, env}: Context, transport: typeof fetch = fetch, isolatedPublicRuntime?: PublicRuntime<H>): Promise<Response> {
  const url = new URL(request.url);
  if (publicPath(url.pathname)) {
    if(isolatedPublicRuntime)return handleProtectedPublicRequest(request,isolatedPublicRuntime);
    const diagnostic=publisherDiagnosticEligible(request,url);
    const report=(code:PublisherDiagnosticCode)=>{if(diagnostic)logPublisherDiagnostic(code);};
    if(env.MARKETING_V2_PUBLIC_ENABLED!=="true"){report("PUBLIC_DISABLED");return publicDenied();}
    try{
      const {createPublisherRelay}=await import("./publisher-relay");
      let reason:PublisherDiagnosticCode="REQUEST_REJECTED";
      const observedTransport:typeof fetch=async(input,init)=>{
        try{
          const res=await transport(input,init);
          reason=res.status>=500?"EDGE_HTTP_5XX":res.status>=400?"EDGE_HTTP_4XX":
            !res.ok||res.redirected||res.headers.get("cache-control")!=="private, no-store, max-age=0"?
            "EDGE_RESPONSE_REJECTED":"EDGE_PAGE_REJECTED";
          return res;
        }catch(error){reason="EDGE_TRANSPORT_ERROR";throw error;}
      };
      const runtime=createPublisherRelay(request,env,diagnostic?observedTransport:transport);
      const response=await handleProtectedPublicRequest(request,runtime);
      if(diagnostic&&response.status===404)report(runtime?reason:publisherPageDiagnosticGate(request,env));
      return response;
    }catch{report("HANDLER_EXCEPTION");return publicDenied();}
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
