// List-surface regression: no hosted traffic, real disposable Auth/RPC/Storage.
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {build} from "esbuild";
import {fileURLToPath} from "node:url";
import {runProjectionBrowserQA} from "./marketing-v2-page-browser.qa.mjs";

export async function runListSurfacePublisherQA({owner,svc,identity,anonKey,serviceKey,campaignId,cases,deniedPaths=[],reviewed=false,verifyContext}){
 assert.equal(process.env.GITHUB_ACTIONS,"true");
 assert.equal(process.env.QA_SUPABASE_URL,"http://127.0.0.1:54321");
 assert.equal(process.env.PGHOST,"127.0.0.1");assert.equal(process.env.PGPORT,"55432");
 const local=process.env.QA_SUPABASE_URL,host="https://nhpjzywfzljtlqaigzed.supabase.co",secret="7".repeat(64);
 const q=v=>"'"+String(v).replaceAll("'","''")+"'",sqlText=v=>v===null?"null":q(v);
 const ok=r=>{assert.ok(!r.error,r.error?.message);return r.data;};
 const bundle=async relative=>{
  const b=await build({entryPoints:[fileURLToPath(new URL(relative,import.meta.url))],bundle:true,platform:"browser",format:"esm",target:"es2022",write:false,logLevel:"silent"});
  return import("data:text/javascript;base64,"+Buffer.from(b.outputFiles[0].text).toString("base64"));
 };
 const {createPublisherEdgeHandler}=await bundle("../scripts/marketing-v2-public-edge/runtime.ts");
 const {handleMarketingV2Request}=await bundle("../functions/api/marketing-v2/[[path]].ts");
 const {CONSENT_NOTICES,noticeDigest}=await bundle("../src/lib/marketing-v2/consent-client.ts");
 const actor=await identity(),authCaps=new Set(),guestCaps=new Set();
 const previous=JSON.parse(owner("select jsonb_agg(to_jsonb(p) order by purpose) from marketing_v2_private.consent_policy p"));
 const storage=JSON.parse(owner("select to_jsonb(p) from marketing_v2_private.measurement_storage_control p where singleton"));
 const guestPolicy=owner("select enabled::text from marketing_v2_private.guest_measurement_policy where singleton");
 let live=true;
 const actualEdge=createPublisherEdgeHandler({url:host,anonKey,serviceKey,relaySecret:secret,enabled:()=>live,contextualEnabled:()=>true,guestMeasurementEnabled:()=>true},async(input,init)=>{
  const u=new URL(input);assert.equal(u.origin,host);
  assert.match(u.pathname,/^\/(?:auth\/v1\/user|rest\/v1\/rpc\/marketing_(?:read_(?:consent|publisher_content|publisher_snapshot|declared_asset_proof|reviewed_publisher_snapshot|reviewed_publisher_proof)|issue_publisher_measurement|record_publisher_measurement|issue_guest_measurement|record_guest_measurement|withdraw_guest_measurement)|storage\/v1\/object\/authenticated\/marketing-v2-drafts\/[a-f0-9-]{36}\/[a-f0-9-]{36}\.png)$/);
  return fetch(local+u.pathname,init);
 });
 const relay=async(input,init)=>{
  assert.equal(input,host+"/functions/v1/marketing-v2-public");
  const command=JSON.parse(init.body),headers=new Headers(init.headers);
  assert.equal(headers.get("apikey"),anonKey);
  assert.equal(headers.get("authorization"),command.contextual===true?"Bearer "+anonKey:actor.headers.Authorization);
  return actualEdge(new Request(input,init));
 };
 const env={MARKETING_V2_PUBLIC_ENABLED:"true",MARKETING_V2_CONTEXTUAL_ENABLED:"true",MARKETING_V2_GUEST_MEASUREMENT_ENABLED:"true",MARKETING_V2_PUBLIC_RELAY_SECRET_HEX:secret,SUPABASE_URL:host,SUPABASE_ANON_KEY:anonKey};
 const request=async({path,device,route="page",guest=false,country="XY",method="GET",body,headers={}})=>{
  const r=new Request("https://sharkania.com/api/marketing-v2/"+route+"?"+new URLSearchParams({path,device}),{method,headers:{...(guest?{"x-sharkania-contextual":"1"}:{authorization:actor.headers.Authorization}),"x-sharkania-age-declaration":"18","user-agent":"Mozilla/5.0 QA List",...(body?{origin:"https://sharkania.com","content-type":"application/json"}:{}),...headers},...(body?{body}:{})});
  Object.defineProperty(r,"cf",{value:{country}});
  const response=await handleMarketingV2Request({request:r,env},relay);
  if(response.ok&&route==="page"){
   const dto=await response.clone().json();for(const p of dto.pieces)if(p.measurement?.capability)authCaps.add(p.measurement.capability);
  }
  if(response.ok&&guest&&method==="POST"&&JSON.parse(body).action==="grant"){
   const dto=await response.clone().json();guestCaps.add(dto.capability);
  }
  return response;
 };
 const events=(c,guest)=>JSON.parse(owner("select coalesce(jsonb_agg(e.event_name order by e.occurred_at),'[]'::jsonb) from marketing_v2_private.measurement_events e where e.campaign_id="+q(campaignId)+" and e.placement="+q(c.placement)+" and e.page_family="+q(c.family)+" and e.device_class="+q(c.device)+" and "+(guest?"":"not ")+"exists(select 1 from marketing_v2_private.guest_measurement_receipts r where r.admission_id=e.admission_id)"));
 try{
  for(const purpose of ["commercial_display","commercial_measurement"]){
   const notice=CONSENT_NOTICES[purpose],digest=await noticeDigest(purpose);
   owner("update marketing_v2_private.consent_policy set enabled=true,version="+q(notice.version)+",notice_sha256="+q(digest)+" where purpose="+q(purpose));
   const p=ok(await actor.client.rpc("marketing_prepare_consent",{p_purpose:purpose}));assert.ok(p?.prepareNonce);
   assert.ok(ok(await actor.client.rpc("marketing_grant_consent",{p_purpose:purpose,p_version:p.version,p_notice_sha256:p.noticeSha256,p_expected:p.prepareNonce})));
  }
  owner("update marketing_v2_private.measurement_storage_control set enabled=true,retain_seconds=600 where singleton; update marketing_v2_private.guest_measurement_policy set enabled=true where singleton");
  assert.equal(owner("select count(*) from marketing_v2_private.measurement_events where campaign_id="+q(campaignId)),"0","isolated empty campaign baseline");
  for(const guest of [false,true])for(const c of cases){
   const response=await request({...c,guest,headers:{"x-sharkania-renewal":"1"}});assert.equal(response.status,200,c.path+" "+c.device);
   const dto=await response.json();assert.equal(dto.pieces.length,1);
   const p=dto.pieces[0];assert.equal(p.campaignId,campaignId);assert.equal(p.creativeId,c.id);assert.equal(p.placement,c.placement);assert.equal(p.commercial.destinationUrl,c.destination);assert.equal(p.image.width,c.width);assert.equal(p.image.height,c.height);assert.equal(p.measurement,undefined);assert.equal(p.contextRevision,undefined);assert.equal(p.telemetry,undefined);
   const asset=await request({...c,guest,route:"asset/"+c.id});assert.equal(asset.status,200);assert.equal(asset.headers.get("content-type"),"image/png");
   assert.equal(createHash("sha256").update(Buffer.from(await asset.arrayBuffer())).digest("hex"),owner("select checksum from public.marketing_creatives where id="+q(c.id)));
   assert.equal((await request({...c,guest,route:"asset/"+c.id,device:c.device==="desktop"?"mobile":"desktop"})).status,404);
   assert.equal((await request({...c,guest,country:"ZZ"})).status,404);
   assert.equal((await request({...c,guest,path:"/ranking/qa"})).status,404);
   assert.equal((await request({...c,guest,path:"/blog"})).status,404);
  }
  for(const guest of [false,true])for(const path of deniedPaths){
   const sidebar=reviewed?cases[0]:cases.find(c=>c.placement==="article_sidebar");assert.ok(sidebar);
   assert.equal((await request({...sidebar,path,guest})).status,404);
   assert.equal((await request({...sidebar,path,guest,route:"asset/"+sidebar.id})).status,404);
  }
  if(verifyContext)await verifyContext(request);
  live=false;for(const guest of [false,true])assert.equal((await request({...cases[0],guest})).status,404);live=true;
  console.log("PASS: list Pages/Edge signed reads, exact private PC/mobile PNG, destination, country/device/path and OFF denials");
  for(const guest of [false,true]){
   await runProjectionBrowserQA({publisher:{listCases:cases,contextual:guest,guestMeasurement:guest,events:c=>events(c,guest),withdraw:async()=>assert.equal(ok(await actor.client.rpc("marketing_withdraw_consent",{p_purpose:"commercial_measurement"})),true)},protectedTransport:async req=>{
    const u=new URL(req.url),path=u.searchParams.get("path"),device=u.searchParams.get("device");
    assert.equal(u.origin,"https://sharkania.com");
    assert.ok(cases.some(c=>c.path===path&&c.device===device)||path==="/admin");
    assert.equal(req.headers.get("x-sharkania-contextual"),guest?"1":null);
    const headers=Object.fromEntries(["user-agent","x-sharkania-asset-sha256","x-sharkania-renewal"].filter(k=>req.headers.has(k)).map(k=>[k,req.headers.get(k)]));
    return request({path,device,guest,route:u.pathname.slice("/api/marketing-v2/".length),method:req.method,body:req.method==="POST"?await req.text():undefined,headers});
   }});
  }
  for(const guest of [false,true])for(const c of cases)assert.deepEqual(events(c,guest),["partner_promotion_impression","partner_promotion_click"]);
  assert.equal(owner("select count(*) from marketing_v2_private.measurement_events where campaign_id="+q(campaignId)),String(cases.length*4));
  console.log(reviewed?"PASS: all five reviewed surfaces signed Pages/Edge, private PNG, exact family/device durable Auth and voluntary guest measurements (20 browser cases, 40 events)":"PASS: all list surfaces exact family/device durable Auth and voluntary guest measurements");
 }finally{
  // Only synthetic campaign/admissions created by this helper. Restore local controls.
  const guestIds=[...guestCaps].map(c=>owner("select id from marketing_v2_private.guest_measurement_admissions where capability_sha256=encode(sha256(convert_to("+q(c)+",'UTF8')),'hex')")).filter(Boolean);
  const allIds=[...authCaps,...guestIds];owner("delete from marketing_v2_private.measurement_events where campaign_id="+q(campaignId));
  if(allIds.length){const ids=allIds.map(q).join(",");owner("delete from marketing_v2_private.measurement_admission_keys where id in ("+ids+"); delete from marketing_v2_private.publisher_measurement_admissions where id in ("+ids+")");}
  if(guestIds.length){const ids=guestIds.map(q).join(",");owner("delete from marketing_v2_private.guest_measurement_receipts where admission_id in ("+ids+");delete from marketing_v2_private.guest_measurement_admissions where id in ("+ids+")");}
  for(const p of previous)owner("update marketing_v2_private.consent_policy set enabled="+p.enabled+",version="+sqlText(p.version)+",notice_sha256="+sqlText(p.notice_sha256)+" where purpose="+q(p.purpose));
  owner("update marketing_v2_private.measurement_storage_control set enabled="+storage.enabled+",retain_seconds="+(storage.retain_seconds??"null")+" where singleton; update marketing_v2_private.guest_measurement_policy set enabled="+guestPolicy+" where singleton");
  ok(await actor.client.auth.signOut());
 }
}
