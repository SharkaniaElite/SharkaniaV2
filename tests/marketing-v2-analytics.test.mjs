import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import ts from "typescript";
function load(name,imports={}){
 let js=ts.transpileModule(readFileSync(new URL("../src/lib/marketing-v2/"+name+".ts",import.meta.url),"utf8"),{compilerOptions:{target:ts.ScriptTarget.ES2023,module:ts.ModuleKind.ESNext}}).outputText;
 for(const [from,to] of Object.entries(imports))js=js.replaceAll('"./'+from+'"','"'+to+'"');
 return "data:text/javascript;base64,"+Buffer.from(js).toString("base64");
}
const {createPageTelemetry}=await import(load("analytics",{core:load("core")}));
const {aggregateMarketingEvents}=await import(load("analytics-report"));
const good={ratio:0.5,documentVisible:true,rendered:true,imageReady:true};
function fixture(){
 const env={enabled:true,consent:true,host:"sharkania.com",protocol:"https:",preview:false,development:false,bot:false,eligible:true};
 const base=Date.parse("2026-12-05T12:00:00Z");
 const m={campaignId:"00000000-0000-4000-8000-000000000001",creativeId:"00000000-0000-4000-8000-000000000002",campaignRevision:1,creativeRevision:2,partner:"synthetic",placement:"article_mid",family:"article",device:"desktop",validUntil:base+20000,destinationUrl:"https://partner.example/path?secret=NEVER&email=private@example.test",termsUrl:"https://terms.example/secret?q=NEVER",approvedHosts:["partner.example"],account:"NEVER"};
 const f={env,m,base,time:0,events:[],seq:0};
 f.tracker=createPageTelemetry({environment:()=>f.env,wallNow:()=>base+f.time,monotonicNow:()=>f.time,newId:()=>"00000000-0000-4000-8000-"+String(++f.seq).padStart(12,"0"),emit:e=>f.events.push(e)});
 f.sample=(time,v=good,meta=m)=>{f.time=time;f.tracker.sample(meta,v);};
 f.expose=(start=0,meta=m)=>{for(let t=start;t<=start+1000;t+=100)f.sample(t,good,meta);};
 f.click=(type="affiliate",meta=m,interaction={trusted:true,visible:true})=>f.tracker.click(meta,type,interaction);
 return f;
}
test("privacy gates deny unknown consent, preview, bots and unofficial hosts",()=>{
 for(const patch of [{enabled:false},{consent:false},{consent:undefined},{eligible:false},{host:"www.sharkania.com"},{host:"localhost"},{host:"sharkania.com.evil.example"},{protocol:"http:"},{preview:true},{development:true},{bot:true},{bot:null}]){
 const f=fixture();Object.assign(f.env,patch);f.expose();f.click();assert.equal(f.events.length,0,JSON.stringify(patch));}
});
test("continuous half-visible 1000ms; no duplicate across device variants",()=>{
 const f=fixture();for(let t=0;t<1000;t+=100)f.sample(t);assert.equal(f.events.length,0);f.sample(1000);assert.equal(f.events.length,1);
 f.expose(1100);f.expose(2200,{...f.m,device:"mobile",creativeId:"00000000-0000-4000-8000-000000000003"});assert.equal(f.events.length,1);
});
test("hidden, unloaded, subthreshold, sample gap and consent revocation reset timer",()=>{
 for(const bad of [{ratio:0.49},{documentVisible:false},{rendered:false},{imageReady:false}]){
 const f=fixture();for(let t=0;t<=500;t+=100)f.sample(t);f.sample(600,{...good,...bad});for(let t=700;t<1700;t+=100)f.sample(t);assert.equal(f.events.length,0);f.sample(1700);assert.equal(f.events.length,1);}
 const f=fixture();f.sample(0);f.sample(1000);assert.equal(f.events.length,0);f.env.consent=false;f.sample(1100);f.env.consent=true;f.expose(1200);assert.equal(f.events.length,1);
});
test("metadata must be eligible, scoped and current; exact approved destination",()=>{
 for(const patch of [{validUntil:0},{placement:"article_sidebar",device:"mobile"},{family:"account"},{campaignRevision:0},{creativeId:"email@example.test"},{destinationUrl:"https://partner.example.evil.example/x"},{termsUrl:"javascript:alert(1)"}]){
 const f=fixture();Object.assign(f.m,patch);f.expose();f.click();assert.equal(f.events.length,0);}
});
test("allowlisted event payload; legacy name/fields; no URL, query or identity; terms separate",()=>{
 const f=fixture();f.expose();f.click();f.click();f.click("official_terms");f.click("official_terms");
 assert.deepEqual(f.events.map(e=>e.event),["partner_promotion_impression","partner_promotion_click","partner_promotion_terms_click"]);
 const p=f.events[1].properties;assert.equal(p.destination_host,"partner.example");assert.equal(p.$pathname,"/:category/:slug");assert.equal(p.$device_type,"Desktop");assert.equal(p.impression_id,f.events[0].event_id);
 assert.equal(f.events[2].properties.destination_type,"official_terms");
 const json=JSON.stringify(f.events);for(const s of ["NEVER","private@example.test","https://","account","secret","distinct_id","user_id"])assert.ok(!json.includes(s),s);
 f.tracker.dispose();f.click();assert.equal(f.events.length,3);
});
test("early click is separate; untrusted click denied; no duplicate on consent regrant",()=>{
 const f=fixture();f.click("affiliate",f.m,{trusted:false,visible:true});assert.equal(f.events.length,0);f.click();assert.equal(f.events[0].properties.visible_impression,false);f.expose();f.click();assert.equal(f.events.length,2);
 f.env.consent=false;f.click("official_terms");f.env.consent=true;f.click("official_terms");assert.equal(f.events.length,3);
});
test("CTR only comparable impressions, deduped; legacy excluded; zero denominator null",()=>{
 const f=fixture();f.expose();f.click();f.click("official_terms");
 const early=fixture();early.seq=20;early.click();
 const variant=fixture();variant.seq=40;variant.expose();variant.click("affiliate",{...variant.m,device:"mobile"});
 const rows=aggregateMarketingEvents([...f.events,...f.events,...early.events,...variant.events,{...f.events[0],event_id:"legacy",properties:{...f.events[0].properties,schema_version:1}}],"2026-12-05T00:00:00Z","2026-12-06T00:00:00Z");
 assert.deepEqual(rows,[{campaign_id:f.m.campaignId,placement:"article_mid",impressions:2,qualified_clicks:1,other_clicks:2,terms_clicks:1,ctr:0.5}]);
 assert.equal(aggregateMarketingEvents(early.events,"2026-12-05T00:00:00Z","2026-12-06T00:00:00Z")[0].ctr,null);
 assert.deepEqual(aggregateMarketingEvents(f.events,"2026-12-06T00:00:00Z","2026-12-07T00:00:00Z"),[]);
});

test("consent withdrawal breaks impression linkage without repeating impression",()=>{
 const f=fixture();f.expose();f.env.consent=false;f.tracker.withdrawConsent();
 f.env.consent=true;f.expose(1200);f.click();assert.equal(f.events.length,2);assert.equal(f.events[1].properties.impression_id,null);
});
test("creative or revision change during exposure restarts timer",()=>{
 const f=fixture();for(let t=0;t<=500;t+=100)f.sample(t);
 const m={...f.m,creativeRevision:3};
 for(let t=600;t<1600;t+=100)f.sample(t,good,m);assert.equal(f.events.length,0);
 f.sample(1600,good,m);assert.equal(f.events.length,1);assert.equal(f.events[0].properties.creative_revision,3);
});
test("cohort boundary assigns matched click to original impression rather than next day",()=>{
 const f=fixture();f.expose();f.time=1500;f.click();
 const a=aggregateMarketingEvents(f.events,"2026-12-05T12:00:00Z","2026-12-05T12:00:01.200Z");
 const b=aggregateMarketingEvents(f.events,"2026-12-05T12:00:01.200Z","2026-12-05T12:01:00Z");
 assert.equal(a[0].qualified_clicks,1);assert.deepEqual(b,[]);
});
