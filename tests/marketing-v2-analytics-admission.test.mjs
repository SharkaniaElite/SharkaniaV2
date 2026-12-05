import assert from "node:assert/strict";
import {test} from "node:test";
import {readFileSync} from "node:fs";
import ts from "typescript";
function load(name,imports={}){
 let js=ts.transpileModule(readFileSync(new URL("../src/lib/marketing-v2/"+name+".ts",import.meta.url),"utf8"),{compilerOptions:{target:ts.ScriptTarget.ES2023,module:ts.ModuleKind.ESNext}}).outputText;
 for(const [from,to] of Object.entries(imports))js=js.replaceAll('"./'+from+'"','"'+to+'"');
 return "data:text/javascript;base64,"+Buffer.from(js).toString("base64");
}
const {createIsolatedAnalyticsAdmission}=await import(load("analytics-admission",{analytics:load("analytics",{core:load("core")})}));
const imp="partner_promotion_impression",click="partner_promotion_click",terms="partner_promotion_terms_click";
function fixture(timeout=1500){
 let time=Date.parse("2026-12-05T12:00:00Z"),reads=0,allowed=true,gen="grant1",delay=null;
 const selection={campaignId:"00000000-0000-4000-8000-000000000001",creativeId:"00000000-0000-4000-8000-000000000002",campaignRevision:1,creativeRevision:2,partner:"synthetic",placement:"article_mid",family:"article",device:"desktop",validUntil:time+15000,destinationUrl:"https://partner.example/path?private=NEVER",termsUrl:"https://terms.example/secret",approvedHosts:["partner.example"]};
 const f={selection,advance:n=>time+=n,allow:v=>allowed=v,generation:v=>gen=v,delay:v=>delay=v,reads:()=>reads};
 f.a=createIsolatedAnalyticsAdmission({now:()=>time,read:async(handle,scope,signal)=>{reads++;if(delay)await delay(signal);return allowed&&["sessionA","sessionB"].includes(handle)?{session:handle,generation:gen,scope,selection:{...selection},measurement:{allowed:true,validUntil:selection.validUntil}}:null;}},timeout);
 f.issue=(scope="nav1",h="sessionA")=>f.a.issue(h,scope);
 f.send=(capability,event=click,h="sessionA")=>f.a.accept(h,{capability,event});
 return f;
}
test("server canonical metadata, early click, no client identity or raw URL, replay and concurrent dedup",async()=>{
 const f=fixture(),cap=await f.issue();assert.ok(cap);assert.equal(await f.issue(),null);
 assert.equal(await f.send(cap,imp),false);
 assert.equal(await f.a.accept("sessionA",{capability:cap,event:click,properties:{campaign_id:"forged"}}),false);
 assert.equal(await f.send(cap,click,"sessionB"),false);
 assert.equal(await f.send(cap,click),true);f.advance(1000);
 assert.equal((await Promise.all([f.send(cap,imp),f.send(cap,imp)])).filter(Boolean).length,1);
 assert.equal(await f.send(cap,terms),true);assert.equal(await f.send(cap,terms),false);
 const e=f.a.syntheticEvents();assert.equal(e.length,3);assert.equal(e[0].properties.impression_id,null);assert.equal(e[2].properties.impression_id,e[1].event_id);
 assert.equal(e[2].properties.destination_type,"official_terms");assert.equal(e[0].properties.campaign_revision,1);
 for(const forbidden of ["NEVER","sessionA",cap,"https://","grant1","nav1"])assert.ok(!JSON.stringify(e).includes(forbidden));
 e.length=0;assert.equal(f.a.syntheticEvents().length,3);
});
test("current eligibility, generation, selection and expiry fail closed",async()=>{
 for(const mutate of [f=>f.generation("grant2"),f=>f.selection.creativeRevision++,f=>f.selection.campaignRevision++,f=>f.selection.destinationUrl="https://partner.example/changed",f=>f.advance(15000)]){
  const f=fixture(),cap=await f.issue();mutate(f);assert.equal(await f.send(cap),false);assert.equal(f.a.syntheticEvents().length,0);
 }
 const f=fixture(),cap=await f.issue();f.allow(false);assert.equal(await f.send(cap),false);f.generation("grant2");f.allow(true);assert.equal(await f.send(cap),false);
});
test("active deadline, cooperative abort, late response discarded; disposed instance denies",async()=>{
 const f=fixture(30),cap=await f.issue();let release,signal;
 f.delay(s=>{signal=s;return new Promise(r=>release=r);});
 assert.equal(await f.send(cap),false);assert.equal(signal.aborted,true);release();await new Promise(r=>setImmediate(r));assert.equal(f.a.syntheticEvents().length,0);
 f.delay(null);f.a.dispose();assert.equal(await f.issue(),null);assert.equal(await f.send(cap),false);
});
test("bounded per-session and global attempts, no extra source reads after global limit",async()=>{
 const f=fixture();for(let i=0;i<24;i++)assert.ok(await f.issue("nav"+i));
 assert.equal(await f.issue("nav24"),null);
 for(let i=0;i<100;i++)await f.issue("extra"+i);
 const reads=f.reads();assert.equal(reads,120);assert.equal(await f.issue("last"),null);assert.equal(f.reads(),reads);
});
test("post-impression click only links to server receipt; deny stale scope and clock regression",async()=>{
 const f=fixture(),cap=await f.issue();f.advance(1000);assert.equal(await f.send(cap,imp),true);assert.equal(await f.send(cap),true);
 const e=f.a.syntheticEvents();assert.equal(e[1].properties.impression_id,e[0].event_id);
 f.advance(-2000);assert.equal(await f.send(cap,terms),false);
});
