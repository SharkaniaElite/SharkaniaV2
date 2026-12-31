import assert from "node:assert/strict";
import { test } from "node:test";
import { WPT_WELCOME_ENDPOINT, WPT_WELCOME_ASSETS, WPT_WELCOME_HREF, WPT_WELCOME_REVIEW_UNTIL, LEAGUE_HEADER_ASSET, LEAGUE_HEADER_HREF, wptWelcomeMarket, wptWelcomeRoute, wptWelcomeArticleEligible } from "../src/lib/wpt-welcome-banner.ts";
import { wptWelcomeAvailability } from "../functions/api/wpt-welcome-banner.ts";
const NOW = Date.parse("2026-12-29T14:00:00Z");
const ENV = { MARKETING_V2_PUBLIC_ENABLED: "true", MARKETING_V2_CONTEXTUAL_ENABLED: "true", SUPABASE_URL: "https://nhpjzywfzljtlqaigzed.supabase.co", SUPABASE_ANON_KEY: "fixture-only" };
const published = { slug: "test-article", category: "Noticias", published: true, published_at: "2026-12-28T00:00:00Z", tags: ["poker"], custom_banner_mid_src: null, custom_banner_final_src: null };
const req = (path = "/", { country = "CL", age = "18", ua = "Mozilla/5.0", extra = {}, query = "" } = {}) => Object.assign(new Request("https://sharkania.com" + WPT_WELCOME_ENDPOINT + "?" + new URLSearchParams({ path }) + query, { headers: { "user-agent": ua, "x-sharkania-age-declaration": age, ...extra } }), { cf: { country } });
const noFetch = async () => { throw Error("unexpected fetch"); };
test("reviewed dimensions, exact affiliate destination and review deadline", () => {
  assert.deepEqual([WPT_WELCOME_ASSETS.horizontal.width, WPT_WELCOME_ASSETS.horizontal.height], [1568,404]);
  assert.deepEqual([WPT_WELCOME_ASSETS.vertical.width, WPT_WELCOME_ASSETS.vertical.height], [1080,1920]);
  assert.equal(WPT_WELCOME_HREF, "https://tracking.wptpartners.com/visit/?bta=35660&nci=13413");
  assert.equal(WPT_WELCOME_REVIEW_UNTIL, Date.parse("2027-02-01T02:59:59Z"));
  for (const asset of Object.values(WPT_WELCOME_ASSETS)) assert.equal(new URL(asset.src).hostname, "nhpjzywfzljtlqaigzed.supabase.co");
});
test("explicit markets and routes, no catch-all or private placements", () => {
  for (const c of ["BO","CL","DO","EC","GT","GY","HN","PY","SV","UY","ZA"]) assert.equal(wptWelcomeMarket(c), true);
  for (const c of ["US","AR","ZZ","XX","cl",null,undefined]) assert.equal(wptWelcomeMarket(c), false);
  for (const p of ["/", "/ranking","/noticias","/clubs","/leagues","/blog"]) assert.equal(wptWelcomeRoute(p), "general");
  assert.equal(wptWelcomeRoute("/noticias/test-article"), "article");
  for (const p of ["/admin","/login","/ranking/player","/clubs/club","/sharkania-league","/noticias/bases-oficiales-liga-sharkania-noviembre-2026","/noticias/test-article/","/noticias/test%2farticle","/noticias/test-article?x=1"]) assert.equal(wptWelcomeRoute(p), null, p);
});
test("public article requires canonical published nonexclusive metadata", () => {
  assert.equal(wptWelcomeArticleEligible("/noticias/test-article", published, NOW), true);
  assert.equal(wptWelcomeArticleEligible("/blog/test-article", published, NOW), false);
  for (const update of [{published: false},{published_at: "2027-01-01T00:00:00Z"},{category:"Promociones"},{tags:["partner:ignition"]},{custom_banner_mid_src:"x"},{custom_banner_final_src:"x"},{tags: "bad"}]) assert.equal(wptWelcomeArticleEligible("/noticias/test-article", {...published,...update}, NOW), false);
});
test("server refuses untrusted country, undeclared age, bot, disabled, expired and noncanonical request", async () => {
  const valid = await wptWelcomeAvailability(req(),ENV,NOW,noFetch);
  assert.equal(valid.status,200);
  assert.deepEqual(await valid.json(),{eligible:true,serverNow:NOW,expiresAt:NOW+120000});
  assert.match(valid.headers.get("cache-control"), /no-store/);
  const cases = [[req("/",{country:"US"}),ENV,NOW],[req("/",{country:"XX",extra:{"cf-ipcountry":"CL"}}),ENV,NOW],[req("/",{age:""}),ENV,NOW],[req("/",{ua:"Googlebot"}),ENV,NOW],[req("/",{extra:{"sec-fetch-site":"cross-site"}}),ENV,NOW],[req("/",{extra:{authorization:"Bearer fixture"}}),ENV,NOW],[req("/",{query:"&path=/ranking"}),ENV,NOW],[req("/admin"),ENV,NOW],[req(),{...ENV,WPT_WELCOME_DISABLED:"true"},NOW],[req(),{...ENV,MARKETING_V2_CONTEXTUAL_ENABLED:"false"},NOW],[req(),{...ENV,MARKETING_V2_PUBLIC_ENABLED:"false"},NOW],[req(),ENV,WPT_WELCOME_REVIEW_UNTIL]];
  for (const [request,env,now] of cases) { const r = await wptWelcomeAvailability(request,env,now,noFetch); assert.equal(r.status,404); assert.deepEqual(await r.json(),{eligible:false}); }
});
test("article metadata read never forwards visitor information; fail closed on nonpublic or uncertain response", async () => {
  let called = 0;
  const request = req("/noticias/test-article",{extra:{cookie:"fixture", "x-forwarded-for":"fixture"}});
  const mock = async (url, options) => { called++; assert.equal(url.origin,ENV.SUPABASE_URL); assert.equal(url.pathname,"/rest/v1/blog_posts"); assert.equal(url.searchParams.get("slug"),"eq.test-article"); assert.equal(options.redirect,"manual"); assert.equal(options.headers.cookie,undefined); assert.equal(options.headers["x-forwarded-for"],undefined); return Response.json([published]); };
  assert.equal((await wptWelcomeAvailability(request,ENV,NOW,mock)).status,200);
  assert.equal(called,1);
  for (const row of [[],[published,published],[{...published,tags:["partner:other"]}],[{...published,published:false}]]) assert.equal((await wptWelcomeAvailability(request,ENV,NOW,async()=>Response.json(row))).status,404);
  assert.equal((await wptWelcomeAvailability(request,ENV,NOW,async()=>{throw Error("backend unavailable")})).status,404);
});

test("owner-supplied league header asset and internal destination, without affiliate URL",()=>{
  assert.equal(LEAGUE_HEADER_ASSET.src, "https://nhpjzywfzljtlqaigzed.supabase.co/storage/v1/object/public/blog_images/banners/sharkania_league_banner.webp");
  assert.deepEqual([LEAGUE_HEADER_ASSET.width, LEAGUE_HEADER_ASSET.height],[1568,404]);
  assert.equal(LEAGUE_HEADER_HREF,"/sharkania-league");
});
