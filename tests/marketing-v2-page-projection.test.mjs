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

const evidenceModule=await load("audience-evidence");
const {createAudienceEvidenceReader}=await import(evidenceModule);
const {createEvidenceBoundProjection}=await import(await load("evidence-projection",{"page-projection":await load("page-projection",{core,"page-routes":routes})}));
const {allowedEnvironment}=await import(await load("analytics",{core}));
const evidenceFixture=()=>{
 const issuedAt="2026-12-05T11:59:00Z",expiresAt="2026-12-05T12:01:00Z",sessionId="synthetic-session";
 const bound=()=>({sessionId,issuer:"synthetic-issuer",issuedAt,expiresAt,revokedAt:null});
 const b={session:{...bound(),active:true},age:{...bound(),threshold:21},location:{...bound(),countryCode:"XY",networkRisk:"clear"},residence:{...bound(),countryCode:"XY"},display:{...bound(),purpose:"commercial_display",version:"d1",granted:true},measurement:{...bound(),purpose:"commercial_measurement",version:"m1",granted:true}};
 const p={territories:[{countryCode:"XY",scope:"location_and_residence",minAge:21}],sessionIssuers:["synthetic-issuer"],ageIssuers:["synthetic-issuer"],locationIssuers:["synthetic-issuer"],residenceIssuers:["synthetic-issuer"],consentIssuers:["synthetic-issuer"],displayVersion:"d1",measurementVersion:"m1"};
 const f={b,p,clock:now,handle:{opaque:true,countryCode:"US",verifiedAgeThreshold:99},reads:0};
 f.source={now:()=>f.clock,read:async h=>{assert.equal(h,f.handle);f.reads++;return structuredClone(f.b);}};
 f.reader=()=>createAudienceEvidenceReader(f.source,f.p);
 return f;
};
test("6E new successor returns minimal evidence, disregards handle claims, separate measurement",async()=>{
 const f=evidenceFixture(),r=f.reader();
 assert.deepEqual(await r.readAudience(f.handle),{countryCode:"XY",verifiedAgeThreshold:21,validUntil:"2026-12-05T12:00:15.000Z"});
 assert.deepEqual(await r.readMeasurement(f.handle),{allowed:true,validUntil:"2026-12-05T12:00:15.000Z"});
 f.b.measurement.granted=false;
 assert.ok(await r.readAudience(f.handle));assert.equal(await r.readMeasurement(f.handle),null);
});
test("6E missing, expired, untrusted, inconsistent, revoked evidence denies",async()=>{
 for(const mutate of [
 f=>f.b.session.active=false,f=>f.b.age.threshold=20,f=>f.b.age.threshold=121,f=>f.b.age.sessionId="other",
 f=>f.b.age.issuer="unknown",f=>f.b.age.expiresAt=now,f=>f.b.age.issuedAt="2026-12-05T12:00:01Z",
 f=>f.b.age.issuedAt="2026-02-30T12:00:00Z",f=>f.b.age.revokedAt=now,f=>delete f.b.age.revokedAt,
 f=>f.b.location.networkRisk="unknown",f=>f.b.location.countryCode="US",f=>f.b.residence.countryCode="US",
 f=>delete f.b.residence,f=>f.b.display.version="old",f=>f.b.display.purpose="commercial_measurement",
 f=>f.b.display.granted=false,f=>f.b.display.revokedAt=now,f=>f.p.territories=[],f=>f.p.territories.push({...f.p.territories[0]})
 ]){const f=evidenceFixture();mutate(f);const r=f.reader();assert.equal(await r.readAudience(f.handle),null,mutate.toString());assert.equal(await r.readMeasurement(f.handle),null,mutate.toString());}
});
test("6E explicit location-only scope, earliest expiry, clock rollback, source errors",async()=>{
 const f=evidenceFixture(),r=f.reader();f.p.territories[0].scope="location_only";delete f.b.residence;
 f.b.display.expiresAt="2026-12-05T12:00:02Z";assert.equal((await r.readAudience(f.handle)).validUntil,"2026-12-05T12:00:02.000Z");
 f.b.measurement.expiresAt="2026-12-05T12:00:01Z";assert.equal((await r.readMeasurement(f.handle)).validUntil,"2026-12-05T12:00:01.000Z");
 f.source.read=async()=>{f.clock="2026-12-05T11:59:59Z";return f.b;};assert.equal(await r.readAudience(f.handle),null);
 f.source.read=async()=>{throw Error("unavailable");};assert.equal(await r.readAudience(f.handle),null);
});
test("6E hung source actively times out and aborts, late evidence not reused",async()=>{
 const f=evidenceFixture();let signal;
 f.source.read=async(_h,s)=>{signal=s;return new Promise(()=>{});};
 const r=createAudienceEvidenceReader(f.source,f.p,30);
 assert.equal(await r.readAudience(f.handle),null);assert.equal(signal.aborted,true);
 f.source.read=async()=>{await new Promise(resolve=>setTimeout(resolve,60));return f.b;};
 assert.equal(await r.readMeasurement(f.handle),null);
});
test("6E real projection contract rechecks audience and content after snapshot",async()=>{
 const f=fixture(),e=evidenceFixture();const r=e.reader();f.providers.readAudience=()=>r.readAudience(e.handle);
 const project=createEvidenceBoundProjection(f.config,f.providers);
 assert.equal((await project(path,"desktop",f.handle)).pieces.length,1);assert.equal(e.reads,2);assert.equal(f.calls.snapshot,1);
 f.providers.readSnapshot=async()=>{e.b.display.revokedAt=now;return f.snapshot;};
 assert.equal((await project(path,"desktop",f.handle)).pieces.length,0);
 e.b.display.revokedAt=null;
 f.providers.readSnapshot=async()=>{f.content.sponsorship={kind:"exclusive",partnerId:"other",partnerSlug:"other"};return f.snapshot;};
 assert.equal((await project(path,"desktop",f.handle)).pieces.length,0);
});
test("6E measurement re-read gates synthetic analytics sink after consent withdrawal",async()=>{
 const e=evidenceFixture(),r=e.reader(),sink=[];
 const send=async()=>{const evidence=await r.readMeasurement(e.handle);if(evidence&&Date.parse(evidence.validUntil)>Date.parse(e.clock)&&allowedEnvironment({enabled:true,consent:evidence.allowed,eligible:true,host:"sharkania.com",protocol:"https:",preview:false,development:false,bot:false}))sink.push("synthetic");};
 await send();e.b.measurement.revokedAt=now;await send();assert.deepEqual(sink,["synthetic"]);assert.ok(await r.readAudience(e.handle));
 e.b.display.revokedAt=now;await send();assert.deepEqual(sink,["synthetic"]);
});
