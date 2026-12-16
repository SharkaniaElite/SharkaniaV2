import { createClient } from "npm:@supabase/supabase-js@2.89.0";
import { CLOSES_AT, CONSENT_VERSION, INTEREST_SEASON, parseInterest, visibleInterest } from "../_shared/sharkania-league-interest.ts";

const allowedOrigin = "https://sharkania.com";
const headers = { "Access-Control-Allow-Origin": allowedOrigin,
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-supabase-api-version",
  "Cache-Control": "no-store", "Content-Type": "application/json", "Vary": "Origin" };
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });

Deno.serve(async req => {
  // CORS protects browser contexts, not authentication; POST also requires a one-use verified challenge.
  if (req.headers.get("origin") !== allowedOrigin) return reply({ error: "not_allowed" }, 403);
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (req.method !== "GET" && req.method !== "POST") return reply({ error: "method" }, 405);
  try {
    const url = Deno.env.get("SUPABASE_URL");
    const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (Deno.env.get("SHARKANIA_INTEREST_ENABLED") !== "true" || !url || !key) return reply({ error: "unavailable" }, 503);
    const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
    if (req.method === "GET") {
      const { count, error } = await db.from("sharkania_league_interest")
        .select("id", { count: "exact", head: true }).eq("season", INTEREST_SEASON).eq("status", "confirmed");
      if (error) return reply({ error: "unavailable" }, 503);
      return reply({ count: visibleInterest(count) });
    }
    if (Date.now() >= CLOSES_AT) return reply({ error: "closed" }, 410);
    if (!(req.headers.get("content-type") || "").toLowerCase().startsWith("application/json")) return reply({ error: "invalid" }, 400);
    // Bound the request body before retaining/parsing arbitrary submitted data.
    const reader = req.body?.getReader();
    if (!reader) return reply({ error: "invalid" }, 400);
    const decoder = new TextDecoder();
    let raw = "", bytes = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 4096) { await reader.cancel(); return reply({ error: "invalid" }, 413); }
      raw += decoder.decode(value, { stream: true });
    }
    raw += decoder.decode();
    let json: unknown;
    try { json = JSON.parse(raw); } catch { return reply({ error: "invalid" }, 400); }
    const data = parseInterest(json);
    if (!data) return reply({ error: "invalid" }, 400);
    const secret = Deno.env.get("SHARKANIA_INTEREST_TURNSTILE_SECRET");
    if (!secret) return reply({ error: "unavailable" }, 503);
    const check = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST", body: new URLSearchParams({ secret, response: data.token }),
      signal: AbortSignal.timeout(8000),
    });
    const verification = await check.json();
    if (!check.ok || verification.success !== true || verification.hostname !== "sharkania.com" ||
        verification.action !== "league_interest") return reply({ error: "challenge" }, 400);
    if (Date.now() >= CLOSES_AT) return reply({ error: "closed" }, 410);
    const { error } = await db.from("sharkania_league_interest").upsert({
      season: INTEREST_SEASON, phone: data.phone, nickname: data.nickname,
      consent_version: CONSENT_VERSION, status: "pending",
    }, { onConflict: "season,phone", ignoreDuplicates: true });
    if (error) return reply({ error: "unavailable" }, 503);
    // Same response for repeat registrations; never disclose existence of a phone.
    return reply({ accepted: true });
  } catch {
    // Never log a body, phone, challenge token, secret or database error details.
    return reply({ error: "unavailable" }, 503);
  }
});
