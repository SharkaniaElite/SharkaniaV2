import assert from "node:assert/strict";
import {test} from "node:test";
import {readFileSync} from "node:fs";
import ts from "typescript";
function load(name,imports={}){
 let js=ts.transpileModule(readFileSync(new URL("../src/lib/marketing-v2/"+name+".ts",import.meta.url),"utf8"),{compilerOptions:{target:ts.ScriptTarget.ES2023,module:ts.ModuleKind.ESNext}}).outputText;
 for(const [from,to] of Object.entries(imports))js=js.replaceAll('"./'+from+'"','"'+to+'"');
 return "data:text/javascript;base64,"+Buffer.from(js).toString("base64");
}
const core=load("core"),routes=load("page-routes"),analytics=load("analytics",{core});
const {createIsolatedPageProjection}=await import(load("page-projection",{core,"page-routes":routes}));
const {reconcileIsolatedEditorialSelection:reconcile}=await import(load("isolated-editorial-reconciliation",{"editorial-draft-contract":load("editorial-draft-contract"),analytics}));
const {createIsolatedAnalyticsAdmission}=await import(load("analytics-admission",{analytics}));
const id=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const start="2026-12-01T00:00:00Z",end="2026-12-31T00:00:00Z",path="/noticias/qa";
const imp="partner_promotion_impression",click="partner_promotion_click";
function fixture(){
 let now=Date.parse("2026-12-08T12:00:00Z"),generation="grant1",measurement=true;
 const contentId=id(90);
 const generic={id:id(1),campaignId:id(2),partnerId:id(3),placement:"article_mid",contentId:null,priority:100,desktop:id(4),mobile:id(5),enabled:false};
 const exact={...generic,id:id(6),campaignId:id(7),partnerId:id(8),contentId,priority:0,desktop:id(9),mobile:id(10)};
 const proposals=[generic,exact],pieces=proposals.flatMap(p=>["desktop","mobile"].map(device=>({id:p[device],campaignId:p.campaignId,device,format:"billboard",width:device==="desktop"?970:640,height:device==="desktop"?250:200,approved:false,
 editorial:{title:"Synthetic "+device,description:"Synthetic description",sourceUrl:"https://terms.example/"+device,destinationUrl:"https://"+(p===exact?"selected":"generic")+".example/"+device+"?private=NEVER",verifiedOn:"2026-12-01",reviewBy:"2026-12-31",customText:"Synthetic text",customCode:device==="desktop"?"PC-SYNTHETIC":""}})));
 const snapshot={partners:proposals.map(p=>({id:p.partnerId,active:true,slug:p===exact?"selected":"generic",approvedDestinationHosts:[p===exact?"selected.example":"generic.example"]})),
 campaigns:proposals.map(p=>({id:p.campaignId,partnerId:p.partnerId,status:"approved",title:"Campaign fallback",disclosure:"Synthetic disclosure",sourceUrl:"https://terms.example/campaign",destinationUrl:"https://"+(p===exact?"selected":"generic")+".example/campaign",startsAt:start,endsAt:end,documentedIndefinite:false,verifiedAt:start,reviewDueAt:end,minAge:18,revision:1})),
 permissions:proposals.map(p=>({campaignId:p.campaignId,countryCode:"XY",advertising:"allowed",operatorEligible:true,evidenceUrl:"https://evidence.example/synthetic",legalReviewedAt:start,legalReviewDueAt:end})),
 creatives:pieces.map(p=>({id:p.id,campaignId:p.campaignId,device:p.device,format:p.format,width:p.width,height:p.height,approved:true,src:"https://assets.example/"+p.id+".png",alt:"Synthetic",revision:2})),
 assignments:proposals.flatMap(p=>["desktop","mobile"].map((d,i)=>({id:p.id+"-"+i,campaignId:p.campaignId,placement:p.placement,enabled:true,priority:p.priority,...(p.contentId?{contentId:p.contentId}:{}),creativeId:p[d]}))),enabledPlacements:["article_mid"]};
 const config={mode:"isolated",enabled:true,emergencyOff:false,approvedAssetHosts:["assets.example"]};
 const f={contentId,proposals,pieces,snapshot,exact,generic,exclusivePartnerId:null,now:()=>now,advance:n=>now+=n,withdraw:()=>{measurement=false;generation="grant2";}};
 const project=createIsolatedPageProjection(config,{now:()=>new Date(now).toISOString(),readAudience:async()=>({countryCode:"XY",verifiedAgeThreshold:21,validUntil:end}),readContent:async()=>({path,family:"article",contentId,sponsorship:f.exclusivePartnerId?{kind:"exclusive",partnerId:f.exclusivePartnerId,partnerSlug:f.exclusivePartnerId===exact.partnerId?"selected":"generic"}:{kind:"none"},validUntil:end,articleLength:"long"}),readSnapshot:async()=>snapshot});
 f.input=async device=>({mode:"isolated",now,contentId,device,placement:"article_mid",exclusivePartnerId:f.exclusivePartnerId,proposals,pieces,projection:await project(path,device,{}),approvedDestinationHosts:["selected.example"]});
 f.run=async device=>reconcile(await f.input(device));
 f.admission=createIsolatedAnalyticsAdmission({now:()=>now,read:async(h,scope)=>{const r=await f.run("desktop");return h==="fixture"&&measurement&&r?.privateMeasurement?{session:"fixture",generation,scope,selection:r.privateMeasurement,measurement:{allowed:true,validUntil:r.privateMeasurement.validUntil}}:null;}});
 return f;
}
test("B06 joins selected projection with exact editorial piece and device, with no public destination or inherited code",async()=>{
 const f=fixture();const pc=await f.run("desktop"),mobile=await f.run("mobile");
 assert.equal(pc.preview.creativeId,f.exact.desktop);assert.equal(mobile.preview.creativeId,f.exact.mobile);
 assert.equal(pc.preview.customCode,"PC-SYNTHETIC");assert.equal(mobile.preview.customCode,"");
 assert.equal(pc.privateMeasurement.destinationUrl,"https://selected.example/desktop?private=NEVER");
 assert.equal(mobile.privateMeasurement.destinationUrl,"https://selected.example/mobile?private=NEVER");
 assert.ok(!JSON.stringify([pc.preview,mobile.preview]).includes("https://"));
 f.exclusivePartnerId=f.exact.partnerId;assert.equal((await f.run("desktop")).preview.creativeId,f.exact.desktop);
 f.exclusivePartnerId=f.generic.partnerId;assert.equal(await f.run("desktop"),null);
});
test("B06 denies actual projection fallback when exact device is empty and rejects mismatched piece and unapproved destination",async()=>{
 const f=fixture();f.exact.mobile=null;f.snapshot.assignments=f.snapshot.assignments.filter(a=>a.creativeId!==id(10));
 const input=await f.input("mobile");assert.equal(input.projection.pieces[0].creativeId,f.generic.mobile);
 assert.equal(reconcile(input),null);
 const pc=await f.input("desktop");assert.equal(reconcile({...pc,projection:{...pc.projection,pieces:pc.projection.pieces.map(p=>({...p,partnerId:f.generic.partnerId}))}}),null);
 const e=f.pieces.find(p=>p.id===f.exact.desktop).editorial;e.destinationUrl="https://other.example/";assert.equal(await f.run("desktop"),null);
 e.destinationUrl="";const empty=await f.run("desktop");assert.equal(empty.preview.destinationConfigured,false);assert.equal(empty.privateMeasurement,null);
});
test("B06 synthetic admission uses selected piece destination, versions and revocation without raw URL leakage or real sink",async()=>{
 const f=fixture();try{
  const cap=await f.admission.issue("fixture","nav1");assert.ok(cap);
  f.advance(1000);assert.equal(await f.admission.accept("fixture",{capability:cap,event:imp}),true);
  assert.equal(await f.admission.accept("fixture",{capability:cap,event:click}),true);
  const events=f.admission.syntheticEvents();assert.equal(events.length,2);assert.equal(events[1].properties.creative_id,f.exact.desktop);
  assert.equal(events[1].properties.destination_host,"selected.example");assert.equal(events[1].properties.creative_revision,2);
  assert.equal(events[1].properties.impression_id,events[0].event_id);assert.ok(!JSON.stringify(events).includes("NEVER"));
  assert.equal(await f.admission.accept("fixture",{capability:cap,event:click}),false);
  const second=await f.admission.issue("fixture","nav2");assert.ok(second);f.withdraw();
  assert.equal(await f.admission.accept("fixture",{capability:second,event:click}),false);
  assert.equal(f.admission.syntheticEvents().length,2);
 }finally{f.admission.dispose();}
});
