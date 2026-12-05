// Real local GoTrue/PostgREST/Storage API tests. Never imported by general unit tests.
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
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
const path=saved.id+"/"+randomUUID()+".png";
const png=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jf2sAAAAASUVORK5CYII=","base64");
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
 ok(await svc.storage.from(bucket).remove([path]),"synthetic cleanup");
 ok(await svc.storage.from(legacy).remove(["qa.png"]),"legacy cleanup");
}
