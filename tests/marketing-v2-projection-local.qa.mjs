import assert from "node:assert/strict";
import {readFileSync,mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {randomUUID,createHash} from "node:crypto";
import {createServer} from "node:http";
import {once} from "node:events";
import {createClient} from "@supabase/supabase-js";
import ts from "typescript";
import {boundedRead} from "../scripts/marketing-v2-local/bounded-read.mjs";
import {runProjectionBrowserQA} from "./marketing-v2-page-browser.qa.mjs";
assert.equal(process.env.GITHUB_ACTIONS,"true");
assert.equal(process.env.QA_SUPABASE_URL,"http://127.0.0.1:54321");
assert.equal(process.env.PGHOST,"127.0.0.1");assert.equal(process.env.PGPORT,"55432");assert.equal(process.env.PGDATABASE,"postgres");
const opts={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}};
const svc=createClient(process.env.QA_SUPABASE_URL,process.env.QA_SUPABASE_SERVICE_ROLE_KEY,opts),anon=createClient(process.env.QA_SUPABASE_URL,process.env.QA_SUPABASE_ANON_KEY,opts);
const ok=r=>{assert.ok(!r.error,r.error?.message);return r.data;};
async function identity(role){
 const email=randomUUID()+"@example.test",password=randomUUID()+"Aa9!";
 const u=ok(await svc.auth.admin.createUser({email,password,email_confirm:true,user_metadata:{role:"super_admin"}})).user;
 ok(await svc.from("profiles").insert({id:u.id,role}));
 const c=createClient(process.env.QA_SUPABASE_URL,process.env.QA_SUPABASE_ANON_KEY,opts);
 ok(await c.auth.signInWithPassword({email,password}));return c;
}
const admin=await identity("super_admin"),player=await identity("player");
const campaign="00000000-0000-4000-8000-000000004002",piece="00000000-0000-4000-8000-000000004004",partner="00000000-0000-4000-8000-000000004001";
const asset=campaign+"/"+piece+".png";
const root=mkdtempSync(join(tmpdir(),"marketing-projection-")),file=join(root,"qa.png");
function owner(args){const r=spawnSync("psql",["-X","-v","ON_ERROR_STOP=1",...args],{encoding:"utf8"});assert.equal(r.status,0,r.stderr?.slice(0,1000));}
const params={p_country:"XY",p_age:21,p_device:"desktop",p_placements:["article_mid"],p_content_id:"qa-post",p_category:"Noticias",p_sponsor_id:null,p_sponsor_slug:null};
const call=(c,patch={})=>c.rpc("marketing_read_page_snapshot",{...params,...patch});
const empty=async patch=>{const r=ok(await call(svc,patch));assert.equal(r===null||r.campaigns.length===0,true);};
const load=(name,imports={})=>{
 let js=ts.transpileModule(readFileSync(new URL("../src/lib/marketing-v2/"+name+".ts",import.meta.url),"utf8"),{compilerOptions:{target:ts.ScriptTarget.ES2023,module:ts.ModuleKind.ESNext}}).outputText;
 for(const [from,to] of Object.entries(imports))js=js.replaceAll('"./'+from+'"','"'+to+'"');
 return "data:text/javascript;base64,"+Buffer.from(js).toString("base64");
};
try{
 assert.equal(spawnSync(process.env.QA_MARKETING_PYTHON,["-c","from PIL import Image;import sys;Image.new('RGB',(970,250),(28,120,140)).save(sys.argv[1])",file]).status,0);
 const bytes=readFileSync(file),sha=createHash("sha256").update(bytes).digest("hex");
 ok(await svc.storage.from("marketing-v2-drafts").upload(asset,bytes,{contentType:"image/png",upsert:false}));
 owner(["-v","sha="+sha,"-v","bytes="+bytes.length,"-f","tests/marketing-v2-projection-fixture.sql"]);
 for(const c of [anon,player,admin])assert.ok((await call(c)).error,"Browser RPC must be denied");
 assert.equal(ok(await call(svc)),null,"DB defaults OFF");
 owner(["-c","update marketing_v2_private.publication_control set enabled=true,emergency_off=false"]);
 const raw=ok(await call(svc));assert.equal(raw.campaigns.length,1);assert.equal(raw.creatives.length,1);assert.equal(raw.campaigns[0].id,campaign);
 assert.equal(raw.assignments.length,1);assert.ok(!JSON.stringify(raw).includes("PRIVATE DRAFT"));assert.ok(!("src" in raw.creatives[0]));assert.ok(!JSON.stringify(raw).includes("storage_path"));
 await empty({p_country:"US"});await empty({p_age:18});await empty({p_device:"mobile"});await empty({p_content_id:"other"});await empty({p_category:"other"});
 await empty({p_sponsor_id:partner,p_sponsor_slug:"wrong"});await empty({p_sponsor_id:partner});await empty({p_placements:["article_mid","article_mid"]});await empty({p_placements:["constructor"]});
 assert.equal(ok(await call(svc,{p_sponsor_id:partner,p_sponsor_slug:"qa-projection"})).campaigns.length,1);
 const core=load("core"),routes=load("page-routes"),{createIsolatedPageProjection}=await import(load("page-projection",{core,"page-routes":routes}));
 const {createIsolatedSnapshotReader}=await import(load("page-snapshot-reader"));
 const session=ok(await player.auth.getSession()).session;
 assert.ok(session?.access_token);
 const userHeaders={apikey:process.env.QA_SUPABASE_ANON_KEY,Authorization:"Bearer "+session.access_token};
 const serviceHeaders={apikey:process.env.QA_SUPABASE_SERVICE_ROLE_KEY,Authorization:"Bearer "+process.env.QA_SUPABASE_SERVICE_ROLE_KEY};
 const localJson=(pathname,headers,signal,body,limit)=>boundedRead(process.env.QA_SUPABASE_URL,pathname,{headers,signal,body,limit});
 // The switch below is exclusively a test seam for a stalled loopback HTTP peer.
 let stalledTarget=null,stallOrigin=null;
 const readTransport=(pathname,headers,signal,body,limit)=>{
  const origin=stalledTarget===pathname?stallOrigin:process.env.QA_SUPABASE_URL;
  return boundedRead(origin,pathname,{headers,signal:signal??new AbortController().signal,body,limit});
 };
 const rpcTransport=async(name,args,signal)=>{
  assert.ok(["marketing_read_page_snapshot","marketing_read_asset_proof"].includes(name));
  return {data:await readTransport("/rest/v1/rpc/"+name,serviceHeaders,signal,args,1048576),error:null};
 };
 let reads=0;
 const readSnapshot=createIsolatedSnapshotReader(async(name,args,signal)=>{reads++;return await rpcTransport(name,args,signal);});
 const path="/noticias/qa",validUntil=new Date(Date.now()+60000).toISOString();
 const config={mode:"isolated",enabled:true,emergencyOff:false,approvedAssetHosts:["assets.example"]};
 const providers={now:()=>new Date().toISOString(),readAudience:async()=>({countryCode:"XY",verifiedAgeThreshold:21,validUntil}),readContent:async()=>({path,family:"article",contentId:"qa-post",category:"Noticias",sponsorship:{kind:"none"},articleLength:"long",validUntil}),readSnapshot};
 const resolve=createIsolatedPageProjection(config,providers);
 const projected=await resolve(path,"desktop",{});assert.equal(projected.pieces.length,1);assert.equal(reads,1);
 assert.equal(projected.pieces[0].creativeId,piece);assert.deepEqual(projected.pieces[0].telemetry,{partner:"qa-projection",campaignRevision:1,creativeRevision:1});assert.ok(!JSON.stringify(projected).includes("private-proof"));assert.equal(projected.legacyFallback,false);
 owner(["-c","update marketing_v2_private.publication_control set emergency_off=true"]);assert.equal((await resolve(path,"desktop",{})).pieces.length,0);
 owner(["-c","update marketing_v2_private.publication_control set emergency_off=false; update public.marketing_campaigns set status='paused' where id='"+campaign+"'"]);await empty({});
 owner(["-c","update public.marketing_campaigns set status='approved' where id='"+campaign+"'; update public.marketing_market_permissions set advertising='denied' where campaign_id='"+campaign+"'"]);await empty({});
 owner(["-c","update public.marketing_market_permissions set advertising='allowed' where campaign_id='"+campaign+"'"]);assert.equal(ok(await call(svc)).campaigns.length,1);
 // Real private byte gate: proof denied to browser roles; selection and current authorization are required.
 const {createIsolatedAssetGate,createIsolatedAssetProofReader}=await import(load("page-asset-gate",{"page-projection":load("page-projection",{core,"page-routes":routes})}));
 for(const c of [anon,player,admin])assert.ok((await c.rpc("marketing_read_asset_proof",{...params,p_creative:piece})).error);
 assert.equal(ok(await svc.rpc("marketing_read_asset_proof",{...params,p_country:"US",p_creative:piece})),null);
 const readProof=createIsolatedAssetProofReader(rpcTransport);
 let downloads=0;
 const downloadPrivate=async(proof,signal)=>{
  downloads++;
  if(proof.mime!=="image/png")return null;
  return readTransport("/storage/v1/object/authenticated/marketing-v2-drafts/"+proof.path,serviceHeaders,signal,undefined,proof.bytes);
 };
 const gate=createIsolatedAssetGate(config,{...providers,readProof,downloadPrivate});
 const delivered=await gate(path,"desktop",{},piece);assert.ok(delivered);assert.equal(delivered.mime,"image/png");assert.equal(delivered.nosniff,"nosniff");assert.equal(delivered.cacheControl,"private, no-store, max-age=0");assert.deepEqual(Buffer.from(delivered.bytes),bytes);
 const count=downloads;assert.equal(await gate(path,"mobile",{},piece),null);assert.equal(await gate("/admin","desktop",{},piece),null);assert.equal(await gate(path,"desktop",{},campaign),null);assert.equal(downloads,count);
 const corrupt=createIsolatedAssetGate(config,{...providers,readProof,downloadPrivate:async proof=>{const b=await downloadPrivate(proof);b[0]^=1;return b;}});
 assert.equal(await corrupt(path,"desktop",{},piece),null);
 const pausedDuringDownload=createIsolatedAssetGate(config,{...providers,readProof,downloadPrivate:async proof=>{const b=await downloadPrivate(proof);owner(["-c","update marketing_v2_private.publication_control set emergency_off=true"]);return b;}});
 assert.equal(await pausedDuringDownload(path,"desktop",{},piece),null);assert.equal(await gate(path,"desktop",{},piece),null);
 owner(["-c","update marketing_v2_private.publication_control set emergency_off=false"]);
 console.log("PASS: real private asset bytes, service-only proof, selected ID, hash, device/path, no-store and revoke during download");

 // 6E evidence-bound server read against real local Auth, PostgREST and private Storage.
 // The age, territory and consents are deliberately synthetic; Auth proves only identity.
 const evidenceProjection=load("evidence-projection",{"page-projection":load("page-projection",{core,"page-routes":routes})});
 const gateModule=load("page-asset-gate",{"page-projection":load("page-projection",{core,"page-routes":routes})});
 const {createBoundedEvidenceProjection,createBoundedEvidenceAssetGate}=await import(load("evidence-bound-io",{"evidence-projection":evidenceProjection,"page-asset-gate":gateModule}));
 const {createAudienceEvidenceReader}=await import(load("audience-evidence"));
 const user=ok(await player.auth.getUser()).user,handle={opaque:Symbol("local session")};
 const issuers=["qa-only"],policy={territories:[{countryCode:"XY",scope:"location_and_residence",minAge:21}],sessionIssuers:issuers,ageIssuers:issuers,locationIssuers:issuers,residenceIssuers:issuers,consentIssuers:issuers,displayVersion:"d1",measurementVersion:"m1"};
 let display=true,measurement=true,contentChanged=false;
 const source={now:providers.now,read:async(h,signal)=>{
  if(h!==handle||signal.aborted)return null;
  const current=await readTransport("/auth/v1/user",userHeaders,signal,undefined,65536);if(signal.aborted||current?.id!==user.id)return null;
  const bound={sessionId:current.id,issuer:"qa-only",issuedAt:new Date(Date.now()-1000).toISOString(),expiresAt:new Date(Date.now()+60000).toISOString(),revokedAt:null};
  return {session:{...bound,active:true},age:{...bound,threshold:21},location:{...bound,countryCode:"XY",networkRisk:"clear"},residence:{...bound,countryCode:"XY"},display:{...bound,purpose:"commercial_display",version:"d1",granted:display},measurement:{...bound,purpose:"commercial_measurement",version:"m1",granted:measurement}};
 }};
 const reader=createAudienceEvidenceReader(source,policy);
 const ep={...providers,readAudience:reader.readAudience,readContent:async()=>({path,family:"article",contentId:contentChanged?"other":"qa-post",category:"Noticias",sponsorship:{kind:"none"},articleLength:"long",validUntil:new Date(Date.now()+60000).toISOString()})};
 const bounded=createBoundedEvidenceProjection(config,ep),assetBounded=createBoundedEvidenceAssetGate(config,{...ep,readProof,downloadPrivate});
 const r0=reads;
 assert.equal((await bounded(path,"desktop",handle)).pieces.length,1);assert.equal(reads,r0+1);
 const asset0=await assetBounded(path,"desktop",handle,piece);assert.ok(asset0);assert.deepEqual(Buffer.from(asset0.bytes),bytes);
 assert.equal((await bounded(path,"desktop",{countryCode:"XY",verifiedAgeThreshold:99})).pieces.length,0);
 const deniedCount=downloads;display=false;
 assert.equal(await assetBounded(path,"desktop",handle,piece),null);assert.equal(downloads,deniedCount);display=true;
 const revokeDuringSnapshot=createBoundedEvidenceProjection(config,{...ep,readSnapshot:async(s,signal)=>{const v=await readSnapshot(s,signal);display=false;return v;}});
 assert.equal((await revokeDuringSnapshot(path,"desktop",handle)).pieces.length,0);display=true;
 const changeDuringSnapshot=createBoundedEvidenceProjection(config,{...ep,readSnapshot:async(s,signal)=>{const v=await readSnapshot(s,signal);contentChanged=true;return v;}});
 assert.equal((await changeDuringSnapshot(path,"desktop",handle)).pieces.length,0);contentChanged=false;
 const revokeDuringBytes=createBoundedEvidenceAssetGate(config,{...ep,readProof,downloadPrivate:async(p,signal)=>{const v=await downloadPrivate(p,signal);display=false;return v;}});
 assert.equal(await revokeDuringBytes(path,"desktop",handle,piece),null);display=true;
 let proofReads=0;
 const revokeAfterProof=createBoundedEvidenceAssetGate(config,{...ep,readProof:async(s,id,signal)=>{const v=await readProof(s,id,signal);if(++proofReads===2)display=false;return v;},downloadPrivate});
 assert.equal(await revokeAfterProof(path,"desktop",handle,piece),null);assert.equal(proofReads,2);display=true;
 assert.ok(await reader.readMeasurement(handle));measurement=false;assert.equal(await reader.readMeasurement(handle),null);assert.equal((await bounded(path,"desktop",handle)).pieces.length,1);
 // Short deterministic watchdog tests use immediate synthetic evidence and a deliberately stalled read.
 const immediate={...ep,readAudience:async()=>({countryCode:"XY",verifiedAgeThreshold:21,validUntil:new Date(Date.now()+60000).toISOString()})};
 let resume,lateReads=0;
 const stalled=createBoundedEvidenceProjection(config,{...immediate,readContent:()=>new Promise(r=>{resume=r;}),readSnapshot:async()=>{lateReads++;return null;}},40);
 assert.equal((await stalled(path,"desktop",handle)).pieces.length,0);assert.equal(typeof resume,"function");
 resume(await ep.readContent());await new Promise(r=>setTimeout(r,10));assert.equal(lateReads,0);
 const stalledSnapshot=createBoundedEvidenceProjection(config,{...immediate,readSnapshot:()=>new Promise(()=>{})},40);
 assert.equal((await stalledSnapshot(path,"desktop",handle)).pieces.length,0);
 console.log("PASS: 6E evidence bound to local Auth, real SQL and private Storage; consent and content revocation, final proof recheck, total read deadline and late result denial");
 // End-to-end cancellation: substitute only one upstream with a real stalled
 // HTTP peer, keep all other reads on real disposable Auth/PostgREST/Storage.
 // Wait for actual request arrival before cancelling; verify response/socket closes.
 const waitBounded=async(p,ms=5000)=>{
  let timer;
  try{return await Promise.race([p,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error("HTTP cancellation QA timeout")),ms);})]);}
  finally{clearTimeout(timer);}
 };
 async function exerciseCancellation(target,watchdog=false){
  let arrived,closed,requests=0;
  const arrival=new Promise(r=>{arrived=r;}),closure=new Promise(r=>{closed=r;});
  const peer=createServer((req,res)=>{
   requests++;req.resume();res.once("close",closed);
   // Exercise a partial body for private PNG, stalled headers elsewhere.
   if(target.startsWith("/storage/")){res.writeHead(200,{"Content-Type":"image/png"});res.write(bytes.subarray(0,8));}
   arrived(req.url);
  });
  peer.listen(0,"127.0.0.1");await once(peer,"listening");
  stallOrigin="http://127.0.0.1:"+peer.address().port;stalledTarget=target;
  const controller=new AbortController();
  try{
   const assetTarget=target.includes("asset_proof")||target.startsWith("/storage/");
   const operation=assetTarget?createBoundedEvidenceAssetGate(config,{...ep,readProof,downloadPrivate},watchdog?1000:10000)(path,"desktop",handle,piece,controller.signal):
    createBoundedEvidenceProjection(config,ep,watchdog?1000:10000)(path,"desktop",handle,controller.signal);
   assert.equal(await waitBounded(arrival),target);
   if(!watchdog)controller.abort();
   const result=await waitBounded(operation,2000);
   if(assetTarget)assert.equal(result,null);else assert.equal(result.pieces.length,0);
   await waitBounded(closure,2000);assert.equal(requests,1);
  }finally{
   controller.abort();stalledTarget=null;stallOrigin=null;
   peer.closeAllConnections();await new Promise(r=>peer.close(r));
  }
 }
 for(const target of ["/auth/v1/user","/rest/v1/rpc/marketing_read_page_snapshot","/rest/v1/rpc/marketing_read_asset_proof","/storage/v1/object/authenticated/marketing-v2-drafts/"+asset])await exerciseCancellation(target);
 await exerciseCancellation("/auth/v1/user",true);
 // Positive recovery through the same bounded transports; no stale authorization.
 const recovered=await assetBounded(path,"desktop",handle,piece);assert.ok(recovered);assert.deepEqual(Buffer.from(recovered.bytes),bytes);
 console.log("PASS: 6E bounded Auth/evidence, snapshot, proof and private PNG HTTP cancellation; parent and total watchdog, socket closure and fresh recovery");


 // 6E private analytics admission: real loopback Auth and SQL, synthetic evidence only.
 // No browser or production endpoint; only the fixture server creates navigation scopes.
 const analyticsModule=load("analytics",{core});
 const {selectionMetaFromProjection}=await import(analyticsModule);
 const {createIsolatedAnalyticsAdmission}=await import(load("analytics-admission",{analytics:analyticsModule}));
 const sessionBinding=randomUUID(),admissionHandle={opaque:Symbol("admission session")};
 let generation=1,displayAllowed=true,measurementAllowed=true;
 const scopeSet=new Set();
 const setConsent=(d,m)=>{displayAllowed=d;measurementAllowed=m;generation++;};
 // Each actual fetch receives the caller's cancellation plus a per-request deadline.
 // Responses are streamed and bounded before JSON parsing; redirects are not followed.
 let admissionAuthReads=0,admissionSqlReads=0;
 const admissionSource={now:Date.now,read:async(h,scope,outer)=>{
  if(h!==admissionHandle||!scopeSet.has(scope)||outer.aborted)return null;
  const startedGeneration=generation;
  const currentReader=createAudienceEvidenceReader({now:providers.now,read:async(innerHandle,inner)=>{
   if(innerHandle!==admissionHandle||generation!==startedGeneration)return null;
   const signal=AbortSignal.any([outer,inner]);admissionAuthReads++;
   const current=await localJson("/auth/v1/user",userHeaders,signal,undefined,65536);
   if(signal.aborted||current?.id!==user.id||generation!==startedGeneration)return null;
   const bound={sessionId:sessionBinding,issuer:"qa-only",issuedAt:new Date(Date.now()-1000).toISOString(),expiresAt:new Date(Date.now()+60000).toISOString(),revokedAt:null};
   return {session:{...bound,active:true},age:{...bound,threshold:21},location:{...bound,countryCode:"XY",networkRisk:"clear"},residence:{...bound,countryCode:"XY"},display:{...bound,purpose:"commercial_display",version:"d1",granted:displayAllowed},measurement:{...bound,purpose:"commercial_measurement",version:"m1",granted:measurementAllowed}};
  }},policy);
  const before=await currentReader.readMeasurement(h,outer);if(!before||outer.aborted)return null;
  const currentSnapshot=createIsolatedSnapshotReader(async(name,args,signal)=>{
   assert.equal(name,"marketing_read_page_snapshot");
   if(outer.aborted)return {data:null,error:"cancelled"};
   admissionSqlReads++;
   return {data:await localJson("/rest/v1/rpc/marketing_read_page_snapshot",serviceHeaders,signal??outer,args,1048576),error:null};
  });
  const projection=await createBoundedEvidenceProjection(config,{...ep,readAudience:currentReader.readAudience,readSnapshot:currentSnapshot})(path,"desktop",h,outer);
  if(outer.aborted||projection.pieces.length!==1||!projection.validUntil)return null;
  const after=await currentReader.readMeasurement(h,outer);
  if(!after||outer.aborted||generation!==startedGeneration)return null;
  const selected=selectionMetaFromProjection(projection.pieces[0],"article","desktop",projection.validUntil,Date.now());
  if(!selected)return null;
  return {session:sessionBinding,generation:"g"+startedGeneration,scope,selection:selected,measurement:{allowed:true,validUntil:Math.min(Date.parse(before.validUntil),Date.parse(after.validUntil))}};
 }};
 const admission=createIsolatedAnalyticsAdmission(admissionSource,8000);
 const impressionEvent="partner_promotion_impression",clickEvent="partner_promotion_click",termsEvent="partner_promotion_terms_click";
 const issue=async()=>{const scope=randomUUID();scopeSet.add(scope);const id=await admission.issue(admissionHandle,scope);assert.ok(id,"expected authorized capability");return id;};
 const accept=(capability,event=clickEvent,h=admissionHandle)=>admission.accept(h,{capability,event});
 try{
  assert.equal(await admission.issue(admissionHandle,"unknown"),null);
  const first=await issue();
  assert.equal(await accept(first,clickEvent,handle),false);
  assert.equal(await admission.accept(admissionHandle,{capability:first,event:clickEvent,properties:{campaign_id:"forged"}}),false);
  await new Promise(r=>setTimeout(r,1050));
  assert.equal((await Promise.all([accept(first,impressionEvent),accept(first,impressionEvent)])).filter(Boolean).length,1);
  assert.equal(await accept(first),true);assert.equal(await accept(first),false);
  assert.equal(await accept(first,termsEvent),true);
  const events=admission.syntheticEvents();assert.equal(events.length,3);
  assert.equal(events[0].properties.campaign_id,campaign);assert.equal(events[0].properties.creative_id,piece);
  assert.equal(events[1].properties.impression_id,events[0].event_id);
  assert.equal(events[1].properties.campaign_revision,1);assert.equal(events[1].properties.creative_revision,1);
  for(const forbidden of [sessionBinding,first,user.id,"https://","private-proof"])assert.ok(!JSON.stringify(events).includes(forbidden));
  const revoked=await issue();setConsent(true,false);assert.equal(await accept(revoked),false);
  setConsent(true,true);assert.equal(await accept(revoked),false,"regrant must not revive old capability");
  const displayRevoked=await issue();setConsent(false,true);assert.equal(await accept(displayRevoked),false);
  setConsent(true,true);assert.equal(await accept(displayRevoked),false);
  const changed=await issue();
  owner(["-c","update public.marketing_campaigns set revision=revision+1 where id='"+campaign+"'"]);
  assert.equal(await accept(changed),false);
  owner(["-c","update public.marketing_campaigns set revision=revision-1 where id='"+campaign+"'"]);
  const changedCreative=await issue();
  owner(["-c","update public.marketing_creatives set revision=revision+1 where id='"+piece+"'"]);
  assert.equal(await accept(changedCreative),false);
  owner(["-c","update public.marketing_creatives set revision=revision-1 where id='"+piece+"'"]);
  const wrongContent=await issue();contentChanged=true;assert.equal(await accept(wrongContent),false);contentChanged=false;
  const off=await issue();owner(["-c","update marketing_v2_private.publication_control set emergency_off=true"]);
  assert.equal(await accept(off),false);
  owner(["-c","update marketing_v2_private.publication_control set emergency_off=false"]);
  assert.equal(admission.syntheticEvents().length,3);assert.ok(admissionAuthReads>0&&admissionSqlReads>0);
  console.log("PASS: 6E private synthetic analytics admission with real local Auth and SQL; session, replay, consent generation, revisions, content and emergency OFF");
 }finally{admission.dispose();scopeSet.clear();contentChanged=false;}
 // Dedicated directory: two real local campaigns, private PNG for each device,
 // one shared snapshot, one card per partner. No real jurisdiction or event.
 const directoryPath="/promociones",directoryImage=join(root,"directory.png");
 const directoryCampaign="00000000-0000-4000-8000-000000004011";
 const directoryDesktop=["00000000-0000-4000-8000-000000004012","00000000-0000-4000-8000-000000004013"];
 const directoryMobile=["00000000-0000-4000-8000-000000004014","00000000-0000-4000-8000-000000004015"];
 assert.equal(spawnSync(process.env.QA_MARKETING_PYTHON,["-c","from PIL import Image;import sys;Image.new('RGB',(720,405),(72,90,120)).save(sys.argv[1])",directoryImage]).status,0);
 const db=readFileSync(directoryImage),dh=createHash("sha256").update(db).digest("hex");
 for(const ids of [directoryDesktop,directoryMobile]){
  for(const [index,id] of ids.entries())ok(await svc.storage.from("marketing-v2-drafts").upload((index===0?campaign:directoryCampaign)+"/"+id+".png",db,{contentType:"image/png",upsert:false}));
 }
 owner(["-v","sha="+dh,"-v","bytes="+db.length,"-f","tests/marketing-v2-directory-fixture.sql"]);
 const directoryProjection=createBoundedEvidenceProjection(config,ep),directoryGate=createBoundedEvidenceAssetGate(config,{...ep,readProof,downloadPrivate});
 const beforeDirectoryReads=reads;
 const dr=await directoryProjection(directoryPath,"desktop",handle);
 assert.deepEqual(dr.pieces.map(x=>x.creativeId),directoryDesktop);assert.equal(reads,beforeDirectoryReads+1);
 assert.deepEqual((await directoryProjection(directoryPath,"mobile",handle)).pieces.map(x=>x.creativeId),directoryMobile);
 for(const id of directoryDesktop){
  const got=await directoryGate(directoryPath,"desktop",handle,id);assert.ok(got);assert.deepEqual(Buffer.from(got.bytes),db);
 }
 assert.equal(await directoryGate(directoryPath,"desktop",handle,directoryMobile[0]),null);
 owner(["-c","update public.marketing_campaigns set status='paused' where id='"+directoryCampaign+"'"]);
 assert.equal(await directoryGate(directoryPath,"desktop",handle,directoryDesktop[1]),null);
 assert.deepEqual((await directoryProjection(directoryPath,"desktop",handle)).pieces.map(x=>x.creativeId),[directoryDesktop[0]]);
 owner(["-c","update public.marketing_campaigns set status='approved' where id='"+directoryCampaign+"'"]);
 display=false;assert.equal((await directoryProjection(directoryPath,"desktop",handle)).pieces.length,0);assert.equal(await directoryGate(directoryPath,"desktop",handle,directoryDesktop[0]),null);display=true;
 console.log("PASS: real local directory snapshot, two partners, device-specific private PNG, consent and campaign revocation");
 // Exact Pages Request/Response boundary with real local Auth/SQL/Storage, synthetic eligibility.
 const boundarySource=readFileSync(new URL("../functions/api/marketing-v2/[[path]].ts",import.meta.url),"utf8");
 const boundaryJs=ts.transpileModule(boundarySource,{compilerOptions:{target:ts.ScriptTarget.ES2023,module:ts.ModuleKind.ESNext}}).outputText;
 const {handleMarketingV2Request:publicHttp}=await import("data:text/javascript;base64,"+Buffer.from(boundaryJs).toString("base64"));
 const httpRuntime={mode:"isolated",enabled:()=>config.enabled===true&&config.emergencyOff===false,
  resolveSession:async(token,signal)=>{if(token!==session.access_token)return null;const actual=await localJson("/auth/v1/user",userHeaders,signal,undefined,65536);return actual?.id===user.id&&!actual.is_anonymous?handle:null;},
  page:directoryProjection,asset:directoryGate};
 const httpBase="https://sharkania.com/api/marketing-v2",query="?path=%2Fpromociones&device=desktop";
 const requestPublic=(route,headers={Authorization:"Bearer "+session.access_token})=>new Request(httpBase+route+query,{headers});
 const httpRead=(route,runtime=httpRuntime,headers)=>publicHttp({request:requestPublic(route,headers),env:{}},()=>{throw Error("unexpected admin transport");},runtime);
 const priorReads=reads,reply=await httpRead("/page");assert.equal(reply.status,200);
 assert.equal(reads,priorReads+1);assert.equal(reply.headers.get("cache-control"),"private, no-store, max-age=0");
 const data=await reply.json();assert.equal(data.legacyFallback,false);assert.deepEqual(data.pieces.map(x=>x.creativeId),directoryDesktop);
 for(const p of data.pieces){assert.equal(p.image.src,"/api/marketing-v2/asset/"+p.creativeId+query);assert.equal(p.destinationUrl,undefined);assert.equal(p.sourceUrl,undefined);assert.equal(p.telemetry,undefined);}
 const imageReply=await httpRead("/asset/"+directoryDesktop[0]);assert.equal(imageReply.status,200);
 assert.equal(imageReply.headers.get("content-type"),"image/png");assert.deepEqual(Buffer.from(await imageReply.arrayBuffer()),db);
 assert.equal((await httpRead("/asset/"+directoryMobile[0])).status,404);
 assert.equal((await httpRead("/page",httpRuntime,{Authorization:"Bearer fake.jwt.signature"})).status,404);
 display=false;assert.equal((await httpRead("/page")).status,404);assert.equal((await httpRead("/asset/"+directoryDesktop[0])).status,404);display=true;
 assert.equal((await publicHttp({request:requestPublic("/page"),env:{MARKETING_V2_PUBLIC_ENABLED:"true"}},()=>{throw Error("network while OFF");})).status,404);
 assert.equal((await httpRead("/page",{...httpRuntime,enabled:()=>false})).status,404);
 console.log("PASS: exact protected Pages HTTP seam, real local Auth/SQL/private PNG, minimal DTO, device/session/consent and hard production OFF");

 // Synthetic mobile image and actual shared page/asset HTTP + browser harness.
 const mobile=join(root,"mobile.png");
 assert.equal(spawnSync(process.env.QA_MARKETING_PYTHON,["-c","from PIL import Image;import sys;Image.new('RGB',(640,200),(36,110,130)).save(sys.argv[1])",mobile]).status,0);
 const mb=readFileSync(mobile),mh=createHash("sha256").update(mb).digest("hex");
 ok(await svc.storage.from("marketing-v2-drafts").upload(campaign+"/00000000-0000-4000-8000-000000004005.png",mb,{contentType:"image/png",upsert:false}));
 owner(["-v","sha="+mh,"-v","bytes="+mb.length,"-f","tests/marketing-v2-page-browser-fixture.sql"]);
 // Keep fixture audience expiry short and fresh for this new isolated browser session.
 const liveProviders={...providers,readAudience:async()=>({countryCode:"XY",verifiedAgeThreshold:21,validUntil:new Date(Date.now()+60000).toISOString()}),readContent:async()=>({path,family:"article",contentId:"qa-post",category:"Noticias",sponsorship:{kind:"none"},articleLength:"long",validUntil:new Date(Date.now()+60000).toISOString()})};
 await runProjectionBrowserQA({resolve:createIsolatedPageProjection(config,liveProviders),gate:createIsolatedAssetGate(config,{...liveProviders,readProof,downloadPrivate}),owner,
  // The loopback Vite harness checks its own random capability. Keep the real
  // disposable JWT inside Node; no actual Auth credential reaches Chromium.
  protectedTransport:req=>publicHttp({request:new Request(req,{headers:{Authorization:"Bearer "+session.access_token}}),env:{}},()=>{throw Error("unexpected admin transport");},httpRuntime)
 });
 // Removing only the synthetic fixture asset proves the SQL does not return absent creatives.
 ok(await svc.storage.from("marketing-v2-drafts").remove([asset]));await empty({});
 console.log("PASS: service-only SQL page projection, database OFF/emergency, audience/scope/sponsor, missing asset, private data and real PostgREST integration");
}finally{
 owner(["-c","update marketing_v2_private.publication_control set enabled=false,emergency_off=true"]);
 rmSync(root,{recursive:true,force:true});
}
