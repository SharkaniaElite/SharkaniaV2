// Essential partner editor: actual disposable Auth, REST and SQL, no production access.
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {execFileSync} from "node:child_process";
import {createClient} from "@supabase/supabase-js";
assert.equal(process.env.GITHUB_ACTIONS,"true");
const url=process.env.QA_SUPABASE_URL,anonKey=process.env.QA_SUPABASE_ANON_KEY,serviceKey=process.env.QA_SUPABASE_SERVICE_ROLE_KEY;
assert.equal(url,"http://127.0.0.1:54321");assert.equal(process.env.PGHOST,"127.0.0.1");assert.equal(process.env.PGPORT,"55432");assert.equal(process.env.PGDATABASE,"postgres");assert.ok(anonKey&&serviceKey&&anonKey!==serviceKey);
const opts={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}};
const svc=createClient(url,serviceKey,opts),anon=createClient(url,anonKey,opts);
const ok=r=>{assert.ok(!r.error,r.error?.message);return r.data;};
const owner=sql=>execFileSync("psql",["-X","-qAt","-v","ON_ERROR_STOP=1","-c",sql],{encoding:"utf8"}).trim();
async function identity(role){
 const email=randomUUID()+"@example.test",password=randomUUID()+"Aa9!";
 const u=ok(await svc.auth.admin.createUser({email,password,email_confirm:true})).user;
 ok(await svc.from("profiles").insert({id:u.id,role}));
 const c=createClient(url,anonKey,opts),session=ok(await c.auth.signInWithPassword({email,password})).session;
 assert.ok(session?.access_token);
 return {c,id:u.id,token:session.access_token};
}
const admin=await identity("super_admin"),player=await identity("player"),slug="qa-"+randomUUID();
const save=(c,patch={})=>c.rpc("marketing_save_partner",{p_id:null,p_expected_revision:null,p_slug:slug,p_name:"Synthetic partner",...patch});
try{
 assert.equal(owner("select enabled from marketing_v2_private.editor_control where singleton"),"f");
 assert.ok((await save(admin.c)).error,"OFF direct RPC must fail");
 owner("update marketing_v2_private.editor_control set enabled=true where singleton");
 for(const c of [anon,svc,player.c])assert.ok((await save(c)).error,"unauthorized caller must fail");
 const one=ok(await save(admin.c));assert.equal(one.active,false);assert.equal(one.revision,1);assert.equal(one.slug,slug);
 assert.equal(owner("select active::text||':'||cardinality(approved_destination_hosts)::text from public.marketing_partners where id='"+one.id+"'"),"false:0");
 assert.ok((await save(admin.c)).error,"duplicate slug");
 assert.ok((await save(admin.c,{p_id:one.id,p_expected_revision:1,p_slug:slug+"-changed"})).error,"immutable slug");
 assert.ok((await admin.c.from("marketing_partners").update({active:true}).eq("id",one.id)).error,"direct write denied");
 const two=ok(await save(admin.c,{p_id:one.id,p_expected_revision:1,p_name:"Renamed synthetic partner"}));
 assert.equal(two.id,one.id);assert.equal(two.revision,2);assert.equal(two.active,false);
 assert.equal((await save(admin.c,{p_id:one.id,p_expected_revision:1})).error?.code,"40001");
 assert.equal(owner("select count(*) from public.marketing_change_log where entity='partner' and entity_id='"+one.id+"'"),"2");
 owner("update public.profiles set role='player' where id='"+admin.id+"'");
 assert.ok((await save(admin.c,{p_id:one.id,p_expected_revision:2})).error,"demotion");
 owner("update public.profiles set role='super_admin' where id='"+admin.id+"'");
 const stale=createClient(url,anonKey,{...opts,global:{headers:{Authorization:"Bearer "+admin.token}}});
 ok(await admin.c.auth.signOut());
 assert.ok((await save(stale,{p_id:one.id,p_expected_revision:2})).error,"revoked session");
 assert.equal(owner("select revision from public.marketing_partners where id='"+one.id+"'"),"2");
 console.log("PASS: essential partner CRUD with live Auth, editor OFF, role, revision and no activation/host grants");
}finally{
 owner("update marketing_v2_private.editor_control set enabled=false where singleton; delete from public.marketing_change_log where entity='partner' and entity_id in (select id::text from public.marketing_partners where slug='"+slug+"'); delete from public.marketing_partners where slug='"+slug+"'");
}
