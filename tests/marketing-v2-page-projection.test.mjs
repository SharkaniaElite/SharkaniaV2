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
const {createIsolatedPageProjection,decodeReviewedPublisherContent}=await import(await load("page-projection",{core,"page-routes":routes}));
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

function directoryFixture(n=4){
 const f=fixture(),base=structuredClone(f.snapshot);
 f.snapshot={partners:[],campaigns:[],permissions:[],creatives:[],assignments:[],enabledPlacements:["promotion_directory"]};
 for(let i=0;i<n;i++){
  const id=String(i).padStart(3,"0"),p="partner-"+id,c="campaign-"+id;
  f.snapshot.partners.push({...base.partners[0],id:p,slug:p});
  f.snapshot.campaigns.push({...base.campaigns[0],id:c,partnerId:p,revision:1});
  f.snapshot.permissions.push({...base.permissions[0],campaignId:c});
  f.snapshot.creatives.push({...base.creatives[0],id:"creative-"+id,campaignId:c,format:"card",width:720,height:405,revision:1});
  f.snapshot.assignments.push({...base.assignments[0],id:"assignment-"+id,campaignId:c,placement:"promotion_directory",priority:n-i});
 }
 return f;
}
test("dedicated directory projects several eligible partners in one snapshot, deterministic priority and earliest expiry",async()=>{
 const f=directoryFixture();
 // Deny one, duplicate partner on another and keep lower-priority alternative.
 f.snapshot.permissions[1].advertising="denied";
 f.snapshot.campaigns[2].partnerId=f.snapshot.campaigns[0].partnerId;
 f.snapshot.permissions[3].legalReviewDueAt="2026-12-05T12:00:03Z";
 const r=await f.run("/promociones");
 assert.deepEqual(r.pieces.map(p=>p.campaignId),["campaign-000","campaign-003"]);
 assert.equal(r.validUntil,"2026-12-05T12:00:03.000Z");
 assert.deepEqual(f.calls,{audience:1,content:0,snapshot:1});
 assert.ok(r.pieces.every(p=>p.placement==="promotion_directory"&&p.telemetry?.campaignRevision===1));
 assert.equal(r.legacyFallback,false);
 for(const key of ["legal.example","permissions","approvedDestinationHosts","storage_path","verifiedAgeThreshold"])assert.ok(!JSON.stringify(r).includes(key));
 f.snapshot.assignments.reverse();
 assert.deepEqual((await f.run("/promociones")).pieces.map(p=>p.campaignId),r.pieces.map(p=>p.campaignId));
});
test("directory remains OFF by default, filters missing creative, and bounds cards without expanding other surfaces",async()=>{
 const f=directoryFixture(16);
 const {MARKETING_V2_DIRECTORY_CARD_LIMIT}=await import(core);
 assert.equal(MARKETING_V2_DIRECTORY_CARD_LIMIT,12);
 assert.equal((await f.run("/promociones")).pieces.length,12);
 f.snapshot.creatives[0].approved=false;
 assert.equal((await f.run("/promociones")).pieces[0].campaignId,"campaign-001");
 f.config.emergencyOff=true;assert.equal((await f.run("/promociones")).pieces.length,0);
 f.config.emergencyOff=false;delete f.config.enabled;assert.equal((await f.run("/promociones")).pieces.length,0);
 f.config.enabled=true;f.snapshot.enabledPlacements=["home_directory"];
 for(const a of f.snapshot.assignments)a.placement="home_directory";
 assert.equal((await f.run("/")).pieces.length,1);
});
test("directory requires fresh display evidence and rejects consent revocation after the shared snapshot",async()=>{
 const f=directoryFixture(3),e=evidenceFixture(),r=e.reader();
 f.providers.readAudience=()=>r.readAudience(e.handle);
 const project=createEvidenceBoundProjection(f.config,f.providers);
 assert.equal((await project("/promociones","desktop",f.handle)).pieces.length,3);
 f.providers.readSnapshot=async()=>{e.b.display.granted=false;return f.snapshot;};
 assert.equal((await project("/promociones","desktop",f.handle)).pieces.length,0);
});

const reviewedId="12345678-1234-4234-8234-123456789abc",reviewedPartner="12345678-1234-4234-8234-123456789abd";
const reviewedPath="/glosario/qa",reviewedEnd="2026-12-05T12:00:03.456789+00:00";
const reviewedDto={path:reviewedPath,family:"education",contentId:reviewedId,contextRevision:4,editoriallyRelevant:true,sponsorship:{kind:"none"},reviewUntil:reviewedEnd};
test("reviewed server decoder binds canonical family, UUID, revision, sponsorship and floored UTC expiry",()=>{
 const t=Date.parse(now),lease=t+15000;
 const decoded=decodeReviewedPublisherContent(reviewedDto,reviewedPath,lease,t);
 assert.deepEqual(decoded,{path:reviewedPath,family:"education",contentId:reviewedId,contextRevision:4,editoriallyRelevant:true,sponsorship:{kind:"none"},validUntil:"2026-12-05T12:00:03.456Z"});
 assert.equal(decodeReviewedPublisherContent(reviewedDto,reviewedPath,t+1000,t).validUntil,"2026-12-05T12:00:01.000Z");
 for(const patch of [{family:"article"},{path:"/glosario/other"},{contextRevision:0},{contextRevision:4.5},{contextRevision:"4"},{contextRevision:2147483648},{contentId:"forged"},{editoriallyRelevant:false},{reviewUntil:"2026-12-05T12:00:00Z"},{reviewUntil:"2026-11-31T12:00:00Z"},{reviewUntil:"2026-12-05T12:00:04"},{reviewUntil:"infinity"},{sponsorship:{kind:"none",partnerId:reviewedPartner}},{sponsorship:{kind:"exclusive",partnerId:reviewedPartner,partnerSlug:"wpt--global"}},{category:"forged"}])assert.equal(decodeReviewedPublisherContent({...reviewedDto,...patch},reviewedPath,lease,t),null,JSON.stringify(patch));
 for(const p of ["/ignition","/promociones/freeroll-diario","/promociones/ignition-bonus","/promociones/coinpoker","/glosario/qa?x=1"])assert.equal(decodeReviewedPublisherContent({...reviewedDto,path:p,family:"promotion_detail"},p,lease,t),null,p);
 for(const [p,f] of [["/tournament/qa","tournament"],["/clubs/qa","club"],["/leagues/qa","league"],["/academia/fundamentos/qa","education"],["/promociones/qa","promotion_detail"]]){
  const x={...reviewedDto,path:p,family:f,sponsorship:{kind:"exclusive",partnerId:reviewedPartner,partnerSlug:"wptglobal"}};
  assert.ok(decodeReviewedPublisherContent(x,p,lease,t),p);
  if(["club","league","promotion_detail"].includes(f))assert.equal(decodeReviewedPublisherContent({...x,sponsorship:{kind:"none"}},p,lease,t),null);
 }
});
function reviewedFixture(){
 const f=fixture();f.config.mode="publisher";
 f.content=decodeReviewedPublisherContent(reviewedDto,reviewedPath,Date.parse(now)+15000,Date.parse(now));
 f.audience={countryCode:"XY",verifiedAgeThreshold:null,declaredAgeThreshold:18,networkRisk:"unknown",validUntil:end};
 Object.assign(f.snapshot.partners[0],{slug:"wptglobal"});
 Object.assign(f.snapshot.campaigns[0],{revision:1});
 Object.assign(f.snapshot.permissions[0],{ageControlMethod:"declared_18",networkRiskMethod:"wpt_location_only"});
 Object.assign(f.snapshot.creatives[0],{format:"compact",width:728,height:90,revision:1,publisherEditorial:{title:"Reviewed",description:"",customText:"",customCode:"",sourceUrl:"https://source.example/terms",destinationUrl:"https://partner.example/details",reviewUntil:end}});
 Object.assign(f.snapshot.assignments[0],{placement:"education_end",contentId:reviewedId,creativeId:"i"});
 f.snapshot.enabledPlacements=["education_end"];return f;
}
test("reviewed publisher sends exact scope, denies generic or malformed snapshots and stale revision",async()=>{
 const f=reviewedFixture(),r=await f.run(reviewedPath);
 assert.equal(r.pieces.length,1);assert.equal(r.validUntil,"2026-12-05T12:00:03.456Z");assert.equal(f.scope.contextPath,reviewedPath);assert.equal(f.scope.contextRevision,4);
 const generic=reviewedFixture();delete generic.snapshot.assignments[0].contentId;assert.equal((await generic.run(reviewedPath)).pieces.length,0);
 const stale=reviewedFixture();delete stale.content.contextRevision;assert.equal((await stale.run(reviewedPath)).pieces.length,0);assert.equal(stale.calls.snapshot,0);
 const changed=reviewedFixture();changed.providers.readSnapshot=async()=>{changed.content={...changed.content,contextRevision:5};return changed.snapshot;};
 assert.equal((await createEvidenceBoundProjection(changed.config,changed.providers)(reviewedPath,"desktop",changed.handle)).pieces.length,0);
});
test("reviewed RPC adapters never forward browser content or sponsor fields and never fallback on error",async()=>{
 const {createIsolatedSnapshotReader}=await import(await load("page-snapshot-reader"));
 const {createIsolatedAssetProofReader}=await import(await load("page-asset-gate",{"page-projection":await load("page-projection",{core,"page-routes":routes})}));
 const calls=[],rpc=async(name,args)=>{calls.push([name,args]);return {data:null,error:true};};
 const snap=createIsolatedSnapshotReader(rpc),proof=createIsolatedAssetProofReader(rpc);
 const scope={countryCode:"XY",verifiedAgeThreshold:null,declaredAgeThreshold:18,networkRisk:"unknown",locationOnly:true,device:"desktop",placements:["education_end"],contentId:reviewedId,exclusivePartnerId:reviewedPartner,exclusivePartnerSlug:"wptglobal",contextPath:reviewedPath,contextRevision:4};
 assert.equal(await snap(scope),null);assert.equal(await proof(scope,reviewedId),null);
 const args={p_country:"XY",p_declared_age:18,p_device:"desktop",p_path:reviewedPath,p_placement:"education_end",p_context_revision:4};
 assert.deepEqual(calls,[["marketing_read_reviewed_publisher_snapshot",args],["marketing_read_reviewed_publisher_proof",{...args,p_creative:reviewedId}]]);
 for(const patch of [{contextRevision:undefined},{contextPath:undefined},{contextRevision:0},{contextPath:"/glosario/../qa"},{placements:["education_end","article_end"]},{locationOnly:undefined},{category:"forged"},{verifiedAgeThreshold:18}]){
  assert.equal(await snap({...scope,...patch}),null);assert.equal(await proof({...scope,...patch},reviewedId),null);
 }
 assert.equal(calls.length,2);
});
