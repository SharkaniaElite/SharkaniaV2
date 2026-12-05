// Real local GoTrue/PostgREST/Storage API tests. Never imported by general unit tests.
import assert from "node:assert/strict";
import {randomUUID,createHash} from "node:crypto";
import {deflateSync} from "node:zlib";
import {createClient} from "@supabase/supabase-js";
const url=process.env.QA_SUPABASE_URL;
assert.equal(process.env.GITHUB_ACTIONS,"true","Run only in isolated CI");
assert.equal(url,"http://127.0.0.1:54321","Loopback-only");
const anonKey=process.env.QA_SUPABASE_ANON_KEY,serviceKey=process.env.QA_SUPABASE_SERVICE_ROLE_KEY;
assert.ok(anonKey&&serviceKey&&anonKey!==serviceKey,"Missing local keys");
const opts={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}};
const svc=createClient(url,serviceKey,opts);
const anon=createClient(url,anonKey,opts);
const bucket="marketing-v2-drafts",legacy="marketing-v2-legacy-qa";
function ok(r,label){assert.ok(!r.error,label+": "+(r.error?.message??""));return r.data;}
function denied(r,label){assert.ok(r.error,label+" unexpectedly succeeded");}
async function identity(role){
 const email=role+"-"+randomUUID()+"@example.test",password=randomUUID()+"Aa9!";
 const user=ok(await svc.auth.admin.createUser({email,password,email_confirm:true,user_metadata:{role:"super_admin"}}),"create synthetic user").user;
 ok(await svc.from("profiles").insert({id:user.id,role}),"synthetic profile");
 const client=createClient(url,anonKey,opts);
 const session=ok(await client.auth.signInWithPassword({email,password}),"GoTrue login").session;
 assert.ok(session?.access_token,"Missing real local JWT");
 const actual=ok(await client.auth.getUser(),"GoTrue getUser").user;
 assert.equal(actual.id,user.id);
 return client;
}
const admin=await identity("super_admin"),player=await identity("player");
const meta={title:"Synthetic QA draft",partner:"wptglobal",summary:"",sourceUrl:"",destinationUrl:"",startsAt:"",endsAt:"",reviewDueAt:"",placements:[]};
const saved=ok(await admin.rpc("marketing_save_draft",{p_id:null,p_expected_revision:null,p_payload:meta}),"admin draft JWT");
assert.equal(saved.revision,1);
denied(await player.rpc("marketing_save_draft",{p_id:null,p_expected_revision:null,p_payload:meta}),"spoofed user_metadata role");
denied(await anon.rpc("marketing_save_draft",{p_id:null,p_expected_revision:null,p_payload:meta}),"anonymous RPC");
const creativeId=randomUUID(),path=saved.id+"/"+creativeId+".png";
// Generate a real, deterministic synthetic 970x250 RGB PNG without a new dependency.
// Fixture knows its dimensions; this is not the future server's untrusted image decoder.
function crc32(bytes){let c=0xffffffff;for(const b of bytes){c^=b;for(let i=0;i<8;i++)c=(c>>>1)^((c&1)?0xedb88320:0);}return (c^0xffffffff)>>>0;}
function chunk(name,data){const t=Buffer.from(name),length=Buffer.alloc(4),crc=Buffer.alloc(4);length.writeUInt32BE(data.length);crc.writeUInt32BE(crc32(Buffer.concat([t,data])));return Buffer.concat([length,t,data,crc]);}
const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(970);ihdr.writeUInt32BE(250,4);ihdr[8]=8;ihdr[9]=2;
const png=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk("IHDR",ihdr),chunk("IDAT",deflateSync(Buffer.alloc((970*3+1)*250))),chunk("IEND",Buffer.alloc(0))]);
let registered=false;
const info=ok(await svc.storage.getBucket(bucket),"private bucket");
assert.equal(info.public,false);
assert.equal(info.file_size_limit,2097152);
assert.deepEqual([...info.allowed_mime_types].sort(),["image/jpeg","image/png","image/webp"]);
ok(await svc.storage.createBucket(legacy,{public:true}),"create synthetic legacy bucket");
ok(await svc.storage.from(bucket).upload(path,png,{contentType:"image/png",upsert:false}),"service upload");
ok(await svc.storage.from(legacy).upload("qa.png",png,{contentType:"image/png",upsert:false}),"legacy upload");
try{
 const read=ok(await svc.storage.from(bucket).download(path),"service download");
 assert.deepEqual(Buffer.from(await read.arrayBuffer()),png);
 const adminId=ok(await admin.auth.getUser(),"admin identity").user.id;
 const playerId=ok(await player.auth.getUser(),"player identity").user.id;
 const input={p_actor:adminId,p_campaign:saved.id,p_creative:creativeId,p_expected_revision:1,p_device:"desktop",
  p_format:"billboard",p_width:970,p_height:250,p_alt:"Synthetic QA",p_mime:"image/png",p_bytes:png.length,
  p_checksum:createHash("sha256").update(png).digest("hex")};
 for(const [label,c] of [["anon",anon],["player",player],["admin",admin]]){
  denied(await c.rpc("marketing_register_creative",input),label+" registration RPC");
 }
 denied(await svc.rpc("marketing_register_creative",{...input,p_actor:playerId}),"nonadmin actor");
 denied(await svc.rpc("marketing_register_creative",{...input,p_creative:randomUUID()}),"missing object");
 denied(await svc.rpc("marketing_register_creative",{...input,p_bytes:png.length-1}),"storage size mismatch");
 denied(await svc.rpc("marketing_register_creative",{...input,p_expected_revision:2}),"stale campaign revision");
 const before=ok(await admin.from("marketing_campaigns").select("revision").eq("id",saved.id).single(),"unchanged draft");
 assert.equal(before.revision,1);
 const receipt=ok(await svc.rpc("marketing_register_creative",input),"trusted registration");
 registered=true;
 assert.deepEqual(receipt,{id:creativeId,campaignRevision:2,creativeRevision:1});
 assert.deepEqual(ok(await svc.rpc("marketing_register_creative",input),"idempotent retry"),receipt);
 denied(await svc.rpc("marketing_register_creative",{...input,p_checksum:"0".repeat(64)}),"conflicting retry");
 const row=ok(await admin.from("marketing_creatives").select("approved,checksum,storage_path,verified_bytes").eq("id",creativeId).single(),"admin metadata");
 assert.equal(row.approved,false);assert.equal(row.checksum,input.p_checksum);assert.equal(row.storage_path,path);assert.equal(row.verified_bytes,png.length);
 const rows=ok(await player.from("marketing_creatives").select("id").eq("id",creativeId),"nonadmin metadata filtering");
 assert.equal(rows.length,0);
 const campaign=ok(await admin.from("marketing_campaigns").select("status,revision").eq("id",saved.id).single(),"campaign after attachment");
 assert.deepEqual(campaign,{status:"draft",revision:2});
 const audit=ok(await admin.from("marketing_change_log").select("action").eq("entity_id",creativeId),"creative audit");
 assert.deepEqual(audit,[{action:"creative_registered"}]);
 denied(await admin.rpc("marketing_save_draft",{p_id:saved.id,p_expected_revision:2,p_payload:meta}),"legacy simple writer cannot overwrite advanced draft");
 console.log("PASS: service-only registration, actual object metadata, optimistic revision, idempotency and audit");
 denied(await svc.storage.from(bucket).upload("bad.svg",Buffer.from("<svg/>"),{contentType:"image/svg+xml",upsert:false}),"bucket MIME enforcement");
 denied(await svc.storage.from(bucket).upload("large.png",Buffer.alloc(2097153),{contentType:"image/png",upsert:false}),"bucket size enforcement");
 for(const [label,client] of [["anon",anon],["player",player],["admin",admin]]){
  const b=client.storage.from(bucket);
  denied(await b.download(path),label+" direct download");
  denied(await b.createSignedUrl(path,60),label+" signed URL");
  denied(await b.upload(randomUUID()+".png",png,{contentType:"image/png",upsert:false}),label+" direct upload");
  const listed=await b.list(saved.id);
  assert.ok(listed.error||listed.data?.length===0,label+" list leak");
  await b.remove([path]); // Some Storage versions report empty success for RLS filtered DELETE.
  await client.storage.updateBucket(bucket,{public:true});
  const binfo=ok(await svc.storage.getBucket(bucket),"bucket after denied mutation");
  assert.equal(binfo.public,false,label+" changed private bucket");
  assert.ok(ok(await svc.storage.from(bucket).download(path),"object survives denied delete"),label+" deleted object");
 }
 const pub=svc.storage.from(bucket).getPublicUrl(path).data.publicUrl;
 assert.equal(new URL(pub).origin,url);
 assert.ok(!(await fetch(pub,{redirect:"error"})).ok,"Private object accessible publicly");
 const legacyRead=ok(await admin.storage.from(legacy).download("qa.png"),"legacy access preserved");
 assert.deepEqual(Buffer.from(await legacyRead.arrayBuffer()),png);
 console.log("PASS: real local GoTrue JWT, Storage API privacy, size/MIME limits and legacy isolation");
}finally{
 // A registered object is retained until the disposable local stack is destroyed.
 if(!registered)ok(await svc.storage.from(bucket).remove([path]),"unregistered synthetic cleanup");
 ok(await svc.storage.from(legacy).remove(["qa.png"]),"legacy cleanup");
}
