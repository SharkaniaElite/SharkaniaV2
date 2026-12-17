import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync,statSync} from "node:fs";
import {
  cooldownAllows,isLeaguePopupRoute,isLeaguePopupWindow,leaguePopupDate,
  LEAGUE_POPUP_COOLDOWN_MS,LEAGUE_POPUP_DELAY_MS,LEAGUE_POPUP_END,LEAGUE_POPUP_DESTINATION,
} from "../src/lib/sharkania-league/popup-policy.ts";
import {leaguePopupAvailability} from "../functions/api/sharkania-league-popup.ts";
const date=x=>Date.parse(x);
test("through date 3 including its half-hour late registration; fails closed at 21:30 Chile",()=>{
 const start=date("2027-01-11T00:00:00Z");
 assert.equal(LEAGUE_POPUP_END,start+30*60_000);
 assert.equal(isLeaguePopupWindow(date("2026-12-15T23:59:59Z")),false);
 assert.equal(isLeaguePopupWindow(date("2026-12-16T00:00:00Z")),true);
 assert.equal(isLeaguePopupWindow(start),true);
 assert.equal(isLeaguePopupWindow(LEAGUE_POPUP_END-1),true);
 assert.equal(isLeaguePopupWindow(LEAGUE_POPUP_END),false);
 assert.equal(isLeaguePopupWindow(NaN),false);
 assert.equal(leaguePopupDate(LEAGUE_POPUP_END),null);
});
test("date copy never continues saying the season is starting after date 1",()=>{
 assert.match(leaguePopupDate(date("2027-01-03T23:59:59Z")).text,/Comienza el domingo 3 de enero/);
 assert.match(leaguePopupDate(date("2027-01-04T00:00:00Z")).text,/Fecha 1 en curso/);
 assert.match(leaguePopupDate(date("2027-01-04T00:30:00Z")).text,/lunes 4 de enero/);
 assert.match(leaguePopupDate(date("2027-01-05T00:00:00Z")).text,/Fecha 2 en curso/);
 assert.match(leaguePopupDate(date("2027-01-05T00:30:00Z")).text,/domingo 10 de enero/);
 assert.match(leaguePopupDate(date("2027-01-11T00:00:00Z")).text,/Fecha 3 en curso/);
});
test("all public App routes include other campaigns and content; only league and private flows are excluded",()=>{
 const app=readFileSync(new URL("../src/App.tsx",import.meta.url),"utf8");
 const routes=[...app.matchAll(/\bpath="([^"]+)"/g)].map(match=>match[1].replace(/:[a-zA-Z]+/g,"sample"));
 const excluded=new Set(["/sharkania-league","/login","/register","/welcome","/forgot-password","/update-password","/dashboard","/admin","/admin/club","/admin/broadcast","/tools/quiz","/tools/calculadora-icm","/tools/simulador-elo","/tools/calculadora-banca","/tools/replayer/h/sample","/tools/replayer"]);
 assert.ok(routes.length>=40);
 for(const path of routes) assert.equal(isLeaguePopupRoute(path),!excluded.has(path),path);
 for(const path of ["/clubs/sample","/leagues/sample","/noticias/liga-sharkania-noviembre-2026-fechas-puntos-premios-ignition","/promociones/ignition-bonus","/promociones/otra-promo","/estrategia/c-bet","/tournament/a2b3-1234","/ranking/Jugador/","/academia/fundamentos/lesson","/noticias/noticia-%C3%B1","/Ignition/"])assert.equal(isLeaguePopupRoute(path),true,path);
 for(const path of ["/sharkania-league/","/SHARKANIA-LEAGUE","/sharkania-league/other","/admin/unknown","/Admin/club/","/%61dmin/club","/login/next","/tools/REPLAYER/h/sample","/tools/%72eplayer","/api/test","/auth/callback","/checkout/session","/ranking/a/b","/ranking/%2f","/ranking/a?x=1","/ranking//a","/ranking/%","//","/unknown-root"]) assert.equal(isLeaguePopupRoute(path),false,path);
 assert.equal(LEAGUE_POPUP_DESTINATION,"/sharkania-league");
});
test("12 seconds and no more than once per 24 hours, fail closed if corrupted timestamp",()=>{
 const now=date("2026-12-16T18:00:00Z");
 assert.equal(LEAGUE_POPUP_DELAY_MS,12_000);
 assert.equal(LEAGUE_POPUP_COOLDOWN_MS,24*60*60_000);
 assert.equal(cooldownAllows(null,now),true);
 assert.equal(cooldownAllows(String(now),now),false);
 assert.equal(cooldownAllows(String(now-LEAGUE_POPUP_COOLDOWN_MS+1),now),false);
 assert.equal(cooldownAllows(String(now-LEAGUE_POPUP_COOLDOWN_MS),now),true);
 for(const s of ["","NaN","x","123.4"," 123",String(now+1)])assert.equal(cooldownAllows(s,now),false);
});
test("first-party announcement is country-independent; same-origin and time gates remain",async()=>{
 const now=date("2026-12-16T18:00:00Z"),url="https://sharkania.com/api/sharkania-league-popup";
 const req=(country,opts={})=>{
  const r=new Request(opts.url??url,{method:opts.method??"GET",headers:opts.headers});
  if(country!==undefined)Object.defineProperty(r,"cf",{value:{country}});
  return r;
 };
 for(const country of ["CL","US","AR","BR","ES","XX","T1",undefined,null]){
  const eligible=leaguePopupAvailability(req(country,{headers:{"cf-ipcountry":"CL","sec-fetch-site":"same-origin"}}),now);
  assert.equal(eligible.status,200);
  assert.deepEqual(await eligible.json(),{eligible:true,serverNow:now});
  assert.deepEqual(await leaguePopupAvailability(req(country),LEAGUE_POPUP_END).json(),{eligible:false});
 }
 const yes=leaguePopupAvailability(req("CL",{headers:{"sec-fetch-site":"same-origin"}}),now);
 assert.equal(yes.status,200);assert.deepEqual(await yes.json(),{eligible:true,serverNow:now});
 assert.equal(yes.headers.get("cache-control"),"private, no-store, max-age=0");
 assert.equal(yes.headers.get("access-control-allow-origin"),null);
 assert.equal(yes.headers.get("set-cookie"),null);
 for(const options of [{url:url+"?country=CL"},{url:url.replace("https://sharkania.com","https://preview.pages.dev")},{method:"POST"},{headers:{origin:"https://other.test"}},{headers:{"sec-fetch-site":"cross-site"}},{headers:{"sec-fetch-site":"none"}}]){
  const res=leaguePopupAvailability(req("CL",options),now);
  assert.equal(res.status,404);assert.deepEqual(await res.json(),{eligible:false});
 }
 assert.deepEqual(await leaguePopupAvailability(req("CL"),LEAGUE_POPUP_END).json(),{eligible:false});
});
test("App mounts a first-party notice only in active V2; age gate, modal and no tracking preserved",()=>{
 const app=readFileSync(new URL("../src/App.tsx",import.meta.url),"utf8");
 const popup=readFileSync(new URL("../src/components/sharkania-league/season-popup.tsx",import.meta.url),"utf8");
 assert.match(app,/<AgeVerificationModal \/>/);
 assert.match(app,/!isArenaPreviewAuthBlocked\(\) && <SharkaniaLeagueSeasonPopup marketingMode=/);
 assert.match(popup,/marketingMode !== "v2" \|\| !isLeaguePopupRoute\(pathname\)/);
 assert.match(popup,/localStorage\.getItem\("sharkania_age_verified"\) === "true"/);
 assert.match(popup,/document\.visibilityState !== "visible"/);
 assert.match(popup,/otherDialog\(\)/);
 assert.match(popup,/\[aria-modal="true"\]:not\(dialog\), dialog\[open\]/);
 assert.match(popup,/setTimeout\(\(\) => void show\(\), LEAGUE_POPUP_DELAY_MS\)/);
 assert.match(popup,/controller\?\.abort\(\)/);
 assert.match(popup,/dialog\.showModal\(\)/);
 assert.match(popup,/aria-label="Cerrar anuncio"/);
 assert.match(popup,/onClose=\{onDismiss\}/);
 assert.match(popup,/Link to=\{LEAGUE_POPUP_DESTINATION\}/);
 assert.match(popup,/localStorage\.setItem\(LEAGUE_POPUP_STORAGE_KEY,String\(Date\.now\(\)\)\)/);
 assert.match(popup,/credentials:"omit", cache:"no-store"/);
 assert.match(popup,/setTimeout\(update,Math\.max\(1,info\.nextChangeAt-now\)\)/);
 assert.doesNotMatch(popup,/supabase|posthog|gtag|window\.open/);
 assert.ok(statSync(new URL("../public/images/sharkania-league/popup-table.webp",import.meta.url)).size<50_000);
});
