import assert from "node:assert/strict";
import {readFileSync,mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {randomUUID,createHash} from "node:crypto";
import {createClient} from "@supabase/supabase-js";
import ts from "typescript";
import {runProjectionBrowserQA} from "./marketing-v2-page-browser.qa.mjs";
assert.equal(process.env.GITHUB_ACTIONS,"true");
assert.equal(process.env.QA_SUPABASE_URL,"http://127.0.0.1:54321");
assert.equal(process.env.PGHOST,"127.0.0.1");assert.equal(process.env.PGPORT,"54322");assert.equal(process.env.PGDATABASE,"postgres");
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
 let reads=0;
 const readSnapshot=createIsolatedSnapshotReader(async(name,args)=>{reads++;return await svc.rpc(name,args);});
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
 const readProof=createIsolatedAssetProofReader(async(name,args)=>await svc.rpc(name,args));
 let downloads=0;
 const downloadPrivate=async proof=>{downloads++;const b=ok(await svc.storage.from("marketing-v2-drafts").download(proof.path));assert.ok(b.size<=2097152);return new Uint8Array(await b.arrayBuffer());};
 const gate=createIsolatedAssetGate(config,{...providers,readProof,downloadPrivate});
 const delivered=await gate(path,"desktop",{},piece);assert.ok(delivered);assert.equal(delivered.mime,"image/png");assert.equal(delivered.nosniff,"nosniff");assert.equal(delivered.cacheControl,"private, no-store, max-age=0");assert.deepEqual(Buffer.from(delivered.bytes),bytes);
 const count=downloads;assert.equal(await gate(path,"mobile",{},piece),null);assert.equal(await gate("/admin","desktop",{},piece),null);assert.equal(await gate(path,"desktop",{},campaign),null);assert.equal(downloads,count);
 const corrupt=createIsolatedAssetGate(config,{...providers,readProof,downloadPrivate:async proof=>{const b=await downloadPrivate(proof);b[0]^=1;return b;}});
 assert.equal(await corrupt(path,"desktop",{},piece),null);
 const pausedDuringDownload=createIsolatedAssetGate(config,{...providers,readProof,downloadPrivate:async proof=>{const b=await downloadPrivate(proof);owner(["-c","update marketing_v2_private.publication_control set emergency_off=true"]);return b;}});
 assert.equal(await pausedDuringDownload(path,"desktop",{},piece),null);assert.equal(await gate(path,"desktop",{},piece),null);
 owner(["-c","update marketing_v2_private.publication_control set emergency_off=false"]);
 console.log("PASS: real private asset bytes, service-only proof, selected ID, hash, device/path, no-store and revoke during download");
 // Synthetic mobile image and actual shared page/asset HTTP + browser harness.
 const mobile=join(root,"mobile.png");
 assert.equal(spawnSync(process.env.QA_MARKETING_PYTHON,["-c","from PIL import Image;import sys;Image.new('RGB',(640,200),(36,110,130)).save(sys.argv[1])",mobile]).status,0);
 const mb=readFileSync(mobile),mh=createHash("sha256").update(mb).digest("hex");
 ok(await svc.storage.from("marketing-v2-drafts").upload(campaign+"/00000000-0000-4000-8000-000000004005.png",mb,{contentType:"image/png",upsert:false}));
 owner(["-v","sha="+mh,"-v","bytes="+mb.length,"-f","tests/marketing-v2-page-browser-fixture.sql"]);
 // Keep fixture audience expiry short and fresh for this new isolated browser session.
 const liveProviders={...providers,readAudience:async()=>({countryCode:"XY",verifiedAgeThreshold:21,validUntil:new Date(Date.now()+60000).toISOString()}),readContent:async()=>({path,family:"article",contentId:"qa-post",category:"Noticias",sponsorship:{kind:"none"},articleLength:"long",validUntil:new Date(Date.now()+60000).toISOString()})};
 await runProjectionBrowserQA({resolve:createIsolatedPageProjection(config,liveProviders),gate:createIsolatedAssetGate(config,{...liveProviders,readProof,downloadPrivate}),owner});
 // Removing only the synthetic fixture asset proves the SQL does not return absent creatives.
 ok(await svc.storage.from("marketing-v2-drafts").remove([asset]));await empty({});
 console.log("PASS: service-only SQL page projection, database OFF/emergency, audience/scope/sponsor, missing asset, private data and real PostgREST integration");
}finally{
 owner(["-c","update marketing_v2_private.publication_control set enabled=false,emergency_off=true"]);
 rmSync(root,{recursive:true,force:true});
}
