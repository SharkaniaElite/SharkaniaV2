import assert from "node:assert/strict";
import {test} from "node:test";
import {readFileSync} from "node:fs";
import ts from "typescript";
const read=path=>readFileSync(new URL("../"+path,import.meta.url),"utf8");
function load(path,deps={}){
 const code=ts.transpileModule(read(path),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
 const m={exports:{}};
 new Function("module","exports","require",code)(m,m.exports,name=>{if(!Object.hasOwn(deps,name))throw Error(name);return deps[name];});
 return m.exports;
}
const routes=load("src/lib/marketing-v2/page-routes.ts");
const {publicMountAllowed}=load("src/lib/marketing-v2/public-mount-policy.ts",{"./page-routes":routes});
test("B06 App transport opt-in is independent; only exact origin and actually mounted route families",()=>{
 for(const mode of [undefined,"legacy","off",null,"v2"])for(const flag of [undefined,false,true,"false","true"]){
  assert.equal(publicMountAllowed(mode,flag,"https://sharkania.com","/"),mode==="v2"&&flag==="true");
 }
 for(const path of ["/","/blog/sample","/noticias/sample","/promociones","/ranking","/calendar","/noticias"])assert.equal(publicMountAllowed("v2","true","https://sharkania.com",path),true);
 for(const path of ["/admin","/ranking/sample","/calendar/sample","/blog","/login","/tools","/promociones/freeroll-diario","/blog/a?x=1","/blog/a/b"])assert.equal(publicMountAllowed("v2","true","https://sharkania.com",path),false);
 for(const origin of ["http://sharkania.com","https://www.sharkania.com","https://preview.pages.dev",""])assert.equal(publicMountAllowed("v2","true",origin,"/"),false);
});
test("B06 actual App mounts existing and three new list slots and retains OFF default and publisher-only links with bounded opt-in telemetry",()=>{
 const app=read("src/App.tsx"),mount=read("src/components/marketing/marketing-v2-public-mount.tsx"),preview=read("src/components/marketing/marketing-v2-page-preview.tsx");
 assert.match(app,/<PublicBannerMount mode=\{import\.meta\.env\.VITE_MARKETING_V2_SURFACE_MODE\} transportEnabled=\{import\.meta\.env\.VITE_MARKETING_V2_PUBLIC_TRANSPORT\}>/);
 assert.match(app,/const PublicBannerMount = import\.meta\.env\.VITE_MARKETING_V2_PUBLIC_TRANSPORT === "true"\s*\? MarketingV2PublicMount\s*:/);
 assert.match(preview,/createContext<\(placement:PlacementKey\)=>ReactNode>\(\(\)=>null\)/);
 assert.match(preview,/value=\{placement=>renderPreviewSlot\(pieces,placement,key,/);
 assert.match(preview,/const render=useContext\(Slots\);\s*return <>\{render\(placement\)\}<\/>;/);
 assert.match(mount,/if\(!allowed\)/);assert.match(mount,/subscription\.unsubscribe\(\)/);
 assert.match(mount,/scopeKey=\{String\(identity\.revision\)\}/);
 assert.match(preview,/const key=path\+"\|"\+device\+"\|"\+mode\+"\|"\+scopeKey/);
 for(const [path,slots] of [["src/pages/arena-home.tsx",["home_featured","home_directory"]],["src/pages/blog-post.tsx",["article_mid","article_end","article_sidebar"]],["src/pages/promotions.tsx",["promotion_directory"]],["src/pages/ranking.tsx",["ranking_info"]],["src/pages/calendar.tsx",["calendar_info"]],["src/pages/noticias.tsx",["news_directory"]]]){
  const source=read(path);
  for(const slot of slots)assert.equal(source.split('<MarketingV2PreviewSlot placement="'+slot+'" />').length,2);
 }
 assert.match(preview,/piece\.commercial\?<CommercialDetails/);
 assert.match(preview,/rel="sponsored noopener noreferrer"/);
 assert.doesNotMatch(preview,/posthog|capture\(/i);
 assert.match(preview,/observePromotionVisibility\(img,img/);assert.match(preview,/v\.ratio<0\.5/);assert.match(preview,/now-since>=1000/);assert.match(preview,/e\.nativeEvent\.isTrusted/);assert.match(preview,/recordEvent\(path,device,piece\.creativeId,m\.capability,event,abort\.signal\)/);
 assert.match(read("functions/api/marketing-v2/[[path]].ts"),/export const onRequest = \(context: Context\) => handleMarketingV2Request\(context\);/);
});

test("publisher compact banner preserves full visible disclosure, inert simulation and explicit optional measurement",()=>{
 const preview=read("src/components/marketing/marketing-v2-page-preview.tsx");
 assert.match(preview,/piece\.commercial\?<a data-marketing-v2-banner-link href=\{piece\.commercial\.destinationUrl\} target="_blank" rel="sponsored noopener noreferrer"/);
 assert.match(preview,/\{bannerImage\}<\/a>:bannerImage\}/);
 assert.match(preview,/<p data-marketing-v2-disclosure[^>]*>\{piece\.disclosure\}<\/p>/);
 assert.match(preview,/<details data-marketing-v2-commercial-details className="[^"]+">/);
 assert.match(preview,/<details data-marketing-v2-measurement className="[^"]+">/);
 assert.match(preview,/\{GUEST_MEASUREMENT_NOTICE\.text\}/);
 assert.match(preview,/\{status==="idle"&&[\s\S]*?Acepto esta medición[\s\S]*?No autorizo/);
 assert.match(preview,/Retirar autorización/);
 assert.match(preview,/if\(!img\|\|!img\.complete\|\|img\.naturalWidth<1\|\|!commercialElementVisible\(img\)\)return;/);
 assert.match(preview,/if\(!emit\|\|!e\.nativeEvent\.isTrusted\|\|document\.visibilityState!=="visible"\|\|!commercialElementVisible\(e\.currentTarget\)\)return;/);
 assert.match(preview,/commercialClick\(e,"partner_promotion_terms_click",emit\)/);
 assert.match(preview,/performance\.now\(\)>=p\.deadline/);
 assert.match(preview,/seen\.current\.has\(event\)/);
});


test("new public list surfaces are exact signed relay paths, not a wildcard",()=>{
 const {publisherCommand}=load("src/lib/marketing-v2/publisher-relay-protocol.ts",{"./page-routes":routes});
 const now=Date.now(),command={issued:now,country:"CL",device:"desktop",action:"page",creative:null,declaredAge:18,networkRisk:"unknown",measurementAllowed:false};
 for(const path of ["/ranking","/calendar","/noticias"])assert.equal(publisherCommand({...command,path},now),true);
 for(const path of ["/ranking/player","/calendar/private","/blog","/admin","/ranking/","/noticias?x=1","/clubs/sample/extra","/leagues/","/tournament/sample/extra","/glosario/","/promociones/coinpoker"])assert.equal(publisherCommand({...command,path},now),false);
 assert.equal(publisherCommand({...command,path:"/ranking",declaredAge:17},now),false);
 assert.equal(publisherCommand({...command,path:"/ranking",country:"ZZ"},now),false);
});


test("reviewed path is exact, excludes reserved partners, and requires canonical loaded registration",()=>{
 const {publisherCommand}=load("src/lib/marketing-v2/publisher-relay-protocol.ts",{"./page-routes":routes});
 const now=Date.now(),command={issued:now,country:"CL",device:"desktop",action:"page",creative:null,declaredAge:18,networkRisk:"unknown",measurementAllowed:false};
 const valid={"/tournament/qa":"tournament_info","/clubs/qa":"club_info","/leagues/qa":"league_info","/glosario":"education_end","/glosario/qa":"education_end","/academia":"education_end","/academia/fundamentos":"education_end","/academia/fundamentos/qa":"education_end","/sistema-elo":"education_end","/promociones/qa":"promotion_detail"};
 for(const [path,placement] of Object.entries(valid)){
  assert.equal(routes.reviewedPublisherPlacement(path),placement);
  assert.equal(publicMountAllowed("v2","true","https://sharkania.com",path),true);
  assert.equal(publicMountAllowed("off","true","https://sharkania.com",path),false);
  assert.equal(publicMountAllowed("v2","false","https://sharkania.com",path),false);
  assert.equal(publicMountAllowed("v2","true","https://preview.pages.dev",path),false);
  assert.equal(publisherCommand({...command,path},now),true);
 }
 for(const path of ["/clubs","/leagues","/tournament","/tournament/QA","/clubs/a--b","/leagues/a/","/glosario/a%2fb","/academia/a/b/c","/academia/a/..","/promociones/freeroll-diario","/promociones/ignition-bonus","/promociones/coinpoker","/ignition","/como-jugar-en-clubgg","/tutorial-ignition","/tutorial-coinpoker","/tutorial-ignition-deposit","/ranking/qa","/admin","/glosario?x=1","/tournament/"+ "a".repeat(512)]){
  assert.equal(routes.reviewedPublisherPlacement(path),null,path);
  assert.equal(publicMountAllowed("v2","true","https://sharkania.com",path),false,path);
  assert.equal(publisherCommand({...command,path},now),false,path);
 }
 for(const [file,placement] of [["tournament-detail","tournament_info"],["club-detail","club_info"],["league-detail","league_info"],["academy","education_end"],["academy-module","education_end"],["academy-lesson","education_end"],["glossary","education_end"],["glossary-term","education_end"],["elo-system","education_end"],["blog-post","promotion_detail"]]){
  const source=read("src/pages/"+file+".tsx");
  assert.equal(source.split('<MarketingV2ReviewedSlot placement="'+placement+'"').length,2,file);
  assert.ok(source.includes("canonicalPath=")&&source.includes("ready="),file);
 }
 const slot=read("src/components/marketing/marketing-v2-reviewed-slot.tsx"),mount=read("src/components/marketing/marketing-v2-public-mount.tsx");
 assert.ok(slot.includes("canonicalPath===pathname")&&slot.includes("reviewedPublisherPlacement(pathname)===placement")&&slot.includes("return register(pathname,key,placement)"));
 assert.ok(mount.includes("registered.locationKey===locationKey")&&mount.includes("previous?.token===token?null:previous")&&mount.includes("mode={allowed&&ready&&"));
 assert.ok(read("src/pages/academy-lesson.tsx").includes("lesson.module_id===module.id&&currentIndex>=0"));
 assert.ok(read("src/pages/academy-module.tsx").includes("module.is_active===true&&module.price_coins===0"));
 assert.ok(read("src/pages/blog-post.tsx").includes('resolvedSlug===slug&&post.slug===slug&&post.category==="Promociones"'));
});
