// Local-only integration: authenticated handler, actual decoder, real Supabase API.
import assert from "node:assert/strict";
import {randomBytes,randomUUID,createHash} from "node:crypto";
import {spawnSync} from "node:child_process";
import {createClient} from "@supabase/supabase-js";
import {createLocalCreativeGateway} from "../scripts/marketing-v2-local/gateway.mjs";
import {startLocalCreativeServer} from "../scripts/marketing-v2-local/http.mjs";
const url=process.env.QA_SUPABASE_URL,anonKey=process.env.QA_SUPABASE_ANON_KEY,serviceKey=process.env.QA_SUPABASE_SERVICE_ROLE_KEY;
assert.equal(process.env.GITHUB_ACTIONS,"true");assert.equal(url,"http://127.0.0.1:54321");
const python=process.env.QA_MARKETING_PYTHON;
const config={url,anonKey,serviceKey,operationSecret:randomBytes(32),python};
const gateway=createLocalCreativeGateway(config);
assert.throws(()=>createLocalCreativeGateway({url:"https://example.test",anonKey,serviceKey,operationSecret:randomBytes(32),python}));
const opts={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}};
const svc=createClient(url,serviceKey,opts);
function ok(r){assert.ok(!r.error,r.error?.message);return r.data;}
async function identity(role){
 const email=randomUUID()+"@example.test",password=randomUUID()+"Aa9!";
 const u=ok(await svc.auth.admin.createUser({email,password,email_confirm:true,user_metadata:{role:"super_admin"}})).user;
 ok(await svc.from("profiles").insert({id:u.id,role}));
 const c=createClient(url,anonKey,opts);
 const session=ok(await c.auth.signInWithPassword({email,password})).session;
 return {c,token:session.access_token,id:u.id};
}
const admin=await identity("super_admin"),player=await identity("player");
const meta={title:"Synthetic gateway",partner:"wptglobal",summary:"",sourceUrl:"",destinationUrl:"",startsAt:"",endsAt:"",reviewDueAt:"",placements:[]};
const draft=ok(await admin.c.rpc("marketing_save_draft",{p_id:null,p_expected_revision:null,p_payload:meta}));
function makeImage(format,w=970,h=250,animated=false){
 const source=`from PIL import Image,PngImagePlugin
import sys
im=Image.new("RGB",(int(sys.argv[2]),int(sys.argv[3])),(20,120,90))
opts={}
if sys.argv[1]=="PNG":
 info=PngImagePlugin.PngInfo();info.add_text("PRIVATE","remove me");opts["pnginfo"]=info
if sys.argv[4]=="true":
 opts.update(save_all=True,append_images=[Image.new("RGB",im.size,(80,0,0))],duration=100,loop=0)
im.save(sys.stdout.buffer,format=sys.argv[1],**opts)`;
 const r=spawnSync(python,["-c",source,format,String(w),String(h),String(animated)],{maxBuffer:2097152});
 assert.equal(r.status,0);return r.stdout;
}
const png=makeImage("PNG"),jpeg=makeImage("JPEG"),webp=makeImage("WEBP");
const base={campaignId:draft.id,expectedRevision:1,requestId:randomUUID(),device:"desktop",format:"billboard",alt:"Synthetic test",mime:"image/png",base64:png.toString("base64")};
async function call(method,path,who,body){
 const headers={};if(who)headers.Authorization="Bearer "+who.token;
 if(body!==undefined)headers["Content-Type"]="application/json";
 return gateway(new Request("http://127.0.0.1:54323"+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body)}));
}
assert.equal((await call("POST","/creatives",null,base)).status,401);
assert.equal((await call("POST","/creatives",player,base)).status,403);
assert.equal((await call("POST","/creatives",admin,{...base,status:"approved"})).status,400);
for(const input of [
 {...base,base64:Buffer.from("<svg/>").toString("base64")},
 {...base,base64:jpeg.toString("base64")},
 {...base,base64:makeImage("PNG",969,250).toString("base64")},
 {...base,base64:makeImage("PNG",970,250,true).toString("base64")},
 {...base,base64:png.subarray(0,40).toString("base64")},
 {...base,base64:makeImage("PNG",1200,1200).toString("base64")}
])assert.equal((await call("POST","/creatives",admin,input)).status,422);
assert.equal((await call("POST","/creatives",admin,{...base,base64:"A".repeat(2800001)})).status,413);
const before=ok(await admin.c.from("marketing_campaigns").select("revision").eq("id",draft.id).single());assert.equal(before.revision,1);
const res=await call("POST","/creatives",admin,base);assert.equal(res.status,200,await res.clone().text());
const receipt=await res.json();assert.equal(receipt.campaignRevision,2);
const retry=await call("POST","/creatives",admin,base);assert.equal(retry.status,200);assert.deepEqual(await retry.json(),receipt);
assert.equal((await call("POST","/creatives",admin,{...base,alt:"changed"})).status,409);
assert.equal((await call("POST","/creatives",admin,{...base,requestId:randomUUID()})).status,409);
const previewPath="/creatives/"+receipt.id;
assert.equal((await call("GET",previewPath,null)).status,401);
assert.equal((await call("GET",previewPath,player)).status,403);
const preview=await call("GET",previewPath,admin);assert.equal(preview.status,200);assert.equal(preview.headers.get("content-type"),"image/png");assert.match(preview.headers.get("cache-control"),/no-store/);
const clean=Buffer.from(await preview.arrayBuffer());assert.ok(!clean.includes(Buffer.from("PRIVATE")));assert.ok(!clean.includes(Buffer.from("remove me")));
const row=ok(await admin.c.from("marketing_creatives").select("checksum,approved,verified_bytes").eq("id",receipt.id).single());
assert.equal(row.checksum,createHash("sha256").update(clean).digest("hex"));assert.equal(row.verified_bytes,clean.length);assert.equal(row.approved,false);
let revision=2;
for(const [mime,bytes] of [["image/jpeg",jpeg],["image/webp",webp]]){
 const r=await call("POST","/creatives",admin,{...base,mime,base64:bytes.toString("base64"),requestId:randomUUID(),expectedRevision:revision});
 assert.equal(r.status,200,await r.clone().text());revision++;assert.equal((await r.json()).campaignRevision,revision);
}
const final=ok(await admin.c.from("marketing_campaigns").select("revision,status").eq("id",draft.id).single());
assert.deepEqual(final,{revision:4,status:"draft"});
const audit=ok(await admin.c.from("marketing_change_log").select("action").eq("entity_id",draft.id));
assert.equal(audit.filter(a=>a.action==="creative_attached").length,3);
console.log("PASS: real raster decoding, bounded requests, sanitized PNG, authenticated preview and idempotent gateway");

const server=await startLocalCreativeServer(config);
try{
 const httpBase="http://127.0.0.1:54323";
 const headers={Authorization:"Bearer "+admin.token};
 const wrongOrigin=await fetch(httpBase+previewPath,{headers:{...headers,Origin:"https://example.test"}});
 assert.equal(wrongOrigin.status,403);
 const unauthorized=await fetch(httpBase+previewPath);assert.equal(unauthorized.status,401);
 const realPreview=await fetch(httpBase+previewPath,{headers});
 assert.equal(realPreview.status,200);assert.deepEqual(Buffer.from(await realPreview.arrayBuffer()),clean);
 assert.equal(realPreview.headers.get("access-control-allow-origin"),null);
 const over=await fetch(httpBase+"/creatives",{method:"POST",headers:{...headers,"Content-Type":"application/json"},body:" ".repeat(2800001)});
 assert.equal(over.status,413);
 const actualUpload=await fetch(httpBase+"/creatives",{method:"POST",headers:{...headers,"Content-Type":"application/json"},body:JSON.stringify({...base,expectedRevision:4,requestId:randomUUID()})});
 assert.equal(actualUpload.status,200,await actualUpload.clone().text());assert.equal((await actualUpload.json()).campaignRevision,5);
 // Simulate an interrupted operation by adding an unregistered private object with service credentials.
 const orphan=draft.id+"/"+randomUUID()+".png";
 ok(await svc.storage.from("marketing-v2-drafts").upload(orphan,png,{contentType:"image/png",upsert:false}));
 const reportPath=httpBase+"/reconcile/"+draft.id;
 assert.equal((await fetch(reportPath,{headers:{Authorization:"Bearer "+player.token}})).status,403);
 const report=await fetch(reportPath,{headers});assert.equal(report.status,200);
 assert.deepEqual(await report.json(),{registered:4,unregistered:1,missing:[],mode:"read_only_snapshot",deleted:0});
 assert.ok(ok(await svc.storage.from("marketing-v2-drafts").download(orphan)));
 console.log("PASS: real loopback HTTP upload/preview, origin and body controls, read-only orphan reconciliation");
}finally{
 await new Promise((resolve,reject)=>server.close(err=>err?reject(err):resolve()));
}

const save=(client,id,rev,payload)=>client.rpc("marketing_save_advanced_draft",{p_id:id,p_expected_revision:rev,p_payload:payload});
const stop=(client,id,rev,state,reason)=>client.rpc("marketing_stop_draft",{p_id:id,p_expected_revision:rev,p_state:state,p_reason:reason});
assert.ok((await save(player.c,draft.id,5,meta)).error);
assert.ok((await save(admin.c,draft.id,4,meta)).error);
assert.ok((await save(admin.c,draft.id,5,{...meta,partner:"coinpoker"})).error);
assert.ok((await save(admin.c,draft.id,5,{...meta,status:"approved"})).error);
const update=ok(await save(admin.c,draft.id,5,{...meta,title:"Edited after upload",placements:["article_mid"]}));
assert.equal(update.revision,6);
const pieces=ok(await admin.c.from("marketing_creatives").select("id,approved").eq("campaign_id",draft.id));
assert.equal(pieces.length,4);assert.ok(pieces.every(p=>!p.approved));
assert.ok((await stop(player.c,draft.id,6,"archived","QA")).error);
assert.ok((await stop(admin.c,draft.id,5,"paused","QA")).error);
assert.ok((await stop(admin.c,draft.id,6,"approved","QA")).error);
assert.equal(ok(await stop(admin.c,draft.id,6,"paused","QA pause")).revision,7);
// UX06A: historical preview is read-only, not a reactivation or relaxation of write guards.
async function assertHistoricalPreview(status,revision){
 const snapshot=async()=>({
  campaign:ok(await admin.c.from("marketing_campaigns").select("status,revision").eq("id",draft.id).single()),
  pieces:ok(await admin.c.from("marketing_creatives").select("id,approved,checksum,verified_bytes").eq("campaign_id",draft.id).order("id")),
  audit:ok(await admin.c.from("marketing_change_log").select("action").eq("entity_id",draft.id)).length
 });
 const before=await snapshot();
 assert.deepEqual(before.campaign,{status,revision});
 assert.equal(before.pieces.length,4);assert.ok(before.pieces.every(p=>!p.approved));
 const r=await call("GET",previewPath,admin);
 assert.equal(r.status,200,status+" historical preview");
 assert.equal(r.headers.get("content-type"),"image/png");assert.match(r.headers.get("cache-control"),/private, no-store/);
 assert.deepEqual(Buffer.from(await r.arrayBuffer()),clean);
 assert.equal((await call("GET",previewPath,null)).status,401);
 assert.equal((await call("GET",previewPath,player)).status,403);
 assert.equal((await call("POST","/creatives",admin,{...base,expectedRevision:revision,requestId:randomUUID()})).status,404);
 assert.equal((await call("GET","/reconcile/"+draft.id,admin)).status,404);
 assert.ok((await save(admin.c,draft.id,revision,meta)).error);
 assert.deepEqual(await snapshot(),before,"historical reads and denied writes preserve state and audit");
}
await assertHistoricalPreview("paused",7);
assert.equal(ok(await stop(admin.c,draft.id,7,"archived","QA archive")).revision,8);
await assertHistoricalPreview("archived",8);
console.log("PASS: UX06A local historical preview, exact PNG, role denials and immutable history");
console.log("PASS: advanced editor preserves creatives, rejects conflicts/approval, pauses and archives without deletion");
