// Real disposable GoTrue/REST/SQL only, no production credentials or requests.
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {execFileSync,spawnSync} from "node:child_process";
import {readFileSync} from "node:fs";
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
const admin=await identity("super_admin"),player=await identity("player");
const path="/glosario",slug="qa-admin-context-"+randomUUID(),club=randomUUID(),league=randomUUID(),tour=randomUUID(),term=randomUUID(),promo=randomUUID(),partner=randomUUID();
const familyPath=(family)=>({club:"/clubs/"+slug,league:"/leagues/"+slug,tournament:"/tournament/"+slug,education:"/glosario/"+slug,promotion_detail:"/promociones/"+slug})[family];
const deadline=new Date(Date.now()+86400000).toISOString();
const base={p_path:path,p_expected_revision:0,p_family:"education",p_partner_slug:null,p_editorial_relevant:true,p_evidence_url:"https://source.example/review",p_review_due_at:deadline,p_enabled:true,p_reason:"Synthetic reviewed editorial context",p_confirmed:true};
const save=(c,patch={})=>c.rpc("marketing_save_surface_review",{...base,...patch});
const read=(c,p=path)=>c.rpc("marketing_read_surface_review",{p_path:p});
const reject=async(p,code)=>{const r=await p;assert.ok(r.error,"expected rejection");if(code)assert.equal(r.error.code,code,r.error.message);};
const flags=owner("select jsonb_build_object('editor',(select enabled from marketing_v2_private.editor_control),'upload',(select enabled from marketing_v2_private.upload_control),'publication',(select enabled from marketing_v2_private.publication_control),'emergency',(select emergency_off from marketing_v2_private.publication_control))");
const old=JSON.parse(flags);
const snapshot=()=>owner("select jsonb_build_array((select count(*) from public.marketing_campaigns),(select count(*) from public.marketing_assignments),(select count(*) from public.marketing_placements where enabled),(select count(*) from public.marketing_market_permissions),(select count(*) from marketing_v2_private.measurement_events))");
const before=snapshot();
let fixtureCreated=false;
try{
 owner("update marketing_v2_private.editor_control set enabled=false where singleton;update marketing_v2_private.upload_control set enabled=false where singleton;update marketing_v2_private.publication_control set enabled=false,emergency_off=true where singleton");
 await reject(save(admin.c),"42501");await reject(read(admin.c),"42501");
 owner("update marketing_v2_private.editor_control set enabled=true where singleton");
 await reject(save(admin.c),"42501");
 owner("update marketing_v2_private.upload_control set enabled=true where singleton");
 for(const c of [anon,svc,player.c]){await reject(save(c));await reject(read(c));}
 assert.equal(ok(await read(admin.c)),null);
 for(const patch of [{p_confirmed:false},{p_evidence_url:"http://source.example"},{p_reason:" "},{p_family:"club"},{p_editorial_relevant:false},{p_review_due_at:new Date(Date.now()-1000).toISOString()},{p_review_due_at:new Date(Date.now()+91*86400000).toISOString()}])await reject(save(admin.c,patch),"22023");
 const one=ok(await save(admin.c));assert.equal(one.path,path);assert.equal(one.entityId,null);assert.equal(one.enabled,true);assert.equal(one.revision,1);assert.deepEqual(ok(await read(admin.c)),one);
 assert.equal(owner("select marketing_v2_private.read_reviewed_surface_context('/glosario') is null"),"t","publication OFF even after review");
 const race=await Promise.all([save(admin.c,{p_expected_revision:1,p_reason:"Synthetic A"}),save(admin.c,{p_expected_revision:1,p_reason:"Synthetic B"})]);
 assert.equal(race.filter(r=>!r.error).length,1);assert.equal(race.find(r=>r.error)?.error.code,"40001");
 assert.equal(ok(await read(admin.c)).revision,2);
 const revoke={p_expected_revision:2,p_enabled:false,p_family:null,p_partner_slug:null,p_editorial_relevant:null,p_evidence_url:null,p_review_due_at:null,p_reason:"Synthetic revoke"};
 const three=ok(await save(admin.c,revoke));assert.equal(three.revision,3);assert.equal(three.enabled,false);assert.equal(three.id,one.id);assert.equal(three.evidenceUrl,one.evidenceUrl);assert.equal(three.reviewedAt,race.find(r=>!r.error).data.reviewedAt);
 await reject(save(admin.c,{...revoke,p_expected_revision:3}),"22023");
 // Exact dynamic identity derived from the route, never from a client-supplied UUID.
 const ddl=readFileSync(new URL("./marketing-v2-reviewed-contexts-smoke.sql",import.meta.url),"utf8").split("DO $qa$")[0].replace("BEGIN;","");
 owner(ddl);fixtureCreated=true;
 owner("insert into public.marketing_partners(id,slug,name,active) values('"+partner+"','"+slug+"','Synthetic context partner',true);"+
 "insert into public.clubs values('"+club+"','"+slug+"',true);insert into public.leagues values('"+league+"','"+slug+"','active');"+
 "insert into public.tournaments(id,slug,club_id,league_id,status) values('"+tour+"','"+slug+"','"+club+"','"+league+"','scheduled');"+
 "insert into public.glossary_terms values('"+term+"','"+slug+"',true);"+
 "insert into public.blog_posts(id,slug,title,category,published,published_at,tags,body) values('"+promo+"','"+slug+"','Synthetic promotion','Promociones',true,now()-interval '1 day',array['partner:"+slug+"','verified-on:'||((now() at time zone 'America/Santiago')::date-1)::text,'review-by:'||((now() at time zone 'America/Santiago')::date+1)::text],'[]');"+
 "insert into marketing_v2_private.article_editorial_rules(article_id,partner_id,revision) values('"+promo+"','"+partner+"',1)");
 const expected={club,league,tournament:tour,education:term,promotion_detail:promo};
 for(const family of Object.keys(expected)){
  const r=ok(await save(admin.c,{p_path:familyPath(family),p_family:family,p_editorial_relevant:family==="education",p_partner_slug:family==="education"?null:slug}));
  assert.equal(r.entityId,expected[family]);assert.equal(r.revision,1);
 }
 await reject(save(admin.c,{p_path:familyPath("tournament"),p_family:"tournament",p_editorial_relevant:false,p_expected_revision:1,p_partner_slug:null}),"22023");
 owner("update public.glossary_terms set slug='qa-replaced' where id='"+term+"';insert into public.glossary_terms values(gen_random_uuid(),'"+slug+"',true)");
 await reject(save(admin.c,{p_path:familyPath("education"),p_expected_revision:1}),"22023");
 assert.equal(ok(await read(admin.c,familyPath("education"))).entityId,term);
 assert.equal(owner("select count(*) from public.marketing_change_log where entity='surface_context_review'"),"8");
 assert.equal(owner("select count(*) from public.marketing_change_log where entity='surface_context_review' and actor_id='"+admin.id+"' and (reason::jsonb->'after'->>'revision')::integer=next_revision"),"8");
 assert.equal(snapshot(),before,"no campaign, placement, market, assignment or event side effects");
 owner("update public.profiles set role='player' where id='"+admin.id+"'");
 await reject(save(admin.c,{p_expected_revision:3}),"42501");await reject(read(admin.c),"42501");
 owner("update public.profiles set role='super_admin' where id='"+admin.id+"'");
 const stale=createClient(url,anonKey,{...opts,global:{headers:{Authorization:"Bearer "+admin.token}}});
 ok(await admin.c.auth.signOut());await reject(save(stale,{p_expected_revision:3}));await reject(read(stale));
 const blocked=spawnSync("psql",["-X","-v","ON_ERROR_STOP=1","-f","docs/marketing-v2-reviewed-contexts-admin-rollback.NO-GO.sql"],{encoding:"utf8"});
 assert.notEqual(blocked.status,0);assert.match(blocked.stderr,/Reviewed context history exists/);
 console.log("PASS: live admin surface review, OFF gates, role/session, exact dynamic identity, concurrent CAS, explicit revoke, audit and no publication; historical rollback denied");
}finally{
 owner("delete from public.marketing_change_log where entity='surface_context_review' and actor_id='"+admin.id+"';delete from marketing_v2_private.surface_context_reviews where path='/glosario' or path like '%/"+slug+"';"+
 "delete from marketing_v2_private.article_editorial_rules where article_id='"+promo+"';delete from public.blog_posts where id='"+promo+"';delete from public.marketing_partners where id='"+partner+"';"+
 "update marketing_v2_private.editor_control set enabled="+old.editor+" where singleton;update marketing_v2_private.upload_control set enabled="+old.upload+" where singleton;update marketing_v2_private.publication_control set enabled="+old.publication+",emergency_off="+old.emergency+" where singleton");
 if(fixtureCreated)owner("drop table public.academy_lessons,public.academy_modules,public.glossary_terms,public.tournaments,public.leagues,public.clubs");
}
