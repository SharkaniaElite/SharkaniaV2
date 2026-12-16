// Disposable Supabase only; no real users, notices, markets, events or production access.
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {randomUUID,createHash} from "node:crypto";
import {spawn,spawnSync} from "node:child_process";
import {createClient} from "@supabase/supabase-js";
import ts from "typescript";
import {build} from "esbuild";
import {fileURLToPath} from "node:url";
import {boundedRead} from "../scripts/marketing-v2-local/bounded-read.mjs";
import {runProjectionBrowserQA} from "./marketing-v2-page-browser.qa.mjs";
import {runListSurfacePublisherQA} from "./marketing-v2-list-surfaces.qa.mjs";
import {runReviewedPublisherQA} from "./marketing-v2-reviewed-publisher.qa.mjs";
import {runSurfaceProposalQA} from "./marketing-v2-surface-proposals.qa.mjs";
assert.equal(process.env.GITHUB_ACTIONS,"true");
assert.equal(process.env.QA_SUPABASE_URL,"http://127.0.0.1:54321");
assert.equal(process.env.PGHOST,"127.0.0.1");assert.equal(process.env.PGPORT,"55432");assert.equal(process.env.PGDATABASE,"postgres");
const origin=process.env.QA_SUPABASE_URL,anonKey=process.env.QA_SUPABASE_ANON_KEY,serviceKey=process.env.QA_SUPABASE_SERVICE_ROLE_KEY;
const opts={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}};
const svc=createClient(origin,serviceKey,opts),anon=createClient(origin,anonKey,opts);
const ok=r=>{assert.ok(!r.error,r.error?.message);return r.data;};
async function identity(){
 const email=randomUUID()+"@example.test",password=randomUUID()+"Aa9!";
 const user=ok(await svc.auth.admin.createUser({email,password,email_confirm:true})).user;
 const client=createClient(origin,anonKey,opts);
 const session=ok(await client.auth.signInWithPassword({email,password})).session;
 assert.ok(session?.access_token);
 assert.equal(ok(await client.auth.getUser()).user.id,user.id);
 // Fixture token was validated by actual Auth. Session row is checked again inside private SQL.
 const sid=JSON.parse(Buffer.from(session.access_token.split(".")[1],"base64url").toString("utf8")).session_id;
 assert.match(sid,/^[a-f0-9-]{36}$/);
 return {client,userId:user.id,sessionId:sid,headers:{apikey:anonKey,Authorization:"Bearer "+session.access_token}};
}
function owner(sql){
 const r=spawnSync("psql",["-X","-qAt","-v","ON_ERROR_STOP=1","-c",sql],{encoding:"utf8"});
 assert.equal(r.status,0,r.stderr?.slice(0,1200));return r.stdout.trim();
}
const load=(name,imports={})=>{
 let js=ts.transpileModule(readFileSync(new URL("../src/lib/marketing-v2/"+name+".ts",import.meta.url),"utf8"),{compilerOptions:{target:ts.ScriptTarget.ES2023,module:ts.ModuleKind.ESNext}}).outputText;
 for(const [from,to] of Object.entries(imports))js=js.replaceAll('"./'+from+'"','"'+to+'"');
 return "data:text/javascript;base64,"+Buffer.from(js).toString("base64");
};
const display="commercial_display",measurement="commercial_measurement",notice="a".repeat(64),version="d1";
const player=await identity(),other=await identity(),subject={userId:player.userId,sessionId:player.sessionId};
const serviceHeaders={apikey:serviceKey,Authorization:"Bearer "+serviceKey};
const args=(p=display,s=subject)=>({p_subject:s.userId,p_session:s.sessionId,p_purpose:p});
const raw=(p=display,s=subject)=>svc.rpc("marketing_read_consent",args(p,s));
const prep=(p=display,c=player.client)=>c.rpc("marketing_prepare_consent",{p_purpose:p});
const grantArgs=(prepared,p=display,patch={})=>({p_purpose:p,p_version:prepared.version,p_notice_sha256:prepared.noticeSha256,p_expected:prepared.prepareNonce,...patch});
const grant=(prepared,p=display,c=player.client,patch={})=>c.rpc("marketing_grant_consent",grantArgs(prepared,p,patch));
const withdraw=(p=display,c=player.client)=>c.rpc("marketing_withdraw_consent",{p_purpose:p});
async function give(p=display){
 const prepared=ok(await prep(p));assert.ok(prepared?.prepareNonce);
 const gen=ok(await grant(prepared,p));assert.ok(gen);return gen;
}
const rpc=async(name,body,signal)=>{
 assert.ok(["marketing_read_consent","marketing_read_page_snapshot","marketing_read_asset_proof","marketing_read_declared_page_snapshot","marketing_read_declared_asset_proof"].includes(name));
 return {data:await boundedRead(origin,"/rest/v1/rpc/"+name,{headers:serviceHeaders,signal:signal??new AbortController().signal,body,limit:1048576}),error:null};
};
const {createPersistedConsentReader}=await import(load("persisted-consent"));
const readConsent=createPersistedConsentReader(rpc);
const {createAudienceEvidenceReader}=await import(load("audience-evidence"));
const core=load("core"),routes=load("page-routes"),projection=load("page-projection",{core,"page-routes":routes});
const evidenceProjection=load("evidence-projection",{"page-projection":projection});
const assetModule=load("page-asset-gate",{"page-projection":projection});
const {createBoundedEvidenceProjection,createBoundedEvidenceAssetGate}=await import(load("evidence-bound-io",{"evidence-projection":evidenceProjection,"page-asset-gate":assetModule}));
const {createIsolatedSnapshotReader}=await import(load("page-snapshot-reader"));
const {createIsolatedAssetProofReader}=await import(assetModule);
const readSnapshot=createIsolatedSnapshotReader(rpc),readProof=createIsolatedAssetProofReader(rpc);
const downloadPrivate=(proof,signal)=>boundedRead(origin,"/storage/v1/object/authenticated/marketing-v2-drafts/"+proof.path,{headers:serviceHeaders,signal:signal??new AbortController().signal,limit:proof.bytes});
const handle={opaque:true},config={mode:"isolated",enabled:true,emergencyOff:false,approvedAssetHosts:["assets.example"]};
const issuers=["qa-only"],policy={territories:[{countryCode:"XY",scope:"location_and_residence",minAge:21}],sessionIssuers:issuers,ageIssuers:issuers,locationIssuers:issuers,residenceIssuers:issuers,consentIssuers:["sharkania-consent-v2"],displayVersion:"d1",measurementVersion:"m1",requireConsentGeneration:true};
const source={now:()=>new Date().toISOString(),read:async(h,signal)=>{
 if(h!==handle)return null;
 const u=await boundedRead(origin,"/auth/v1/user",{headers:player.headers,signal,limit:65536});
 if(u?.id!==subject.userId||u.is_anonymous===true)return null;
 const d=await readConsent(subject,display,signal);if(!d)return null;
 const m=await readConsent(subject,measurement,signal);
 // Age, territory and residence remain deliberately synthetic.
 const bound={sessionId:subject.sessionId,issuer:"qa-only",issuedAt:new Date(Date.now()-1000).toISOString(),expiresAt:new Date(Date.now()+60000).toISOString(),revokedAt:null};
 return {session:{...bound,active:true},age:{...bound,threshold:21},location:{...bound,countryCode:"XY",networkRisk:"clear"},residence:{...bound,countryCode:"XY"},display:d,...(m?{measurement:m}:{})};
}};
const evidence=createAudienceEvidenceReader(source,policy);
const providers={now:source.now,readAudience:evidence.readAudience,readContent:async()=>{throw Error("unexpected content");},readSnapshot};
const path="/promociones",id="00000000-0000-4000-8000-000000004012";
const page=createBoundedEvidenceProjection(config,providers),asset=createBoundedEvidenceAssetGate(config,{...providers,readProof,downloadPrivate});
try{
 assert.equal(owner("select count(*) from marketing_v2_private.consent_policy where enabled"),"0");
 assert.equal(owner("select count(*) from marketing_v2_private.consent_state"),"0");
 assert.equal(owner("select count(*) from marketing_v2_private.consent_policy where not enabled and ttl_seconds=86400 and retain_seconds=2592000 and version is null and notice_sha256 is null"),"2");
 assert.equal(owner("select count(*) from marketing_v2_private.measurement_storage_control where not enabled and retain_seconds=2592000"),"1");
 assert.equal(owner("select (has_table_privilege('authenticated','marketing_v2_private.consent_state','SELECT') or has_table_privilege('service_role','marketing_v2_private.consent_state','UPDATE') or has_table_privilege('anon','marketing_v2_private.consent_policy','SELECT'))::text"),"false");
 assert.equal(ok(await prep()),null);assert.equal(ok(await raw()),null);
 assert.ok((await prep(display,anon)).error);assert.ok((await player.client.rpc("marketing_read_consent",args())).error);
 assert.ok((await svc.rpc("marketing_prepare_consent",{p_purpose:display})).error);
 owner("update marketing_v2_private.consent_policy set enabled=true,version=case purpose when 'commercial_display' then 'd1' else 'm1' end,notice_sha256='"+notice+"',ttl_seconds=600,retain_seconds=1200");
 const prepared=ok(await prep());assert.equal(prepared.version,version);assert.equal(prepared.noticeSha256,notice);
 assert.ok(prepared.prepareNonce);assert.equal(ok(await raw()),null,"preparation is not consent");
 assert.equal(ok(await grant(prepared,display,other.client)),null,"cross-account grant");
 assert.equal(ok(await grant(prepared,measurement)),null,"cross-purpose grant");
 assert.equal(ok(await grant(prepared,display,player.client,{p_notice_sha256:"b".repeat(64)})),null,"wrong notice");
 assert.equal(ok(await grant(prepared,display,player.client,{p_version:"wrong"})),null,"wrong version");
 const simultaneous=await Promise.all([grant(prepared),grant(prepared)]);const gens=simultaneous.map(ok);
 assert.equal(gens.filter(Boolean).length,1,"nonce must be consumed once");
 const first=gens.find(Boolean);assert.notEqual(first,prepared.prepareNonce);
 assert.equal(ok(await grant(prepared)),null,"replay rejected");
 const consentRecord=await readConsent(subject,display);assert.equal(consentRecord?.generation,first);
 assert.equal(await readConsent({userId:other.userId,sessionId:player.sessionId},display),null);
 assert.equal(await readConsent({userId:player.userId,sessionId:other.sessionId},display),null);
 assert.equal((await evidence.readAudience(handle))?.consentGeneration,first);
 assert.equal(await evidence.readMeasurement(handle),null);
 const mg=await give(measurement);const measured=await evidence.readMeasurement(handle);
 assert.equal(measured?.displayGeneration,first);assert.equal(measured?.measurementGeneration,mg);
 assert.equal(ok(await withdraw(measurement)),true);assert.equal(await evidence.readMeasurement(handle),null);
 assert.equal((await evidence.readAudience(handle))?.consentGeneration,first,"measurement withdrawal not display");
 // Policy edits and disable/re-enable invalidate both active grants and pending nonces.
 const pending=ok(await prep());owner("update marketing_v2_private.consent_policy set enabled=false where purpose='commercial_display'");
 assert.equal(await readConsent(subject,display),null);assert.equal(ok(await prep()),null);
 owner("update marketing_v2_private.consent_policy set enabled=true where purpose='commercial_display'");
 assert.equal(await readConsent(subject,display),null);assert.equal(ok(await grant(pending)),null);
 let current=await give();assert.notEqual(current,first);
 owner("update marketing_v2_private.publication_control set enabled=true,emergency_off=false");
 const initial=await page(path,"desktop",handle);assert.equal(initial.pieces.length,2);
 assert.equal(JSON.stringify(initial).includes(current),false,"generation must not leak in projection");
 assert.ok(await asset(path,"desktop",handle,id));
 // Reuse the real local Auth, persisted consent, SQL snapshot and byte gate.
 // Declaration is synthetic test input, NOT proof of age or an approved live issuer.
 const cid=initial.pieces.find(p=>p.creativeId===id)?.campaignId;assert.ok(cid);
 const declarationPolicy={...policy,territories:[{countryCode:"XY",scope:"location_and_residence",minAge:18,acceptPublisherDeclaration:true}],declarationIssuers:["qa-publisher-declaration"]};
 let declarationSession=subject.sessionId,declaredRisk="clear",includeResidence=true;
 const declarationSource={...source,read:async(h,signal)=>{
  const b=await source.read(h,signal);if(!b)return null;
  const {age,residence,...rest}=b;
  return {...rest,ageDeclaration:{...age,issuer:"qa-publisher-declaration",threshold:18,sessionId:declarationSession},location:{...rest.location,networkRisk:declaredRisk},...(includeResidence?{residence}:{})};
 }};
 const declarationReader=createAudienceEvidenceReader(declarationSource,declarationPolicy);
 const dp={...providers,readAudience:declarationReader.readAudience};
 const declarationPage=createBoundedEvidenceProjection(config,dp),declarationAsset=createBoundedEvidenceAssetGate(config,{...dp,readProof,downloadPrivate});
 const declarationArgs={p_country:"XY",p_declared_age:18,p_device:"desktop",p_placements:["promotion_directory"],p_content_id:null,p_category:null,p_sponsor_id:null,p_sponsor_slug:null};
 const rawDeclaration=()=>svc.rpc("marketing_read_declared_page_snapshot",declarationArgs);
 assert.equal(owner("select count(*) from public.marketing_market_permissions where age_control_method<>'verified'"),"0");
 assert.ok((await player.client.rpc("marketing_read_declared_page_snapshot",declarationArgs)).error);
 assert.ok((await anon.rpc("marketing_read_declared_asset_proof",{...declarationArgs,p_creative:id})).error);
 const declared=await declarationReader.readAudience(handle);assert.equal(declared?.verifiedAgeThreshold,null);assert.equal(declared?.declaredAgeThreshold,18);
 assert.equal((await declarationPage(path,"desktop",handle)).pieces.length,0);
 const originalMin=owner("select min_age from public.marketing_campaigns where id='"+cid+"'");
 try{
  owner("update public.marketing_market_permissions set age_control_method='declared_18' where campaign_id='"+cid+"' and country_code='XY'");
  assert.equal((await declarationPage(path,"desktop",handle)).pieces.length,0,"18 declaration must not satisfy 21");
  owner("update public.marketing_campaigns set min_age=18 where id='"+cid+"'");
  const ds=ok(await rawDeclaration());assert.equal(ds.campaigns.length,1);assert.equal(ds.campaigns[0].id,cid);assert.equal(ds.permissions[0].ageControlMethod,"declared_18");
  assert.equal((await declarationPage(path,"desktop",handle)).pieces.length,1);
  assert.ok(await declarationAsset(path,"desktop",handle,id));
  assert.equal(ok(await svc.rpc("marketing_read_declared_page_snapshot",{...declarationArgs,p_declared_age:21})),null);
  declarationSession=other.sessionId;assert.equal((await declarationPage(path,"desktop",handle)).pieces.length,0);declarationSession=subject.sessionId;
  declaredRisk="unknown";assert.equal((await declarationPage(path,"desktop",handle)).pieces.length,0);declaredRisk="clear";
  includeResidence=false;assert.equal((await declarationPage(path,"desktop",handle)).pieces.length,0);includeResidence=true;
  // Explicit narrow pilot exception. The renamed partner is an isolated synthetic row,
  // not a real partner, approval, VPN signal or live market.
  const riskPolicy={...declarationPolicy,territories:[{...declarationPolicy.territories[0],acceptUnknownNetworkRisk:true}]};
  const riskReader=createAudienceEvidenceReader(declarationSource,riskPolicy);
  const rp={...dp,readAudience:riskReader.readAudience};
  const riskPage=createBoundedEvidenceProjection(config,rp),riskAsset=createBoundedEvidenceAssetGate(config,{...rp,readProof,downloadPrivate});
  const partnerWhere=" where id=(select partner_id from public.marketing_campaigns where id='"+cid+"')";
  const originalSlug=owner("select slug from public.marketing_partners"+partnerWhere);
  // The disposable schema already seeds the canonical WPT slug. Temporarily
  // reserve it for the synthetic campaign fixture, then restore both rows.
  const seededWptId=owner("select id from public.marketing_partners where slug='wptglobal'");
  assert.match(seededWptId,/^[a-f0-9-]{36}$/);assert.notEqual(originalSlug,"wptglobal");
  const reservedSlug="qa-wpt-"+randomUUID();
  const seededWptWhere=" where id='"+seededWptId+"'";
  const unknownArgs={...declarationArgs,p_network_risk:"unknown"};
  declaredRisk="unknown";
  assert.equal((await riskReader.readAudience(handle))?.networkRisk,"unknown");
  assert.equal((await riskPage(path,"desktop",handle)).pieces.length,0,"strict market default");
  assert.equal(ok(await svc.rpc("marketing_read_declared_page_snapshot",unknownArgs)).campaigns.length,0);
  try{
   owner("update public.marketing_market_permissions set network_risk_method='wpt_location_only' where campaign_id='"+cid+"' and country_code='XY'");
   assert.equal((await riskPage(path,"desktop",handle)).pieces.length,0,"non-WPT excluded despite opt-in");
   owner("begin; update public.marketing_partners set slug='"+reservedSlug+"'"+seededWptWhere+" and slug='wptglobal'; update public.marketing_partners set slug='wptglobal'"+partnerWhere+"; commit;");
   const unknown=ok(await svc.rpc("marketing_read_declared_page_snapshot",unknownArgs));
   assert.equal(unknown.campaigns.length,1);assert.equal(unknown.permissions[0].networkRiskMethod,"wpt_location_only");
   assert.equal((await riskPage(path,"desktop",handle)).pieces.length,1);
   assert.ok(await riskAsset(path,"desktop",handle,id));
   // Exercise the actual Pages -> signed Edge handler -> real local Auth/RPC/Storage,
   // reusing this fixture. Only the Cloudflare cf property and hosted origin are
   // substituted by QA; no hosted traffic or extra emulator.
   const bundle=async relative=>{
    const b=await build({entryPoints:[fileURLToPath(new URL(relative,import.meta.url))],bundle:true,platform:"browser",format:"esm",target:"es2022",write:false,logLevel:"silent"});
    return import("data:text/javascript;base64,"+Buffer.from(b.outputFiles[0].text).toString("base64"));
   };
   const {createPublisherEdgeHandler}=await bundle("../scripts/marketing-v2-public-edge/runtime.ts");
   const {handleMarketingV2Request}=await bundle("../functions/api/marketing-v2/[[path]].ts");
   const {CONSENT_NOTICES,noticeDigest}=await bundle("../src/lib/marketing-v2/consent-client.ts");
   const {GUEST_MEASUREMENT_NOTICE:gn}=await bundle("../src/lib/marketing-v2/guest-measurement-notice.ts");
   assert.equal(createHash("sha256").update(gn.text,"utf8").digest("hex"),gn.sha256);
   await build({entryPoints:[fileURLToPath(new URL("../scripts/marketing-v2-public-edge/index.ts",import.meta.url))],bundle:true,platform:"browser",format:"esm",target:"es2022",write:false,logLevel:"silent"});
   const host="https://nhpjzywfzljtlqaigzed.supabase.co",secret="7".repeat(64);
   let live=true,lastIssueArgs,lastGuestIssueArgs,contextualLive=false,guestProbe=false,guestMeasurementLive=false;const guestReads=[];
   const actualEdge=createPublisherEdgeHandler({url:host,anonKey,serviceKey,relaySecret:secret,enabled:()=>live,contextualEnabled:()=>contextualLive,guestMeasurementEnabled:()=>guestMeasurementLive},async(input,init)=>{
    const u=new URL(input);assert.equal(u.origin,host);if(guestProbe)guestReads.push(u.pathname);
    assert.match(u.pathname,/^\/(?:auth\/v1\/user|rest\/v1\/rpc\/marketing_(?:read_(?:consent|publisher_content|publisher_snapshot|declared_asset_proof)|issue_publisher_measurement|record_publisher_measurement|issue_guest_measurement|record_guest_measurement|withdraw_guest_measurement)|storage\/v1\/object\/authenticated\/marketing-v2-drafts\/[a-f0-9-]{36}\/[a-f0-9-]{36}\.png)$/);
    if(u.pathname==="/rest/v1/rpc/marketing_issue_publisher_measurement")lastIssueArgs=JSON.parse(init.body);
    if(u.pathname==="/rest/v1/rpc/marketing_issue_guest_measurement")lastGuestIssueArgs=JSON.parse(init.body);
    return fetch(origin+u.pathname,init);
   });
   let tamper=false,relayCalls=0;
   const relay=async(input,init)=>{
    assert.equal(input,host+"/functions/v1/marketing-v2-public");relayCalls++;
    const outgoing=new Headers(init.headers);
    const command=JSON.parse(init.body);assert.equal(outgoing.get("apikey"),anonKey);assert.equal(outgoing.get("authorization"),command.contextual===true?"Bearer "+anonKey:player.headers.Authorization);
    if(tamper)outgoing.set("x-sharkania-relay-signature","0".repeat(64));
    return actualEdge(new Request(input,{...init,headers:outgoing}));
   };
   const transferHeaders=req=>Object.fromEntries(["x-sharkania-asset-sha256","x-sharkania-renewal"].filter(k=>req.headers.has(k)).map(k=>[k,req.headers.get(k)]));
   const env={MARKETING_V2_PUBLIC_ENABLED:"true",MARKETING_V2_PUBLIC_RELAY_SECRET_HEX:secret,SUPABASE_URL:host,SUPABASE_ANON_KEY:anonKey};
   const invoke=async(route="page",country="XY",declare=true,enabled=true,token=player.headers.Authorization,requestedPath=path,eventBody,ua="Mozilla/5.0 QA Publisher",extra={})=>{
    const request=new Request("https://sharkania.com/api/marketing-v2/"+route+"?"+new URLSearchParams({path:requestedPath,device:"desktop"}),{headers:{authorization:token,"cf-ipcountry":"XY","user-agent":ua,...(declare?{"x-sharkania-age-declaration":"18"}:{}),...(eventBody?{origin:"https://sharkania.com","content-type":"application/json"}:{}),...extra},...(eventBody?{method:"POST",body:JSON.stringify(eventBody)}:{})});
    if(country!==null)Object.defineProperty(request,"cf",{value:{country}});
    return handleMarketingV2Request({request,env:enabled?env:{}},relay);
   };
   const guestInvoke=async(route="page",country="XY",declare=true,device="desktop",pagesEnabled=true,withAuth=false,eventBody,ua="Mozilla/5.0 QA Guest",extra={})=>{
    const request=new Request("https://sharkania.com/api/marketing-v2/"+route+"?"+new URLSearchParams({path,device}),{headers:{"x-sharkania-contextual":"1","cf-ipcountry":"XY","user-agent":ua,...(declare?{"x-sharkania-age-declaration":"18"}:{}),...(withAuth?{authorization:player.headers.Authorization}:{}),...(eventBody?{origin:"https://sharkania.com","content-type":"application/json"}:{}),...extra},...(eventBody?{method:"POST",body:JSON.stringify(eventBody)}:{})});
    if(country!==null)Object.defineProperty(request,"cf",{value:{country}});
    return handleMarketingV2Request({request,env:{...env,MARKETING_V2_CONTEXTUAL_ENABLED:pagesEnabled?"true":"false",MARKETING_V2_GUEST_MEASUREMENT_ENABLED:guestMeasurementLive?"true":"false"}},relay);
   };
   const where=" where campaign_id='"+cid+"' and country_code='XY'";
   const articleId=randomUUID(),articleSlug="qa-publisher-"+articleId,articlePath="/noticias/"+articleSlug;
   const billboard="00000000-0000-4000-8000-000000004004";
   const assignmentWhere=" where campaign_id='"+cid+"' and placement_key='promotion_directory' and content_id is null and category is null";
   const restorePlacement=owner("select enabled from public.marketing_placements where key='article_end'")==="t";
   const mobileCard="00000000-0000-4000-8000-000000004014";
   const pieceWhere=" where id in ('"+id+"','"+billboard+"','"+mobileCard+"')";
   const setEditorial="update public.marketing_creatives set editorial_title='Exact piece',editorial_source_url='https://source.example/piece-terms',editorial_destination_url='https://partner.example/piece-only',editorial_verified_on=current_date-1,editorial_review_by=current_date+1,editorial_custom_code='PC-ONLY'"+pieceWhere;
   const clearEditorial="update public.marketing_creatives set editorial_title=null,editorial_source_url=null,editorial_destination_url=null,editorial_verified_on=null,editorial_review_by=null,editorial_custom_code=null"+pieceWhere;
   const newAssignment=randomUUID(),overrideAssignment=randomUUID();
   const restoredPath=cid+"/"+billboard+".png";let restoredAsset=false;
   try{
    const digest=await noticeDigest(display);
    owner("update marketing_v2_private.consent_policy set version='"+CONSENT_NOTICES[display].version+"',notice_sha256='"+digest+"' where purpose='commercial_display'");
    await give();
    owner(setEditorial+"; update public.marketing_assignments set explicit_device_selection=true,creative_id=null,desktop_creative_id='"+id+"'"+assignmentWhere);
    assert.equal((await invoke()).status,404,"location+residence required by default");
    owner("update public.marketing_market_permissions set publisher_territorial_scope='location_only'"+where);
    const before=relayCalls;
    assert.equal((await invoke("page",null)).status,404,"header country must not substitute cf");
    assert.equal((await invoke("page","XY",false)).status,404,"declaration missing");
    assert.equal((await invoke("page","XY",true,false)).status,404,"Pages OFF");
    assert.equal(relayCalls,before);
    assert.equal((await invoke("page","ZZ")).status,404);
    assert.equal((await invoke("page","US")).status,404);
    assert.equal((await invoke("page","XY",true,true,player.headers.Authorization,"/admin")).status,404);
    tamper=true;assert.equal((await invoke()).status,404);tamper=false;
    const real=await invoke();assert.equal(real.status,200);const dto=await real.json();
    assert.equal(dto.pieces.length,1);assert.equal(dto.pieces[0].creativeId,id);
    assert.equal(Object.hasOwn(dto.pieces[0],"destinationUrl"),false);
    assert.equal(dto.pieces[0].commercial.destinationUrl,"https://partner.example/piece-only");
    assert.equal(dto.pieces[0].commercial.sourceUrl,"https://source.example/piece-terms");
    assert.equal(dto.pieces[0].commercial.customCode,"PC-ONLY");
    assert.equal(dto.pieces[0].title,"Exact piece");
    assert.equal(dto.pieces[0].measurement,undefined,"display does not require measurement");
    const issue=async()=>{
     const response=await invoke();assert.equal(response.status,200);return (await response.json()).pieces[0].measurement;
    };
    const sendEvent=(capability,event,route="event/"+id,ua="Mozilla/5.0 QA Publisher")=>invoke(route,"XY",true,true,player.headers.Authorization,path,{capability,event},ua);
    const impression="partner_promotion_impression",click="partner_promotion_click",terms="partner_promotion_terms_click";
    const issuedCaps=[];
    try{
     const md=await noticeDigest(measurement);
     owner("update marketing_v2_private.consent_policy set version='"+CONSENT_NOTICES[measurement].version+"',notice_sha256='"+md+"' where purpose='commercial_measurement'");
     await give(measurement);
     assert.equal(await issue(),undefined,"storage OFF");
     owner("update marketing_v2_private.measurement_storage_control set enabled=true,retain_seconds=600");
     const bot=await invoke("page","XY",true,true,player.headers.Authorization,path,undefined,"HeadlessBot");
     assert.equal(bot.status,200);assert.equal((await bot.json()).pieces[0].measurement,undefined);
     const cap=await issue();assert.ok(cap?.capability);issuedCaps.push(cap.capability);
     assert.ok(Date.parse(cap.expiresAt)>Date.now()+15000&&Date.parse(cap.expiresAt)<=Date.now()+300000);
     assert.equal((await sendEvent(cap.capability,impression)).status,404,"too early");
     await new Promise(resolve=>setTimeout(resolve,1100));
     const accepted=await sendEvent(cap.capability,impression);assert.equal(accepted.status,200);assert.deepEqual(await accepted.json(),{accepted:true});
     assert.equal((await sendEvent(cap.capability,impression)).status,404,"persistent duplicate");
     assert.equal((await sendEvent(cap.capability,click,"event/"+id,"HeadlessBot")).status,404);
     assert.equal((await sendEvent(cap.capability,click)).status,200);
     assert.equal((await sendEvent(cap.capability,terms)).status,200);
     const stored=JSON.parse(owner("select jsonb_agg(to_jsonb(e)) from marketing_v2_private.measurement_events e where admission_id='"+cap.capability+"'"));
     assert.equal(stored.length,3);
     const im=stored.find(e=>e.event_name===impression);assert.ok(im);
     assert.ok(stored.every(e=>e.impression_id===im.event_id));
     assert.ok(stored.every(e=>e.campaign_id===cid&&e.creative_id===id&&e.placement==="promotion_directory"));
     assert.ok(!JSON.stringify(stored).includes(subject.userId)&&!JSON.stringify(stored).includes(subject.sessionId)&&!JSON.stringify(stored).includes("https://"));
     const cap2=await issue();assert.ok(cap2?.capability);issuedCaps.push(cap2.capability);
     assert.ok(lastIssueArgs?.p_scope);
     assert.equal(ok(await svc.rpc("marketing_issue_publisher_measurement",{...lastIssueArgs,p_deadline:new Date(Date.now()+10000).toISOString()})),null,"same session/navigation/placement/campaign scope cannot issue again");
     // Deterministic pressure fixture, not a throughput benchmark. Fill the
     // current and next minute in a rollback-only transaction; no minute rollover race.
     const q=v=>"'"+String(v).replaceAll("'","''")+"'";
     const issueSql="marketing_v2_private.issue_publisher_measurement("+[lastIssueArgs.p_subject,lastIssueArgs.p_session,lastIssueArgs.p_display,lastIssueArgs.p_measurement,lastIssueArgs.p_country,lastIssueArgs.p_path].map(q).join(",")+","+q(JSON.stringify(lastIssueArgs.p_meta))+"::jsonb,gen_random_uuid(),clock_timestamp()+interval '15 seconds')";
     const pressure=(count,actor)=>{
      const rate=actor?"encode(sha256(convert_to(jsonb_build_array("+q(subject.sessionId)+"::uuid,bucket)::text,'UTF8')),'hex')":"encode(sha256(convert_to(gen_random_uuid()::text,'UTF8')),'hex')";
      return owner("begin;with instant as (select clock_timestamp() ts),buckets as (select ts,floor(extract(epoch from ts)/60)::bigint+delta bucket from instant cross join generate_series(0,1) delta) insert into marketing_v2_private.publisher_measurement_admissions(id,binding_sha256,scope_sha256,rate_bucket,rate_sha256,storage_epoch,issued_at,expires_at,retain_until) select gen_random_uuid(),repeat('a',64),encode(sha256(convert_to(gen_random_uuid()::text,'UTF8')),'hex'),bucket,"+rate+",gen_random_uuid(),ts,ts+interval '10 seconds',ts+interval '30 seconds' from buckets cross join generate_series(1,"+count+");select ("+issueSql+" is null)::text;rollback;");
     };
     assert.equal(pressure(24,true),"true","per-session rate threshold");
     assert.equal(pressure(120,false),"true","global rate threshold");
     console.log("PASS: B06 persistent navigation scope dedup and transactional per-session/global rate ceilings");
     owner("update public.marketing_creatives set editorial_destination_url='https://partner.example/changed' where id='"+id+"'");
     assert.equal((await sendEvent(cap2.capability,click)).status,404,"exact URL change without host change invalidates capability");
     owner(setEditorial);
     assert.equal(ok(await withdraw(measurement)),true);
     assert.equal((await sendEvent(cap2.capability,click)).status,404,"measurement withdrawal");
     assert.equal(await issue(),undefined,"display stays on");
     await give(measurement);
     assert.equal((await sendEvent(cap2.capability,click)).status,404,"new consent generation cannot reuse old capability");
     assert.ok((await player.client.rpc("marketing_record_publisher_measurement",{p_subject:subject.userId,p_session:subject.sessionId,p_display:randomUUID(),p_measurement:randomUUID(),p_country:"XY",p_path:path,p_meta:{},p_capability:cap.capability,p_event:click})).error);
     assert.equal(owner("select has_table_privilege('service_role','marketing_v2_private.publisher_measurement_admissions','SELECT')::text"),"false");
     console.log("PASS: B06 signed publisher measurement ingress, visible-event delay, durable dedup, click linkage, exact destination, dual consent and bot exclusion");
     const browserCaps=[];
     await runProjectionBrowserQA({publisher:{
      events:()=>browserCaps.length?JSON.parse(owner("select coalesce(jsonb_agg(event_name order by occurred_at),'[]'::jsonb) from marketing_v2_private.measurement_events where admission_id in ("+browserCaps.map(q).join(",")+")")):[],
      withdraw:async()=>assert.equal(ok(await withdraw(measurement)),true)
     },protectedTransport:async req=>{
      const u=new URL(req.url),route=u.pathname.slice("/api/marketing-v2/".length);
      assert.equal(u.origin,"https://sharkania.com");assert.equal(u.searchParams.get("device"),"desktop");
      const requestedPath=u.searchParams.get("path");assert.equal(requestedPath,path);
      const body=req.method==="POST"?await req.json():undefined;
      const response=await invoke(route,"XY",true,true,player.headers.Authorization,requestedPath,body,req.headers.get("user-agent")??"",transferHeaders(req));
      if(route==="page"&&response.ok){const dto=await response.clone().json();for(const piece of dto.pieces){if(piece.measurement?.capability){const cap=piece.measurement.capability;assert.match(cap,/^[a-f0-9-]{36}$/);browserCaps.push(cap);issuedCaps.push(cap);}}}
      return response;
     }});
     await give(measurement);
    }finally{
     if(issuedCaps.length){const ids=issuedCaps.map(x=>"'"+x+"'").join(",");owner("delete from marketing_v2_private.measurement_events where admission_id in ("+ids+");delete from marketing_v2_private.measurement_admission_keys where id in ("+ids+");delete from marketing_v2_private.publisher_measurement_admissions where id in ("+ids+")");}
     owner("update marketing_v2_private.measurement_storage_control set enabled=false,retain_seconds=2592000;update marketing_v2_private.consent_policy set version='m1',notice_sha256='"+notice+"' where purpose='commercial_measurement'");
     ok(await withdraw(measurement));owner(setEditorial);
    }
    owner("update public.marketing_creatives set editorial_destination_url=null where id='"+id+"'");
    assert.equal((await invoke()).status,404,"empty per-piece destination cannot inherit campaign URL");
    owner("update public.marketing_creatives set editorial_destination_url='https://unapproved.example/forbidden' where id='"+id+"'");
    assert.equal((await invoke()).status,404,"unapproved destination host");
    owner(setEditorial);
    // The preceding projection QA intentionally removed this desktop fixture.
    // Recreate its exact PNG and verify against the unchanged registered digest.
    const recreated=spawnSync(process.env.QA_MARKETING_PYTHON,["-c","from PIL import Image;import sys;Image.new('RGB',(970,250),(28,120,140)).save(sys.stdout.buffer,format='PNG')"],{maxBuffer:2097152});
    assert.equal(recreated.status,0);
    assert.equal(createHash("sha256").update(recreated.stdout).digest("hex"),owner("select checksum from public.marketing_creatives where id='"+billboard+"'"));
    assert.equal(recreated.stdout.length,Number(owner("select verified_bytes from public.marketing_creatives where id='"+billboard+"'")));
    assert.equal(owner("select count(*) from storage.objects where bucket_id='marketing-v2-drafts' and name='"+restoredPath+"'"),"0");
    ok(await svc.storage.from("marketing-v2-drafts").upload(restoredPath,recreated.stdout,{contentType:"image/png",upsert:false}));restoredAsset=true;
    owner("insert into public.blog_posts(id,slug,title,category,published,body) values ('"+articleId+"','"+articleSlug+"','Publisher synthetic','Noticias',true,'[]'); update public.marketing_placements set enabled=true where key='article_end'; insert into public.marketing_assignments(id,campaign_id,placement_key,enabled,priority,explicit_device_selection,desktop_creative_id) values ('"+newAssignment+"','"+cid+"','article_end',true,100,true,'"+billboard+"')");
    const articlePage=()=>invoke("page","XY",true,true,player.headers.Authorization,articlePath);
    const article=await articlePage();assert.equal(article.status,200);const articleDto=await article.json();assert.equal(articleDto.pieces[0].creativeId,billboard);assert.equal(articleDto.pieces[0].placement,"article_end");
    owner("insert into public.marketing_assignments(id,campaign_id,placement_key,enabled,priority,explicit_device_selection,content_id) values ('"+overrideAssignment+"','"+cid+"','article_end',true,8,true,'"+articleId+"')");
    assert.equal((await articlePage()).status,404,"explicit empty overrides general");
    owner("update public.marketing_assignments set desktop_creative_id='"+billboard+"' where id='"+overrideAssignment+"'");
    assert.equal((await articlePage()).status,200);
    owner("insert into marketing_v2_private.article_editorial_rules(article_id,partner_id,revision) values ('"+articleId+"',(select partner_id from public.marketing_campaigns where id='00000000-0000-4000-8000-000000004011'),1)");
    assert.equal((await articlePage()).status,404,"exclusive other partner must not inherit WPT");
    owner("delete from marketing_v2_private.article_editorial_rules where article_id='"+articleId+"'; update public.blog_posts set published=false where id='"+articleId+"'");
    assert.equal((await articlePage()).status,404);
    assert.ok((await anon.rpc("marketing_read_publisher_content",{p_path:articlePath})).error);
    console.log("PASS: B06 persisted exact editorial selection, per-piece links/code, explicit empty, exclusive partner and unpublished denial");
    assert.equal(JSON.stringify(dto).includes(subject.sessionId),false);
    const png=await invoke("asset/"+id);assert.equal(png.status,200);assert.equal(png.headers.get("content-type"),"image/png");assert.ok((await png.arrayBuffer()).byteLength>8);
    live=false;assert.equal((await invoke()).status,404);live=true;
    assert.equal(ok(await withdraw(display)),true);assert.equal((await invoke()).status,404);assert.equal((await invoke("asset/"+id)).status,404);
    // Contextual mode has no account, consent, pseudonymous admission or event.
    const guestCounts="select (select count(*) from auth.users)||'|'||(select count(*) from auth.sessions)||'|'||(select count(*) from marketing_v2_private.consent_state)||'|'||(select count(*) from marketing_v2_private.publisher_measurement_admissions)||'|'||(select count(*) from marketing_v2_private.measurement_events)";
    const beforeGuest=owner(guestCounts);
    guestProbe=true;
    try{
     assert.equal((await guestInvoke()).status,404,"Edge contextual OFF");contextualLive=true;
     assert.equal((await guestInvoke("page","XY",true,"desktop",false)).status,404,"Pages contextual OFF");
     assert.equal((await guestInvoke("page",null)).status,404,"spoofed country");
     assert.equal((await guestInvoke("page","ZZ")).status,404);assert.equal((await guestInvoke("page","US")).status,404);
     assert.equal((await guestInvoke("page","XY",false)).status,404,"age declaration missing");
     assert.equal((await guestInvoke("page","XY",true,"desktop",true,true)).status,404,"mixed credential mode");
     tamper=true;assert.equal((await guestInvoke()).status,404);tamper=false;
     const g=await guestInvoke();assert.equal(g.status,200);const gp=await g.json();
     assert.equal(gp.pieces.length,1);assert.equal(gp.pieces[0].creativeId,id);assert.equal(gp.pieces[0].commercial.destinationUrl,"https://partner.example/piece-only");assert.equal(gp.pieces[0].measurement,undefined);
     assert.equal((await guestInvoke("page","XY",true,"mobile")).status,404,"explicit empty mobile");
     // Positive mobile case uses the real, separately approved synthetic mobile card.
     owner("update public.marketing_assignments set mobile_creative_id='"+mobileCard+"'"+assignmentWhere);
     try{
      const gm=await guestInvoke("page","XY",true,"mobile");assert.equal(gm.status,200);const mobile=await gm.json();assert.equal(mobile.pieces.length,1);assert.equal(mobile.pieces[0].creativeId,mobileCard);assert.equal(mobile.pieces[0].measurement,undefined);
      assert.equal((await guestInvoke("asset/"+id,"XY",true,"mobile")).status,404,"desktop cannot substitute mobile");
      const ma=await guestInvoke("asset/"+mobileCard,"XY",true,"mobile");assert.equal(ma.status,200);assert.equal(ma.headers.get("content-type"),"image/png");assert.ok((await ma.arrayBuffer()).byteLength>8);
      assert.equal((await guestInvoke("asset/"+mobileCard)).status,404,"mobile cannot substitute desktop");
      console.log("PASS: B06 contextual positive mobile exact private PNG and bidirectional device exclusion");
     }finally{owner("update public.marketing_assignments set mobile_creative_id=null"+assignmentWhere);}
     const ga=await guestInvoke("asset/"+id);assert.equal(ga.status,200);assert.equal(ga.headers.get("content-type"),"image/png");
      const png=new Uint8Array(await ga.arrayBuffer());assert.ok(png.byteLength>8);
      const digest=createHash("sha256").update(png).digest("hex"),hint={"x-sharkania-asset-sha256":digest};
      const assetAgain=(extra=hint,country="XY",device="desktop")=>guestInvoke("asset/"+id,country,true,device,true,false,undefined,"Mozilla/5.0 QA Guest",extra);
      const same=await assetAgain();assert.equal(same.status,204);assert.equal(same.headers.get("x-sharkania-asset-sha256"),digest);assert.equal((await same.arrayBuffer()).byteLength,0);
      assert.equal(same.headers.get("cache-control"),"private, no-store, max-age=0");
      const different=await assetAgain({"x-sharkania-asset-sha256":"0".repeat(64)});assert.equal(different.status,200);assert.deepEqual(new Uint8Array(await different.arrayBuffer()),png);
      assert.equal((await assetAgain({"x-sharkania-asset-sha256":"bad"})).status,404);
      assert.equal((await assetAgain(hint,"US")).status,404);assert.equal((await assetAgain(hint,"XY","mobile")).status,404);
      tamper=true;assert.equal((await assetAgain()).status,404);tamper=false;
      console.log("PASS: B06 signed conditional private image revalidation, full bytes on mismatch, no body on same digest");
     assert.equal((await guestInvoke("event/"+id,"XY",true,"desktop",true,false,{capability:randomUUID(),event:"partner_promotion_impression"})).status,404);
     owner("update marketing_v2_private.measurement_storage_control set enabled=true");
     const gm=await guestInvoke();assert.equal(gm.status,200);assert.equal((await gm.json()).pieces[0].measurement,undefined);
     owner("update public.marketing_market_permissions set advertising='denied'"+where);
     assert.equal((await guestInvoke()).status,404);assert.equal((await guestInvoke("asset/"+id)).status,404);assert.equal((await assetAgain()).status,404);
     owner("update public.marketing_market_permissions set advertising='allowed'"+where);
     owner("update marketing_v2_private.publication_control set emergency_off=true");
     assert.equal((await guestInvoke()).status,404);assert.equal((await guestInvoke("asset/"+id)).status,404);
     owner("update marketing_v2_private.publication_control set emergency_off=false");
     await runProjectionBrowserQA({publisher:{contextual:true,disable:()=>owner("update marketing_v2_private.publication_control set emergency_off=true")},protectedTransport:async request=>{const u=new URL(request.url);assert.equal(request.headers.get("authorization"),null);assert.equal(request.headers.get("x-sharkania-contextual"),"1");assert.equal(request.method,"GET");assert.equal(u.searchParams.get("path"),path);return guestInvoke(u.pathname.split("/api/marketing-v2/")[1],"XY",true,u.searchParams.get("device"),true,false,undefined,"Mozilla/5.0 QA Guest",transferHeaders(request));}});
     assert.ok(guestReads.length>0&&guestReads.every(p=>!p.includes("/auth/")&&!p.includes("consent")&&!p.includes("measurement")));
     assert.equal(owner(guestCounts),beforeGuest);
     console.log("PASS: B06 contextual signed Pages/Edge, no user/consent/event, private PNG, exact destination, device, country, tamper, OFF and market withdrawal");
     // Separate optional measurement: test only in disposable SQL/Auth/Storage.
     guestProbe=false;
     owner("update marketing_v2_private.publication_control set emergency_off=false");
     const post=(body,ua)=>guestInvoke("event/"+id,"XY",true,"desktop",true,false,body,ua);
     const scope=randomUUID(),grantBody={action:"grant",scope,version:gn.version,noticeSha256:gn.sha256};
     const before=owner("select count(*) from marketing_v2_private.measurement_events");
     assert.equal((await post(grantBody)).status,404,"guest transport default OFF");
     guestMeasurementLive=true;
     assert.equal((await post(grantBody)).status,404,"guest DB policy default OFF");
     assert.equal(owner("select notice_sha256 from marketing_v2_private.guest_measurement_policy where singleton"),gn.sha256);
     owner("update marketing_v2_private.guest_measurement_policy set enabled=true");
     const caps=[];
     try{
      assert.equal((await post({...grantBody,noticeSha256:"0".repeat(64)})).status,404);
      assert.equal((await post(grantBody,"HeadlessBot")).status,404);
      assert.equal((await post({capability:randomUUID(),event:"partner_promotion_impression"})).status,404);
      const g=await post(grantBody);assert.equal(g.status,200);const cap=await g.json();caps.push(cap.capability);
      assert.ok(Date.parse(cap.expiresAt)>Date.now()+15000&&Date.parse(cap.expiresAt)<=Date.now()+300000);
      assert.equal((await post(grantBody)).status,404,"same navigation scope replay");
      const imp={capability:cap.capability,event:"partner_promotion_impression"};
      assert.equal((await post(imp)).status,404,"minimum visible interval");
      await new Promise(r=>setTimeout(r,1100));
      assert.equal((await post(imp)).status,200);
      assert.equal((await post(imp)).status,404,"duplicate impression");
      await new Promise(r=>setTimeout(r,16000));
      const click={capability:cap.capability,event:"partner_promotion_click"};
      assert.equal((await post(click)).status,200,"valid late click, fresh selection");
      assert.equal((await post(click)).status,404);
      const aid=owner("select id from marketing_v2_private.guest_measurement_admissions where capability_sha256=encode(sha256(convert_to('"+cap.capability+"','UTF8')),'hex')");
      assert.match(aid,/^[a-f0-9-]{36}$/);
      const events=JSON.parse(owner("select jsonb_agg(to_jsonb(e)) from marketing_v2_private.measurement_events e where admission_id='"+aid+"'"));
      assert.equal(events.length,2);assert.ok(events.every(e=>e.impression_id===events.find(x=>x.event_name===imp.event).event_id));
      assert.equal(owner("select count(*) from marketing_v2_private.guest_measurement_receipts where admission_id='"+aid+"'"),"1");
      assert.equal((await post({action:"withdraw",capability:cap.capability})).status,200);
      assert.equal((await post({capability:cap.capability,event:"partner_promotion_terms_click"})).status,404);
      assert.equal(owner("select (withdrawn_at is not null)::text from marketing_v2_private.guest_measurement_receipts where admission_id='"+aid+"'"),"true");
      assert.equal((await guestInvoke()).status,200,"display independent");
      assert.equal(Number(owner("select count(*) from marketing_v2_private.measurement_events")),Number(before)+2);
      assert.ok((await anon.rpc("marketing_record_guest_measurement",{p_country:"XY",p_path:path,p_meta:{},p_capability:cap.capability,p_event:imp.event})).error);
      assert.equal(owner("select has_table_privilege('service_role','marketing_v2_private.guest_measurement_admissions','SELECT')::text"),"false");
      const report=JSON.parse(owner("select coalesce(jsonb_agg(to_jsonb(r)),'[]') from marketing_v2_private.report_measurement(clock_timestamp()-interval '1 hour',clock_timestamp()) r"));
      assert.ok(report.some(r=>r.campaign_id===cid&&r.placement==="promotion_directory"&&r.impressions>=1&&r.qualified_clicks>=1));
      console.log("PASS: B06 guest optional consent, exact notice, late click, dedup, receipt and withdrawal through signed Pages/Edge/SQL");
      // Rollback-only pressure, using the signed selection's actual RPC metadata.
      assert.ok(lastGuestIssueArgs?.p_meta);
      const gq=v=>"'"+String(v).replaceAll("'","''")+"'";
      const pressureScope=randomUUID();
      const guestIssueSql="marketing_v2_private.issue_guest_measurement("+[lastGuestIssueArgs.p_country,lastGuestIssueArgs.p_path].map(gq).join(",")+","+gq(JSON.stringify(lastGuestIssueArgs.p_meta))+"::jsonb,"+[pressureScope,gn.version,gn.sha256].map(gq).join(",")+")";
      const guestPressure=(count,perScope)=>{
       const rate=perScope?"encode(sha256(convert_to(jsonb_build_array('guest-v1',"+gq(pressureScope)+"::uuid,bucket)::text,'UTF8')),'hex')":"encode(sha256(convert_to(gen_random_uuid()::text,'UTF8')),'hex')";
       return owner("begin;with instant as (select clock_timestamp() ts),buckets as (select ts,floor(extract(epoch from ts)/60)::bigint+delta bucket from instant cross join generate_series(0,1) delta) insert into marketing_v2_private.publisher_measurement_admissions(id,binding_sha256,scope_sha256,rate_bucket,rate_sha256,storage_epoch,issued_at,expires_at,retain_until) select gen_random_uuid(),repeat('a',64),encode(sha256(convert_to(gen_random_uuid()::text,'UTF8')),'hex'),bucket,"+rate+",gen_random_uuid(),ts,ts+interval '10 seconds',ts+interval '30 seconds' from buckets cross join generate_series(1,"+count+");select ("+guestIssueSql+" is null)::text;rollback;");
      };
      assert.equal(guestPressure(24,true),"true","guest scope rate ceiling");
      assert.equal(guestPressure(120,false),"true","shared reservation ceiling");
      const freshResponse=await post({...grantBody,scope:randomUUID()});assert.equal(freshResponse.status,200,"admission resumes without synthetic pressure");
      const freshCap=await freshResponse.json();
      const expiredResponse=await post({...grantBody,scope:randomUUID()});assert.equal(expiredResponse.status,200);
      const expiredCap=await expiredResponse.json();
      const admissionWhere=c=>" where capability_sha256=encode(sha256(convert_to("+gq(c)+",'UTF8')),'hex')";
      const expiredId=owner("select id from marketing_v2_private.guest_measurement_admissions"+admissionWhere(expiredCap.capability));
      const freshId=owner("select id from marketing_v2_private.guest_measurement_admissions"+admissionWhere(freshCap.capability));
      assert.match(expiredId,/^[a-f0-9-]{36}$/);assert.match(freshId,/^[a-f0-9-]{36}$/);
      // Age only synthetic rows, not the policy limits.
      owner("update marketing_v2_private.guest_measurement_admissions set issued_at=now()-interval '6 minutes',expires_at=now()-interval '1 minute'"+admissionWhere(expiredCap.capability));
      assert.equal((await post({capability:expiredCap.capability,event:imp.event})).status,404,"expired capability before purge");
      assert.equal(owner("select count(*) from marketing_v2_private.measurement_events where admission_id="+gq(expiredId)),"0");
      assert.ok(Number(owner("select marketing_v2_private.purge_guest_measurement(500,false)"))>=1);
      assert.equal(owner("select count(*) from marketing_v2_private.guest_measurement_admissions where id="+gq(expiredId)),"0");
      assert.equal(owner("select count(*) from marketing_v2_private.guest_measurement_admissions where id="+gq(freshId)),"1");
      assert.equal(owner("select count(*) from marketing_v2_private.guest_measurement_receipts where admission_id="+gq(aid)),"1");
      console.log("PASS: B06 guest shared rate reservations, expired capability denial and bounded admission purge");
      const expiredReceipt=randomUUID(),freshReceipt=randomUUID();
      const receiptResult=owner("begin;insert into marketing_v2_private.guest_measurement_receipts(admission_id,notice_version,notice_sha256,granted_at,retain_until) values ("+gq(expiredReceipt)+","+gq(gn.version)+","+gq(gn.sha256)+",now()-interval '31 days',now()-interval '2 days'),("+gq(freshReceipt)+","+gq(gn.version)+","+gq(gn.sha256)+",now(),now()+interval '1 day');select marketing_v2_private.run_publisher_retention();select count(*) from marketing_v2_private.guest_measurement_receipts where admission_id="+gq(expiredReceipt)+";select count(*) from marketing_v2_private.guest_measurement_receipts where admission_id="+gq(freshReceipt)+";rollback;").split("\n");
      assert.ok(JSON.parse(receiptResult[0]).guestReceipts>=1);assert.equal(receiptResult[1],"0");assert.equal(receiptResult[2],"1");
      console.log("PASS: B06 unified retention purges expired guest receipt and preserves fresh receipt");
      await runProjectionBrowserQA({publisher:{contextual:true,guestMeasurement:true,events:()=>JSON.parse(owner("select coalesce(jsonb_agg(e.event_name order by e.occurred_at),'[]'::jsonb) from marketing_v2_private.measurement_events e join marketing_v2_private.guest_measurement_receipts r on r.admission_id=e.admission_id where r.admission_id<>'"+aid+"'"))},protectedTransport:async req=>{
       const u=new URL(req.url);assert.equal(req.headers.get("authorization"),null);assert.equal(req.headers.get("x-sharkania-contextual"),"1");
       assert.equal(u.searchParams.get("path"),path);
       return guestInvoke(u.pathname.split("/api/marketing-v2/")[1],"XY",true,u.searchParams.get("device"),true,false,req.method==="POST"?await req.json():undefined,req.headers.get("user-agent")??"",transferHeaders(req));
      }});
     }finally{
      owner("delete from marketing_v2_private.measurement_events where admission_id in (select id from marketing_v2_private.guest_measurement_admissions);delete from marketing_v2_private.publisher_measurement_admissions where id in (select id from marketing_v2_private.guest_measurement_admissions);delete from marketing_v2_private.guest_measurement_receipts;delete from marketing_v2_private.guest_measurement_admissions;update marketing_v2_private.guest_measurement_policy set enabled=false");
      guestMeasurementLive=false;
     }
    }finally{guestProbe=false;contextualLive=false;tamper=false;owner("update marketing_v2_private.measurement_storage_control set enabled=false;update public.marketing_market_permissions set advertising='allowed'"+where+";update marketing_v2_private.publication_control set emergency_off=false");}

   }finally{
    if(restoredAsset)ok(await svc.storage.from("marketing-v2-drafts").remove([restoredPath]));
    owner("delete from marketing_v2_private.article_editorial_rules where article_id='"+articleId+"'; delete from public.marketing_assignments where id in ('"+newAssignment+"','"+overrideAssignment+"'); delete from public.blog_posts where id='"+articleId+"'; update public.marketing_placements set enabled="+restorePlacement+" where key='article_end'; update public.marketing_assignments set explicit_device_selection=false,desktop_creative_id=null,mobile_creative_id=null"+assignmentWhere+"; "+clearEditorial);
    owner("update public.marketing_market_permissions set publisher_territorial_scope='location_and_residence'"+where+"; update marketing_v2_private.consent_policy set version='d1',notice_sha256='"+notice+"' where purpose='commercial_display'");
    current=await give();live=true;tamper=false;
   }
   console.log("PASS: B06 actual signed Pages-to-Edge publisher read, real Auth/consent/private PNG, scope, spoof/tamper and OFF");
   assert.equal((await declarationPage(path,"desktop",handle)).pieces.length,0,"strict territory unchanged");
   assert.equal(ok(await svc.rpc("marketing_read_declared_page_snapshot",{...unknownArgs,p_network_risk:"suspected"})),null);
   declaredRisk="suspected";assert.equal((await riskPage(path,"desktop",handle)).pieces.length,0);declaredRisk="unknown";
   includeResidence=false;assert.equal((await riskPage(path,"desktop",handle)).pieces.length,0);includeResidence=true;
   owner("update public.marketing_market_permissions set advertising='denied' where campaign_id='"+cid+"' and country_code='XY'");
   assert.equal(await riskAsset(path,"desktop",handle,id),null);assert.equal((await riskPage(path,"desktop",handle)).pieces.length,0);
   owner("update public.marketing_market_permissions set advertising='allowed',network_risk_method='clear_required' where campaign_id='"+cid+"' and country_code='XY'");
   assert.equal(await riskAsset(path,"desktop",handle,id),null);
  }finally{
   owner("begin; update public.marketing_partners set slug='"+originalSlug.replaceAll("'","''")+"'"+partnerWhere+"; update public.marketing_partners set slug='wptglobal'"+seededWptWhere+" and slug='"+reservedSlug+"'; update public.marketing_market_permissions set advertising='allowed',network_risk_method='clear_required' where campaign_id='"+cid+"' and country_code='XY'; commit;");
   assert.equal(owner("select slug from public.marketing_partners"+seededWptWhere),"wptglobal");
   declaredRisk="clear";includeResidence=true;
  }
  console.log("PASS: B06 WPT-only unknown network risk, strict defaults, explicit market permission, suspected/residence rejection and asset revocation");
  owner("update public.marketing_market_permissions set age_control_method='verified' where campaign_id='"+cid+"' and country_code='XY'");
  assert.equal(await declarationAsset(path,"desktop",handle,id),null);
  assert.equal((await declarationPage(path,"desktop",handle)).pieces.length,0);
 }finally{
  owner("update public.marketing_campaigns set min_age="+Number(originalMin)+" where id='"+cid+"'; update public.marketing_market_permissions set age_control_method='verified' where campaign_id='"+cid+"' and country_code='XY'");
 }
 console.log("PASS: B06 explicit publisher declaration, strict default, per-market 18 threshold, live session/consent, risk/residence and asset recheck");
 // Delta only: real private PostgreSQL persistence on the already-established local Auth/projection.
 const measurementGeneration=await give(measurement);
 const selected=initial.pieces.find(p=>p.creativeId===id);assert.ok(selected?.telemetry);
 const meta={campaignId:selected.campaignId,creativeId:selected.creativeId,campaignRevision:selected.telemetry.campaignRevision,
  creativeRevision:selected.telemetry.creativeRevision,partner:selected.telemetry.partner,placement:selected.placement,family:"promotion_directory",
  device:"desktop",affiliateHost:new URL(selected.destinationUrl).hostname,termsHost:new URL(selected.sourceUrl).hostname};
 const quote=value=>"'"+String(value).replaceAll("'","''")+"'";
 const admission=randomUUID(),issued=owner("select (clock_timestamp()-interval '2 seconds')::text");
 const storageEpoch=()=>owner("select epoch from marketing_v2_private.measurement_storage_control");
 const recordSql=(event,epoch=storageEpoch(),selection=meta,cap=admission)=>
  "select marketing_v2_private.record_admitted_measurement("+[subject.userId,subject.sessionId,current,measurementGeneration,epoch,cap,issued].map(quote).join(",")+
   ","+quote(issued)+"::timestamptz+interval '15 seconds','XY',"+quote(event)+","+quote(JSON.stringify(selection))+"::jsonb)";
 const record=(...args)=>owner(recordSql(...args));
 const parallelOwner=statement=>new Promise((resolve,reject)=>{
  const child=spawn("psql",["-X","-qAt","-v","ON_ERROR_STOP=1","-c",statement],{stdio:["ignore","pipe","pipe"]});
  let stdout="",stderr="";
  child.stdout.on("data",b=>{stdout+=b;});child.stderr.on("data",b=>{stderr+=b;});
  child.once("error",reject);child.once("close",status=>status===0?resolve(stdout.trim()):reject(Error(stderr.slice(0,1200))));
 });
 try{
  assert.equal(owner("select count(*) from pg_roles r cross join pg_class c join pg_namespace n on n.oid=c.relnamespace where r.rolname in ('anon','authenticated','service_role') and n.nspname='marketing_v2_private' and c.relname in ('measurement_storage_control','measurement_admission_keys','measurement_events') and has_table_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,DELETE')"),"0");
  assert.equal(owner("select count(*) from pg_roles r cross join pg_proc p join pg_namespace n on n.oid=p.pronamespace where r.rolname in ('anon','authenticated','service_role') and n.nspname='marketing_v2_private' and p.proname in ('record_admitted_measurement','purge_expired_measurement','report_measurement') and has_function_privilege(r.oid,p.oid,'EXECUTE')"),"0");
  assert.equal(record("partner_promotion_impression"),"","storage OFF");
  const oldEpoch=storageEpoch();
  owner("update marketing_v2_private.measurement_storage_control set enabled=true,retain_seconds=600");
  const epoch=storageEpoch();assert.notEqual(epoch,oldEpoch);
  assert.equal(record("partner_promotion_impression",oldEpoch),"","stale policy epoch");
  const statement=recordSql("partner_promotion_impression",epoch);
  const raced=await Promise.all([parallelOwner(statement),parallelOwner(statement)]);
  assert.equal(raced.filter(Boolean).length,1,"atomic concurrent duplicate rejection");
  const impression=raced.find(Boolean);assert.match(impression,/^[a-f0-9-]{36}$/);
  assert.equal(record("partner_promotion_impression",epoch),"","durable replay rejected on separate DB connection");
  assert.equal(record("partner_promotion_click",epoch,{...meta,termsHost:"other.example"}),"","capability metadata mismatch");
  const click=record("partner_promotion_click",epoch);assert.match(click,/^[a-f0-9-]{36}$/);
  assert.equal(record("partner_promotion_click",epoch),"");
  assert.equal(owner("select count(*) from marketing_v2_private.measurement_events where admission_id="+quote(admission)),"2");
  assert.equal(owner("select impression_id from marketing_v2_private.measurement_events where event_id="+quote(click)),impression);
  const report="select coalesce(jsonb_agg(to_jsonb(r)),'[]'::jsonb) from marketing_v2_private.report_measurement(statement_timestamp()-interval '1 hour',statement_timestamp()+interval '1 second') r";
  const rows=JSON.parse(owner(report));
  assert.deepEqual(rows,[{campaign_id:meta.campaignId,placement:meta.placement,impressions:1,qualified_clicks:1,other_clicks:0,terms_clicks:0,ctr:1}]);
  const admin=await identity();
  ok(await svc.from("profiles").insert({id:admin.userId,role:"super_admin"}));
  const reportArgs={p_days:7};
  try{
   assert.ok((await anon.rpc("marketing_admin_measurement_report",reportArgs)).error);
   assert.ok((await svc.rpc("marketing_admin_measurement_report",reportArgs)).error);
   assert.ok((await player.client.rpc("marketing_admin_measurement_report",reportArgs)).error);
   assert.deepEqual(ok(await admin.client.rpc("marketing_admin_measurement_report",reportArgs)),{days:7,rows});
   assert.deepEqual(ok(await admin.client.rpc("marketing_admin_measurement_report",{p_days:30})),{days:30,rows});
   assert.ok((await admin.client.rpc("marketing_admin_measurement_report",{p_days:31})).error);
   assert.equal(owner("select has_function_privilege('authenticated','marketing_v2_private.report_measurement(timestamptz,timestamptz)','EXECUTE')::text"),"false");
   const headers={...admin.headers};
   ok(await admin.client.auth.signOut());
   const denied=await fetch(origin+"/rest/v1/rpc/marketing_admin_measurement_report",{method:"POST",headers:{...headers,"Content-Type":"application/json"},body:JSON.stringify(reportArgs)});
   assert.ok(!denied.ok,"revoked session must not read report");
   console.log("PASS: B06 administrator report RPC, live role/session, aggregate-only response and denied roles");
  }finally{await svc.auth.admin.deleteUser(admin.userId);}
  const stored=owner("select jsonb_agg(to_jsonb(e)) from marketing_v2_private.measurement_events e where admission_id="+quote(admission));
  assert.ok(!stored.includes(subject.userId)&&!stored.includes(subject.sessionId)&&!stored.includes(measurementGeneration)&&!stored.includes("https://"));
  assert.equal(ok(await withdraw(measurement)),true);
  assert.equal(record("partner_promotion_terms_click",epoch),"","withdrawal denies storage");
  owner("update marketing_v2_private.measurement_events set occurred_at=clock_timestamp()-interval '2 minutes',retain_until=clock_timestamp()-interval '1 minute' where admission_id="+quote(admission)+
   "; update marketing_v2_private.measurement_admission_keys set issued_at=clock_timestamp()-interval '2 minutes',expires_at=clock_timestamp()-interval '2 minutes'+interval '10 seconds' where id="+quote(admission));
  assert.deepEqual(JSON.parse(owner(report)),[],"expired events excluded before purge");
  console.log("PASS: B06 approved policy defaults OFF, private cohort report and expired exclusion");
  assert.deepEqual(JSON.parse(owner("select marketing_v2_private.purge_expired_measurement(500)")),{events:2,admissionKeys:1});
  console.log("PASS: durable private measurement storage, role denials, policy epoch, replay across DB connections, binding, impression linkage, withdrawal and bounded retention");
 }finally{
  owner("update marketing_v2_private.measurement_storage_control set enabled=false,retain_seconds=null");
 }
 const revokeAndRegrant=async()=>{assert.equal(ok(await withdraw()),true);const next=await give();assert.notEqual(next,current);current=next;};
 const changed=createBoundedEvidenceProjection(config,{...providers,readSnapshot:async(s,signal)=>{const value=await readSnapshot(s,signal);await revokeAndRegrant();return value;}});
 assert.equal((await changed(path,"desktop",handle)).pieces.length,0,"same age/country regrant cannot resume old projection");
 assert.equal((await page(path,"desktop",handle)).pieces.length,2);
 const changedAsset=createBoundedEvidenceAssetGate(config,{...providers,readProof,downloadPrivate:async(p,signal)=>{const bytes=await downloadPrivate(p,signal);await revokeAndRegrant();return bytes;}});
 assert.equal(await changedAsset(path,"desktop",handle,id),null,"old generation cannot return private bytes");
 assert.ok(await asset(path,"desktop",handle,id));
 // Expiry and retention are separate. Only the isolated synthetic row is aged and purged.
 owner("update marketing_v2_private.consent_state set issued_at=clock_timestamp()-interval '2 minutes',expires_at=clock_timestamp()-interval '1 minute' where subject='"+subject.userId+"' and purpose='commercial_display'");
 assert.equal(await readConsent(subject,display),null);
 const stale=ok(await prep());assert.equal(ok(await withdraw()),true);
 owner("update marketing_v2_private.consent_state set retain_until=clock_timestamp()-interval '1 second' where subject='"+subject.userId+"' and purpose='commercial_display'");
 assert.equal(owner("select marketing_v2_private.purge_expired_consent(1)"),"1");
 assert.equal(ok(await grant(stale)),null);assert.equal(await readConsent(subject,display),null);
 current=await give();assert.notEqual(current,first);
 // Operational rollback: OFF only. Preserve all consent rows, campaigns and object metadata.
 const digest="select md5(coalesce(jsonb_agg(to_jsonb(c) order by subject,purpose)::text,'')) from marketing_v2_private.consent_state c";
 const campaignDigest="select md5(coalesce(jsonb_agg(to_jsonb(c) order by id)::text,'')) from public.marketing_campaigns c";
 const objectDigest="select md5(coalesce(jsonb_agg(to_jsonb(o) order by id)::text,'')) from storage.objects o where bucket_id='marketing-v2-drafts'";
 const before=[owner(digest),owner(campaignDigest),owner(objectDigest)];
 owner("update marketing_v2_private.publication_control set enabled=false,emergency_off=true; update marketing_v2_private.consent_policy set enabled=false");
 assert.deepEqual([owner(digest),owner(campaignDigest),owner(objectDigest)],before);
 assert.equal(await readConsent(subject,display),null);assert.equal((await page(path,"desktop",handle)).pieces.length,0);assert.equal(await asset(path,"desktop",handle,id),null);
 assert.equal(ok(await withdraw()),true,"withdrawal remains possible while OFF");
 owner("update marketing_v2_private.consent_policy set enabled=true where purpose='commercial_display'");
 current=await give();assert.ok(await readConsent(subject,display));
 ok(await player.client.auth.signOut());
 assert.equal(await readConsent(subject,display),null,"current session removed");
 // The scheduler body is tested directly; no pg_cron installation or scheduled job in CI.
 const expiredAdmission=randomUUID(),freshAdmission=randomUUID();
 owner("insert into marketing_v2_private.publisher_measurement_admissions(id,binding_sha256,scope_sha256,rate_bucket,rate_sha256,storage_epoch,issued_at,expires_at,retain_until) values ('"+expiredAdmission+"',repeat('a',64),repeat('b',64),0,repeat('c',64),gen_random_uuid(),clock_timestamp()-interval '2 minutes',clock_timestamp()-interval '2 minutes'+interval '10 seconds',clock_timestamp()-interval '70 seconds'),('"+freshAdmission+"',repeat('d',64),repeat('e',64),0,repeat('f',64),gen_random_uuid(),clock_timestamp(),clock_timestamp()+interval '10 seconds',clock_timestamp()+interval '30 seconds')");
 try{
  const cleanup=JSON.parse(owner("select marketing_v2_private.run_publisher_retention()"));
  assert.ok(cleanup.publisherAdmissions>=1);
  assert.equal(owner("select count(*) from marketing_v2_private.publisher_measurement_admissions where id='"+expiredAdmission+"'"),"0");
  assert.equal(owner("select count(*) from marketing_v2_private.publisher_measurement_admissions where id='"+freshAdmission+"'"),"1");
  assert.equal(owner("select has_function_privilege('service_role','marketing_v2_private.run_publisher_retention()','EXECUTE')::text"),"false");
  console.log("PASS: B06 bounded unified retention while OFF, expired admission removed, fresh retained, API roles denied");
 }finally{owner("delete from marketing_v2_private.publisher_measurement_admissions where id in ('"+expiredAdmission+"','"+freshAdmission+"')");}

 // New lifecycle delta in the same actual disposable Auth/Storage/Postgres harness.
 {
  const admin=await identity(),cid=randomUUID(),kid=randomUUID(),cardId=randomUUID(),testPartner=randomUUID(),key=cid+"/"+kid+".png",cardKey=cid+"/"+cardId+".png";
  const wpt=JSON.parse(owner("select to_jsonb(p) from public.marketing_partners p where slug='wptglobal'"));
  const slots=JSON.parse(owner("select jsonb_agg(to_jsonb(p) order by key) from public.marketing_placements p where key in ('home_featured','ranking_info','calendar_info','news_directory','article_sidebar')"));
  const editor=owner("select enabled::text from marketing_v2_private.editor_control where singleton");
  const uploadGate=owner("select enabled::text from marketing_v2_private.upload_control where singleton");
  const publication=JSON.parse(owner("select to_jsonb(p) from marketing_v2_private.publication_control p where singleton"));
  const q=x=>"'"+String(x).replaceAll("'","''")+"'";
  const restoreBool=x=>x?"true":"false";
  let uploaded=false,cardUploaded=false;const mobileKeys=[],mobileCompactId=randomUUID(),mobileCardId=randomUUID(),sidebarId=randomUUID(),sidebarArticle=randomUUID(),sidebarShort=randomUUID(),sidebarOther=randomUUID();
  try{
   ok(await svc.from("profiles").insert({id:admin.userId,role:"super_admin"}));
   owner("update marketing_v2_private.editor_control set enabled=true; update marketing_v2_private.publication_control set enabled=false,emergency_off=true");
   owner("begin; update public.marketing_partners set slug="+q("qa-"+testPartner)+" where id="+q(wpt.id)+"; insert into public.marketing_partners(id,slug,name) values("+q(testPartner)+",'wptglobal','Synthetic publication partner'); commit");
   owner("insert into public.marketing_campaigns(id,partner_id,slug,title,source_url,destination_url,starts_at,ends_at,review_due_at) values("+q(cid)+","+q(testPartner)+","+q("qa-"+cid)+",'Synthetic lifecycle','https://source.example/terms','https://affiliate.example/visit',now()-interval '1 hour',now()+interval '7 days',now()+interval '5 days')");
   const png=spawnSync(process.env.QA_MARKETING_PYTHON,["-c","from PIL import Image;import sys;Image.new('RGB',(728,90),(28,120,140)).save(sys.stdout.buffer,format='PNG')"],{maxBuffer:2097152});
   assert.equal(png.status,0);const hash=createHash("sha256").update(png.stdout).digest("hex");
   ok(await svc.storage.from("marketing-v2-drafts").upload(key,png.stdout,{contentType:"image/png",upsert:false}));uploaded=true;
   owner("insert into public.marketing_creatives(id,campaign_id,device,format,storage_path,width,height,alt,checksum,verified_mime,verified_bytes,verified_at,verified_by,registration_expected_revision,editorial_title,editorial_source_url,editorial_destination_url,editorial_verified_on,editorial_review_by) values("+[q(kid),q(cid),"'desktop'","'compact'",q(key),728,90,"'Synthetic image'",q(hash),"'image/png'",png.stdout.length,"now()",q(admin.userId),1,"'Synthetic editorial'","'https://source.example/terms'","'https://affiliate.example/piece'","(now() at time zone 'UTC')::date","(now() at time zone 'UTC')::date+4"].join(",")+")");
   owner("insert into public.marketing_assignments(campaign_id,placement_key,explicit_device_selection,desktop_creative_id) values("+q(cid)+",'home_featured',true,"+q(kid)+")");
   const cardPng=spawnSync(process.env.QA_MARKETING_PYTHON,["-c","from PIL import Image;import sys;Image.new('RGB',(720,405),(40,120,150)).save(sys.stdout.buffer,format='PNG')"],{maxBuffer:2097152});
   assert.equal(cardPng.status,0);const cardHash=createHash("sha256").update(cardPng.stdout).digest("hex");
   ok(await svc.storage.from("marketing-v2-drafts").upload(cardKey,cardPng.stdout,{contentType:"image/png",upsert:false}));cardUploaded=true;
   owner("insert into public.marketing_creatives(id,campaign_id,device,format,storage_path,width,height,alt,checksum,verified_mime,verified_bytes,verified_at,verified_by,registration_expected_revision,editorial_title,editorial_source_url,editorial_destination_url,editorial_verified_on,editorial_review_by) values("+[q(cardId),q(cid),"'desktop'","'card'",q(cardKey),720,405,"'Synthetic card'",q(cardHash),"'image/png'",cardPng.stdout.length,"now()",q(admin.userId),2,"'Synthetic card editorial'","'https://source.example/terms'","'https://affiliate.example/card'","(now() at time zone 'UTC')::date","(now() at time zone 'UTC')::date+4"].join(",")+")");
   for(const [piece,format,width,height,dest] of [[mobileCompactId,"compact",320,100,"piece"],[mobileCardId,"card",720,405,"card"]]){
    const key=cid+"/"+piece+".png",png=spawnSync(process.env.QA_MARKETING_PYTHON,["-c","from PIL import Image;import sys;Image.new('RGB',("+width+","+height+"),(90,60,120)).save(sys.stdout.buffer,format='PNG')"],{maxBuffer:2097152});
    assert.equal(png.status,0);const digest=createHash("sha256").update(png.stdout).digest("hex");
    ok(await svc.storage.from("marketing-v2-drafts").upload(key,png.stdout,{contentType:"image/png",upsert:false}));mobileKeys.push(key);
    owner("insert into public.marketing_creatives(id,campaign_id,device,format,storage_path,width,height,alt,checksum,verified_mime,verified_bytes,verified_at,verified_by,registration_expected_revision,editorial_title,editorial_source_url,editorial_destination_url,editorial_verified_on,editorial_review_by) values("+[q(piece),q(cid),"'mobile'",q(format),q(key),width,height,"'Synthetic mobile'",q(digest),"'image/png'",png.stdout.length,"now()",q(admin.userId),3,"'Synthetic mobile editorial'","'https://source.example/terms'",q("https://affiliate.example/"+dest+"-mobile"),"(now() at time zone 'UTC')::date","(now() at time zone 'UTC')::date+4"].join(",")+")");
   }
   for(const [place,piece,mobile] of [["ranking_info",kid,mobileCompactId],["calendar_info",kid,mobileCompactId],["news_directory",cardId,mobileCardId]])owner("insert into public.marketing_assignments(campaign_id,placement_key,explicit_device_selection,desktop_creative_id,mobile_creative_id) values("+q(cid)+","+q(place)+",true,"+q(piece)+","+q(mobile)+")");
   const sideKey=cid+"/"+sidebarId+".png",sidePng=spawnSync(process.env.QA_MARKETING_PYTHON,["-c","from PIL import Image;import sys;Image.new('RGB',(300,250),(70,130,150)).save(sys.stdout.buffer,format='PNG')"],{maxBuffer:2097152});
   assert.equal(sidePng.status,0);const sideDigest=createHash("sha256").update(sidePng.stdout).digest("hex");
   ok(await svc.storage.from("marketing-v2-drafts").upload(sideKey,sidePng.stdout,{contentType:"image/png",upsert:false}));mobileKeys.push(sideKey);
   owner("insert into public.marketing_creatives(id,campaign_id,device,format,storage_path,width,height,alt,checksum,verified_mime,verified_bytes,verified_at,verified_by,registration_expected_revision,editorial_title,editorial_source_url,editorial_destination_url,editorial_verified_on,editorial_review_by) values("+[q(sidebarId),q(cid),"'desktop'","'rectangle'",q(sideKey),300,250,"'Synthetic sidebar'",q(sideDigest),"'image/png'",sidePng.stdout.length,"now()",q(admin.userId),4,"'Synthetic sidebar editorial'","'https://source.example/terms'","'https://affiliate.example/sidebar'","(now() at time zone 'UTC')::date","(now() at time zone 'UTC')::date+4"].join(",")+")");
   const longBody=JSON.stringify([1,2,3].map(i=>({type:"h2",content:"Synthetic "+i})));
   for(const [id,slug,body] of [[sidebarArticle,"qa-sidebar",longBody],[sidebarShort,"qa-sidebar-short","[]"],[sidebarOther,"qa-sidebar-exclusive",longBody]])owner("insert into public.blog_posts(id,slug,title,category,published,body) values("+[q(id),q(slug),"'Synthetic sidebar article'","'Noticias'","true",q(body)].join(",")+")");
   owner("insert into marketing_v2_private.article_editorial_rules(article_id,partner_id,revision) values("+q(sidebarOther)+","+q(wpt.id)+",1)");
   owner("insert into public.marketing_assignments(campaign_id,placement_key,explicit_device_selection,desktop_creative_id) values("+q(cid)+",'article_sidebar',true,"+q(sidebarId)+")");
   await runSurfaceProposalQA({owner,svc,anon,admin:admin.client,player:player.client,campaign:cid,partner:testPartner,desktop:kid,mobile:mobileCompactId,wrongCreative:cardId});
   const proposal={p_campaign:cid,p_expected_revision:1,p_article:sidebarArticle,p_placement:"article_sidebar",p_priority:50,p_desktop:sidebarId,p_mobile:null,p_remove:false};
   // Exercise the actual disabled gate first, then isolate each authorization/validation check.
   owner("update marketing_v2_private.upload_control set enabled=false where singleton");
   const blocked=await admin.client.rpc("marketing_save_article_proposal",proposal);
   assert.equal(blocked.error?.code,"42501");assert.equal(blocked.error?.message,"Marketing upload disabled");
   owner("update marketing_v2_private.upload_control set enabled=true where singleton");
   for(const client of [anon,svc,player.client])assert.ok((await client.rpc("marketing_save_article_proposal",proposal)).error);
   for(const [patch,message] of [[{p_mobile:mobileCardId},"Invalid article proposal"],[{p_desktop:kid},"Incompatible private creative"],[{p_article:sidebarOther},"Exclusive article partner mismatch"]]){
    const denied=await admin.client.rpc("marketing_save_article_proposal",{...proposal,...patch});
    assert.equal(denied.error?.code,"22023");assert.equal(denied.error?.message,message);
   }
   assert.equal(owner("select revision from public.marketing_campaigns where id="+q(cid)),"1");
   const saved=ok(await admin.client.rpc("marketing_save_article_proposal",proposal));assert.equal(saved.revision,2);assert.ok(saved.assignmentId);
   const preview=ok(await admin.client.rpc("marketing_read_article_editorial_preview",{p_article:sidebarArticle,p_placement:"article_sidebar"}));
   assert.ok(preview.proposals.some(a=>a.id===saved.assignmentId&&a.desktop===sidebarId&&a.mobile===null));
   assert.ok(preview.pieces.some(k=>k.id===sidebarId&&k.width===300&&k.height===250&&!Object.hasOwn(k.editorial,"destinationUrl")));
   owner("update marketing_v2_private.upload_control set enabled="+uploadGate+" where singleton");
   console.log("PASS: isolated sidebar editorial administrator, upload OFF denial, exact PC rectangle, no mobile, no competitor, redacted preview");
   const input={p_id:cid,p_expected_revision:2,p_action:"approve",p_countries:["XY","XZ"],p_evidence:"https://source.example/approval",p_hosts:["affiliate.example"],p_disclosure:"Synthetic affiliate disclosure",p_reason:"Synthetic isolated approval",p_confirmed:true};
   const invoke=(client=admin.client,patch={})=>client.rpc("marketing_admin_publication",{...input,...patch});
   for(const client of [anon,svc,player.client])assert.ok((await invoke(client)).error);
   for(const patch of [{p_confirmed:false},{p_expected_revision:0},{p_hosts:["unrelated.example"]},{p_countries:[]},{p_evidence:"http://source.example/approval"}])assert.ok((await invoke(admin.client,patch)).error);
   assert.equal(owner("select status||':'||revision from public.marketing_campaigns where id="+q(cid)),"draft:2");
   assert.equal(owner("select count(*) from public.marketing_market_permissions where campaign_id="+q(cid)),"0");
   assert.deepEqual(ok(await invoke()),{id:cid,revision:3,status:"approved"});
   assert.equal(owner("select count(*) from public.marketing_market_permissions where campaign_id="+q(cid)+" and advertising='allowed' and age_control_method='declared_18' and network_risk_method='wpt_location_only' and publisher_territorial_scope='location_only'"),"2");
   assert.equal(owner("select approved::text from public.marketing_creatives where id="+q(kid)),"true");
   assert.equal(owner("select bool_and(enabled)::text from public.marketing_assignments where campaign_id="+q(cid)),"true");
   const snapArgs={p_country:"XY",p_declared_age:18,p_device:"desktop",p_placements:["home_featured"],p_content_id:null,p_category:null,p_sponsor_id:null,p_sponsor_slug:null};
   assert.equal(ok(await svc.rpc("marketing_read_publisher_snapshot",snapArgs)),null,"publication still OFF");
   owner("update marketing_v2_private.publication_control set enabled=true,emergency_off=false");
   const snap=ok(await svc.rpc("marketing_read_publisher_snapshot",snapArgs));
   assert.ok(snap.assignments.some(a=>a.campaignId===cid&&a.creativeId===kid),"approved exact piece selected");
   await runReviewedPublisherQA({owner,svc,anon,player:player.client,identity,anonKey,serviceKey,campaign:cid,partner:testPartner,desktop:kid,mobile:mobileCompactId,wrongCreative:cardId});
   for(const [place,piece,family,path,dest] of [["ranking_info",kid,"ranking","/ranking","https://affiliate.example/piece"],["calendar_info",kid,"calendar","/calendar","https://affiliate.example/piece"],["news_directory",cardId,"news_index","/noticias","https://affiliate.example/card"]]){
    const a={...snapArgs,p_placements:[place]},result=ok(await svc.rpc("marketing_read_publisher_snapshot",a));
    assert.ok(result.assignments.some(x=>x.campaignId===cid&&x.creativeId===piece&&x.placement===place));
    const proofArgs={...a,p_network_risk:"unknown",p_location_only:true,p_creative:piece};
    assert.ok(ok(await svc.rpc("marketing_read_declared_asset_proof",proofArgs)));
    const wrongDevice=ok(await svc.rpc("marketing_read_publisher_snapshot",{...a,p_device:"mobile"}));
    assert.ok(!wrongDevice?.assignments.some(x=>x.campaignId===cid&&x.creativeId===piece));
    assert.ok(wrongDevice?.assignments.some(x=>x.campaignId===cid&&x.creativeId===(place==="news_directory"?mobileCardId:mobileCompactId)));
    const deniedCountry=ok(await svc.rpc("marketing_read_publisher_snapshot",{...a,p_country:"ZZ"}));assert.ok(!deniedCountry?.assignments?.some(x=>x.campaignId===cid));
    const c=result.campaigns.find(x=>x.id===cid),k=result.creatives.find(x=>x.id===piece);
    const meta={campaignId:cid,creativeId:piece,campaignRevision:c.revision,creativeRevision:k.revision,partner:"wptglobal",placement:place,family,device:"desktop",destinationUrl:dest,sourceUrl:"https://source.example/terms",affiliateHost:"affiliate.example",termsHost:"source.example"};
    const context="marketing_v2_private.guest_measurement_context('XY',"+q(path)+","+q(JSON.stringify(meta))+"::jsonb)";
    assert.equal(owner("begin; update marketing_v2_private.measurement_storage_control set enabled=true,retain_seconds=600 where singleton; update marketing_v2_private.guest_measurement_policy set enabled=true where singleton; select ("+context+" is not null)::text; rollback"),"true");
    assert.equal(owner("begin; update marketing_v2_private.measurement_storage_control set enabled=true,retain_seconds=600 where singleton; update marketing_v2_private.guest_measurement_policy set enabled=true where singleton; select (marketing_v2_private.guest_measurement_context('XY','/admin',"+q(JSON.stringify(meta))+"::jsonb) is null)::text; rollback"),"true");
   }
   console.log("PASS: exact new list placements, real private asset proof, exact independent device selection, country denial and guest measurement context with rollback");
   const listCases=[["ranking_info","ranking","/ranking"],["calendar_info","calendar","/calendar"],["news_directory","news_index","/noticias"]].flatMap(([placement,family,path])=>["desktop","mobile"].map(device=>{
    const card=placement==="news_directory",mobile=device==="mobile";
    return {placement,family,path,device,id:card?(mobile?mobileCardId:cardId):(mobile?mobileCompactId:kid),width:card?720:mobile?320:728,height:card?405:mobile?100:90,destination:"https://affiliate.example/"+(card?"card":"piece")+(mobile?"-mobile":"")};
   }));
   const sidebarScope={...snapArgs,p_placements:["article_mid","article_end","article_sidebar"],p_content_id:sidebarArticle};
   const side=ok(await svc.rpc("marketing_read_publisher_snapshot",sidebarScope));
   assert.ok(side.assignments.some(a=>a.id===saved.assignmentId&&a.creativeId===sidebarId&&a.placement==="article_sidebar"));
   assert.equal(owner("begin; update public.marketing_assignments set desktop_creative_id=null where id="+q(saved.assignmentId)+"; select (not exists(select 1 from jsonb_array_elements(marketing_v2_private.read_publisher_snapshot('XY',18,'desktop',array['article_mid','article_end','article_sidebar'],"+q(sidebarArticle)+",null,null,null)->'assignments') a where a->>'placement'='article_sidebar'))::text; rollback"),"true","explicit empty sidebar never inherits generic");
   console.log("PASS: exact sidebar intent precedes generic; explicit empty denies generic fallback");
   assert.equal(ok(await svc.rpc("marketing_read_publisher_snapshot",{...sidebarScope,p_device:"mobile"})),null);
   assert.equal(ok(await svc.rpc("marketing_read_publisher_snapshot",{...sidebarScope,p_content_id:null})),null);
   listCases.push({placement:"article_sidebar",family:"article",path:"/noticias/qa-sidebar",device:"desktop",id:sidebarId,width:300,height:250,destination:"https://affiliate.example/sidebar"});
   await runListSurfacePublisherQA({owner,svc,identity,anonKey,serviceKey,campaignId:cid,cases:listCases,deniedPaths:["/noticias/qa-sidebar-short","/noticias/qa-sidebar-exclusive","/noticias/qa-sidebar-missing"]});
   assert.ok((await invoke(admin.client,{p_action:"pause",p_expected_revision:1})).error);
   assert.deepEqual(ok(await invoke(admin.client,{p_action:"pause",p_expected_revision:3})),{id:cid,revision:4,status:"paused"});
   assert.equal(owner("select bool_or(enabled)::text from public.marketing_assignments where campaign_id="+q(cid)),"false");
   assert.ok(!ok(await svc.rpc("marketing_read_publisher_snapshot",snapArgs)).assignments.some(a=>a.campaignId===cid));
   assert.deepEqual(ok(await invoke(admin.client,{p_expected_revision:4,p_countries:["XY"]})),{id:cid,revision:5,status:"approved"});
   assert.equal(owner("select advertising from public.marketing_market_permissions where campaign_id="+q(cid)+" and country_code='XZ'"),"denied");
   assert.deepEqual(ok(await invoke(admin.client,{p_action:"archive",p_expected_revision:5})),{id:cid,revision:6,status:"archived"});
   assert.ok((await invoke(admin.client,{p_expected_revision:6})).error);
   assert.equal(owner("select count(*) from public.marketing_change_log where entity='campaign' and entity_id="+q(cid)),"5");
   const hdr={...admin.headers};ok(await admin.client.auth.signOut());
   const denied=await fetch(origin+"/rest/v1/rpc/marketing_admin_publication",{method:"POST",headers:{...hdr,"Content-Type":"application/json"},body:JSON.stringify({...input,p_expected_revision:6,p_action:"archive"})});assert.ok(!denied.ok);
   console.log("PASS: B06 admin publication lifecycle, exact approval, market withdrawal, OFF, selection, pause/archive, revision and live role/session guards");
  }finally{
   // Restore the pre-test shared controls/catalog, then remove only the synthetic object and rows.
   owner("begin; delete from public.marketing_change_log where entity_id="+q(cid)+"; delete from public.marketing_assignments where campaign_id="+q(cid)+"; delete from marketing_v2_private.article_editorial_rules where article_id="+q(sidebarOther)+"; delete from public.blog_posts where id in ("+[sidebarArticle,sidebarShort,sidebarOther].map(q).join(",")+"); delete from public.marketing_market_permissions where campaign_id="+q(cid)+"; delete from public.marketing_creatives where campaign_id="+q(cid)+"; delete from public.marketing_campaigns where id="+q(cid)+"; delete from public.marketing_partners where id="+q(testPartner)+"; update public.marketing_partners set slug='wptglobal' where id="+q(wpt.id)+"; "+slots.map(slot=>"update public.marketing_placements set enabled="+restoreBool(slot.enabled)+",revision="+slot.revision+" where key="+q(slot.key)+";").join("")+" update marketing_v2_private.upload_control set enabled="+uploadGate+" where singleton; update marketing_v2_private.editor_control set enabled="+editor+"; update marketing_v2_private.publication_control set enabled="+restoreBool(publication.enabled)+",emergency_off="+restoreBool(publication.emergency_off)+"; commit");
   if(uploaded)ok(await svc.storage.from("marketing-v2-drafts").remove([key]));if(cardUploaded)ok(await svc.storage.from("marketing-v2-drafts").remove([cardKey]));if(mobileKeys.length)ok(await svc.storage.from("marketing-v2-drafts").remove(mobileKeys));await svc.auth.admin.deleteUser(admin.userId);
  }
 }
 console.log("PASS: persistent per-purpose consent, live Auth session, single-use nonce, epoch/replay, withdrawal, generation rechecks on page/private PNG, expiry/retention and non-destructive OFF");
}finally{
 owner("update marketing_v2_private.publication_control set enabled=false,emergency_off=true; update marketing_v2_private.consent_policy set enabled=false");
}
