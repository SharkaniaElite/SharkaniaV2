import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import ts from "typescript";
const load=async(path,imports={})=>{
 let source=readFileSync(new URL("../src/lib/marketing-v2/"+path+".ts",import.meta.url),"utf8");
 let js=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2023,module:ts.ModuleKind.ESNext}}).outputText;
 for(const [from,to] of Object.entries(imports))js=js.replaceAll('"./'+from+'"','"'+to+'"');
 return "data:text/javascript;base64,"+Buffer.from(js).toString("base64");
};
const core=await load("core"),routes=await load("page-routes");
const {classifyMarketingPath}=await import(routes);
const {createIsolatedPageProjection}=await import(await load("page-projection",{core,"page-routes":routes}));
const now="2026-12-05T12:00:00Z",start="2026-12-01T00:00:00Z",end="2026-12-10T00:00:00Z";
const path="/noticias/qa";
function fixture(){
 const config={mode:"isolated",enabled:true,emergencyOff:false,approvedAssetHosts:["assets.example"]};
 const audience={countryCode:"XY",verifiedAgeThreshold:21,validUntil:end};
 const content={path,family:"article",contentId:"post",sponsorship:{kind:"none"},validUntil:end,articleLength:"long"};
 const snapshot={partners:[{id:"a",active:true,approvedDestinationHosts:["partner.example"]}],campaigns:[{id:"c",partnerId:"a",status:"approved",title:"Synthetic",disclosure:"Disclosure",sourceUrl:"https://source.example/terms",destinationUrl:"https://partner.example/details",startsAt:start,endsAt:end,documentedIndefinite:false,verifiedAt:start,reviewDueAt:end,minAge:18}],permissions:[{campaignId:"c",countryCode:"XY",advertising:"allowed",operatorEligible:true,evidenceUrl:"https://legal.example/private-evidence",legalReviewedAt:start,legalReviewDueAt:end}],creatives:[{id:"i",campaignId:"c",device:"desktop",format:"billboard",src:"https://assets.example/synthetic.png",width:970,height:250,alt:"Synthetic",approved:true}],assignments:[{id:"x",campaignId:"c",placement:"article_mid",enabled:true,priority:1}],enabledPlacements:["article_mid","article_end","article_sidebar"]};
 const calls={audience:0,content:0,snapshot:0},handle={opaque:true,countryCode:"US",verifiedAgeThreshold:99};
 const f={config,audience,content,snapshot,calls,handle,clock:now,scope:null};
 f.providers={now:()=>f.clock,readAudience:async h=>{assert.equal(h,handle);calls.audience++;return f.audience;},readContent:async()=>{calls.content++;return f.content;},readSnapshot:async s=>{calls.snapshot++;f.scope=s;return f.snapshot;}};
 f.run=(p=path,d="desktop")=>createIsolatedPageProjection(config,f.providers)(p,d,handle);
 return f;
}
test("explicit routes fail closed, including generic catch-all, deposit, private and malformed paths",()=>{
 for(const p of ["/admin","/admin/club","/dashboard","/tools/replayer/h/x","/ranking/player","/compare","/terms","/privacy","/tutorial-ignition-deposit","/unknown/article","/noticias/../x","/noticias/%2f","/noticias/x?country=CL","//ranking","/Ranking","/clubs","/leagues","/tv/x"])assert.equal(classifyMarketingPath(p).placements.length,0,p);
 assert.deepEqual(classifyMarketingPath("/").placements,["home_featured","home_directory"]);
 assert.equal(classifyMarketingPath("/noticias/qa").family,"article");assert.equal(classifyMarketingPath("/clubs/qa").exclusiveRequired,true);
});
test("default OFF, kill switch, excluded path do not read any provider",async()=>{
 for(const mutate of [f=>delete f.config.enabled,f=>f.config.emergencyOff=true,f=>delete f.config.emergencyOff]){
 const f=fixture();mutate(f);assert.equal((await f.run()).pieces.length,0);assert.deepEqual(f.calls,{audience:0,content:0,snapshot:0});}
 const f=fixture();assert.equal((await f.run("/admin")).pieces.length,0);assert.equal(f.calls.audience,0);
});
test("one request uses authoritative providers, one snapshot, minimum output and no-store",async()=>{
 const f=fixture(),r=await f.run();assert.equal(r.pieces.length,1);assert.deepEqual(f.calls,{audience:1,content:1,snapshot:1});
 assert.equal(f.scope.countryCode,"XY");assert.equal(f.scope.verifiedAgeThreshold,21);
 assert.equal(r.cacheControl,"private, no-store, max-age=0");assert.equal(r.legacyFallback,false);
 assert.equal(r.validUntil,"2026-12-05T12:00:15.000Z");
 const serialized=JSON.stringify(r);for(const forbidden of ["legal.example","verifiedAgeThreshold","approvedDestinationHosts","priority","countryCode","storage_path","permissions"])assert.ok(!serialized.includes(forbidden),forbidden);
});
test("missing, expired or forged audience/content context is empty",async()=>{
 for(const mutate of [f=>f.audience=null,f=>f.audience.verifiedAgeThreshold=17,f=>f.audience.validUntil=now,f=>f.content=null,f=>f.content.path="/noticias/other",f=>delete f.content.sponsorship,f=>f.content.validUntil=now,f=>delete f.content.articleLength]){
 const f=fixture();mutate(f);assert.equal((await f.run()).pieces.length,0);assert.equal(f.calls.snapshot,0);}
});
test("explicit exclusive Ignition route requires matching trusted sponsor; no competitor fallback",async()=>{
 const f=fixture(),special="/noticias/bases-oficiales-liga-sharkania-noviembre-2026";f.content.path=special;
 assert.equal((await f.run(special)).pieces.length,0);
 f.content.sponsorship={kind:"exclusive",partnerId:"a",partnerSlug:"other"};assert.equal((await f.run(special)).pieces.length,0);
 f.content.sponsorship={kind:"exclusive",partnerId:"other",partnerSlug:"ignition"};assert.equal((await f.run(special)).pieces.length,0);
 f.content.sponsorship={kind:"exclusive",partnerId:"a",partnerSlug:"ignition"};assert.equal((await f.run(special)).pieces.length,1);
});
test("short article requests end only; mobile never requests sidebar",async()=>{
 const f=fixture();f.content.articleLength="short";assert.equal((await f.run()).pieces.length,0);assert.deepEqual(f.scope.placements,["article_end"]);
 f.content.articleLength="long";await f.run(path,"mobile");assert.deepEqual(f.scope.placements,["article_mid","article_end"]);
});
test("time is rechecked after read and earliest deadline bounds result",async()=>{
 const f=fixture();f.snapshot.permissions[0].legalReviewDueAt="2026-12-05T12:00:04Z";assert.equal((await f.run()).validUntil,"2026-12-05T12:00:04.000Z");
 f.snapshot.assignments[0].endsAt="2026-12-05T12:00:02Z";assert.equal((await f.run()).validUntil,"2026-12-05T12:00:02.000Z");
 f.providers.readSnapshot=async()=>{f.clock="2026-12-05T12:00:04Z";return f.snapshot;};assert.equal((await f.run()).pieces.length,0);
});
test("network failure, missing snapshot, duplicate asset or pause never reuse previous output",async()=>{
 const f=fixture();assert.equal((await f.run()).pieces.length,1);
 f.snapshot.campaigns[0].status="paused";assert.equal((await f.run()).pieces.length,0);
 f.snapshot.campaigns[0].status="approved";f.snapshot.creatives.push({...f.snapshot.creatives[0]});assert.equal((await f.run()).pieces.length,0);
 f.providers.readSnapshot=async()=>{throw Error("network");};assert.equal((await f.run()).pieces.length,0);
});
