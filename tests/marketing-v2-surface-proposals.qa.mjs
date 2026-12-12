// Actual disposable GoTrue/REST with real private PNGs from the lifecycle fixture.
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {readFileSync} from "node:fs";
import {spawnSync} from "node:child_process";
export async function runSurfaceProposalQA({owner,svc,anon,admin,player,campaign,partner,desktop,mobile,wrongCreative}){
 assert.equal(process.env.GITHUB_ACTIONS,"true");assert.equal(process.env.QA_SUPABASE_URL,"http://127.0.0.1:54321");assert.equal(process.env.PGHOST,"127.0.0.1");assert.equal(process.env.PGPORT,"55432");
 const q=x=>"'"+String(x).replaceAll("'","''")+"'";
 const original=JSON.parse(owner("select to_jsonb(c) from public.marketing_campaigns c where id="+q(campaign)));
 assert.equal(original.status,"draft");assert.equal(original.revision,1);
 const gate=owner("select enabled::text from marketing_v2_private.upload_control where singleton");
 const priorActive=owner("select active::text from public.marketing_partners where id="+q(partner));
 const statSql="jsonb_build_array((select count(*) from public.marketing_assignments where campaign_id="+q(campaign)+" and content_id is null),(select count(*) from public.marketing_assignments where enabled),(select count(*) from public.marketing_placements where enabled),(select count(*) from public.marketing_market_permissions),(select count(*) from marketing_v2_private.measurement_events))";
 const stat=()=>owner("select "+statSql);
 const before=stat();
 const generic=JSON.parse(owner("select jsonb_agg(placement_key order by placement_key) from public.marketing_assignments where campaign_id="+q(campaign)+" and content_id is null"));
 const staticId=randomUUID(),club=randomUUID(),clubReview=randomUUID(),other=randomUUID(),slug="qa-proposal-"+randomUUID();
 const path="/glosario",clubPath="/clubs/"+slug;
 const ddl=readFileSync(new URL("./marketing-v2-reviewed-contexts-smoke.sql",import.meta.url),"utf8").split("DO $qa$")[0].replace("BEGIN;","");
 const ok=r=>{assert.ok(!r.error,r.error?.message);return r.data;};
 const reject=async(p,code)=>{const r=await p;assert.ok(r.error,"expected rejection");if(code)assert.equal(r.error.code,code,r.error.message);};
 const read=(client,revision,p=path)=>client.rpc("marketing_read_surface_proposal",{p_campaign:campaign,p_expected_revision:revision,p_path:p});
 const base={p_campaign:campaign,p_expected_revision:1,p_path:path,p_context_revision:1,p_priority:30,p_desktop:desktop,p_mobile:mobile,p_remove:false,p_reason:"Synthetic explicit assignment",p_confirmed:true};
 const save=(client,patch={})=>client.rpc("marketing_save_surface_proposal",{...base,...patch});
 let made=false;
 try{
  owner("begin;"+ddl+"insert into public.clubs values("+[q(club),q(slug),"true"].join(",")+");"+
   "insert into public.marketing_partners(id,slug,name,active) values("+[q(other),q(slug),"'Synthetic other partner'","true"].join(",")+");"+
   "insert into marketing_v2_private.surface_context_reviews(id,path,family,entity_id,partner_id,editorial_relevant,enabled,evidence_url,reviewed_at,review_due_at) values ("+
   [q(staticId),q(path),"'education'","null","null","true","true","'https://source.example/review'","now()-interval '1 minute'","now()+interval '1 day'"].join(",")+"),("+
   [q(clubReview),q(clubPath),"'club'",q(club),q(other),"false","true","'https://source.example/review'","now()-interval '1 minute'","now()+interval '1 day'"].join(",")+");commit");made=true;
  owner("update marketing_v2_private.upload_control set enabled=false where singleton");
  await reject(save(admin), "42501");await reject(read(admin,1),"42501");
  owner("update marketing_v2_private.upload_control set enabled=true where singleton");
  for(const c of [anon,svc,player]){await reject(save(c));await reject(read(c,1));}
  assert.equal(ok(await read(admin,1,"/glosario/absent")),null);
  const empty=ok(await read(admin,1));assert.equal(empty.eligible,true);assert.equal(empty.proposal,null);assert.equal(empty.placement,"education_end");
  assert.equal(ok(await read(admin,1,clubPath)).eligible,false);
  for(const patch of [{p_path:clubPath},{p_confirmed:false},{p_reason:" "},{p_priority:101},{p_desktop:mobile},{p_desktop:wrongCreative},{p_path:"/promociones/freeroll-diario"}])await reject(save(admin,patch),"22023");
  await reject(save(admin,{p_context_revision:2}),"40001");
  const race=await Promise.all([save(admin),save(admin,{p_reason:"Synthetic concurrent"})]);assert.equal(race.filter(r=>!r.error).length,1);assert.equal(race.find(r=>r.error)?.error.code,"40001");
  const first=ok(race.find(r=>!r.error));assert.equal(first.revision,2);
  const got=ok(await read(admin,2));assert.deepEqual(got.proposal,{id:first.assignmentId,priority:30,desktop,mobile,contextRevision:1});
  assert.equal(owner("select (not enabled and explicit_device_selection and content_id="+q(staticId)+" and category is null)::text from public.marketing_assignments where id="+q(first.assignmentId)),"true");
  assert.equal(owner("select context_id::text||':'||context_revision from marketing_v2_private.surface_assignment_reviews where assignment_id="+q(first.assignmentId)),staticId+":1");
  // Real authenticated POST (not owner SQL) must permit the gate row lock.
  const preview=(revision)=>admin.rpc("marketing_read_surface_publication_contexts",{p_campaign:campaign,p_expected_revision:revision});
  const previewState=()=>owner("select jsonb_build_array((select to_jsonb(c) from public.marketing_campaigns c where id="+q(campaign)+"),(select to_jsonb(a) from public.marketing_assignments a where id="+q(first.assignmentId)+"),(select count(*) from public.marketing_change_log),"+statSql+")");
  const beforePreview=previewState();
  assert.deepEqual(ok(await preview(2)),[{assignmentId:first.assignmentId,path,contextRevision:1,boundRevision:1,eligible:true}]);
  await reject(preview(1),"40001");
  const editorGate=owner("select enabled::text from marketing_v2_private.editor_control where singleton");assert.equal(editorGate,"true");
  try{owner("update marketing_v2_private.editor_control set enabled=false where singleton");await reject(preview(2),"42501");}finally{owner("update marketing_v2_private.editor_control set enabled="+editorGate+" where singleton");}
  assert.equal(previewState(),beforePreview,"preview POST never mutates campaign, assignment, audit, markets or events");
  console.log("PASS: authenticated REST approval preview with editor gate lock, OFF denial, CAS and no mutation");
  // Saving general metadata must retain the exact proposal rather than dropping or replacing it.
  const payload={title:original.title,partner:"wptglobal",summary:original.summary??"",sourceUrl:original.source_url??"",destinationUrl:original.destination_url??"",startsAt:new Date(original.starts_at).toISOString(),endsAt:new Date(original.ends_at).toISOString(),reviewDueAt:new Date(original.review_due_at).toISOString(),placements:generic};
  const meta=ok(await admin.rpc("marketing_save_advanced_draft",{p_id:campaign,p_expected_revision:2,p_payload:payload}));assert.equal(meta.revision,3);
  assert.deepEqual(ok(await read(admin,3)).proposal,got.proposal);
  owner("update marketing_v2_private.surface_context_reviews set revision=2 where id="+q(staticId));
  await reject(save(admin,{p_expected_revision:3}),"40001");
  const stale=ok(await read(admin,3));assert.equal(stale.contextRevision,2);assert.equal(stale.proposal.contextRevision,1);
  assert.deepEqual(ok(await preview(3)),[{assignmentId:first.assignmentId,path,contextRevision:2,boundRevision:1,eligible:false}]);
  const revised=ok(await save(admin,{p_expected_revision:3,p_context_revision:2,p_desktop:null}));assert.equal(revised.assignmentId,first.assignmentId);assert.equal(revised.revision,4);
  assert.equal(ok(await read(admin,4)).proposal.desktop,null);assert.equal(ok(await read(admin,4)).proposal.mobile,mobile);
  owner("update marketing_v2_private.surface_context_reviews set enabled=false,revision=3 where id="+q(staticId));
  assert.equal(ok(await read(admin,4)).eligible,false);
  await reject(save(admin,{p_expected_revision:4,p_context_revision:3}),"22023");
  const removed=ok(await save(admin,{p_expected_revision:4,p_context_revision:3,p_remove:true,p_desktop:null,p_mobile:null}));assert.equal(removed.revision,5);assert.equal(removed.removed,true);
  assert.equal(ok(await read(admin,5)).proposal,null);
  assert.equal(owner("select count(*) from marketing_v2_private.surface_assignment_reviews where context_id="+q(staticId)),"0");
  assert.equal(stat(),before,"no publication, generic selection, market or event effects");
  assert.equal(owner("select count(*) from public.marketing_change_log where entity_id="+q(campaign)+" and action in ('draft_context_saved','draft_context_removed')"),"3");
  const blocked=spawnSync("psql",["-X","-v","ON_ERROR_STOP=1","-f","docs/marketing-v2-surface-proposals-rollback.NO-GO.sql"],{encoding:"utf8"});assert.notEqual(blocked.status,0);assert.match(blocked.stderr,/Context proposal history exists/);
  console.log("PASS: real private reviewed proposal, exact compact PC/mobile, role and OFF, CAS campaign/context, metadata preservation, revocation/removal, audit and rollback history guard");
  // The actual admin JWT claims correspond to a live disposable GoTrue session. Use
  // authenticated role for public RPCs inside one owner-controlled rollback transaction.
  const session=ok(await admin.auth.getSession()).session;assert.ok(session?.access_token);
  const claims=Buffer.from(session.access_token.split(".")[1],"base64url").toString("utf8");
  const args=[q(campaign),5,"'approve'","array['XY']","'https://source.example/approval'","array['affiliate.example']","'Synthetic disclosure'","'Synthetic reviewed authorization'","true"].join(",");
  const call="public.marketing_admin_publication("+args+")";
  const fail="DO $test$ BEGIN BEGIN PERFORM "+call+"; RAISE EXCEPTION 'Expected context denial'; EXCEPTION WHEN SQLSTATE '22023' THEN NULL; END; END $test$;";
  const asAdmin=s=>"SET LOCAL ROLE authenticated;"+s+"RESET ROLE;";
  const assertSql=(expr,msg)=>"DO $test$ BEGIN IF ("+expr+") IS NOT TRUE THEN RAISE EXCEPTION "+q(msg)+"; END IF; END $test$;";
  const aid=randomUUID();
  owner("BEGIN;select set_config('request.jwt.claims',"+q(claims)+",true);"+
   "update marketing_v2_private.surface_context_reviews set enabled=true,revision=4 where id="+q(staticId)+";"+
   "insert into public.marketing_assignments(id,campaign_id,placement_key,content_id,enabled,priority,explicit_device_selection,desktop_creative_id,mobile_creative_id) values("+[q(aid),q(campaign),"'education_end'","null","false",30,"true",q(desktop),q(mobile)].join(",")+");"+
   asAdmin(fail+assertSql("public.marketing_read_surface_publication_contexts("+q(campaign)+",5)->0->>'eligible'='false'","generic not eligible"))+
   "update public.marketing_assignments set content_id="+q(staticId)+" where id="+q(aid)+";"+asAdmin(fail)+
   "insert into marketing_v2_private.surface_assignment_reviews values("+q(aid)+","+q(staticId)+",3);"+asAdmin(fail)+
   "update marketing_v2_private.surface_assignment_reviews set context_revision=4 where assignment_id="+q(aid)+";"+
   asAdmin(assertSql("public.marketing_read_surface_publication_contexts("+q(campaign)+",5)->0->>'path'='/glosario' AND public.marketing_read_surface_publication_contexts("+q(campaign)+",5)->0->>'eligible'='true'","exact bound approval preview")+
   assertSql(call+"->>'status'='approved'","exact bound approval succeeds"))+
   assertSql("(select enabled from public.marketing_assignments where id="+q(aid)+")","exact assignment enabled")+
   assertSql("(select not enabled and emergency_off from marketing_v2_private.publication_control where singleton)","publication gate remains OFF")+
   asAdmin(assertSql("public.marketing_admin_publication("+args.replace(",5,'approve'",",6,'pause'")+")->>'status'='paused'","pause succeeds"))+
   "update marketing_v2_private.surface_context_reviews set revision=5 where id="+q(staticId)+";"+
   asAdmin(fail.replace(call,"public.marketing_admin_publication("+args.replace(",5,'approve'",",7,'approve'")+")"))+
   assertSql("(select status='paused' and revision=7 from public.marketing_campaigns where id="+q(campaign)+")","stale paused reapproval denied")+"ROLLBACK;");
  for(const c of [anon,svc,player])await reject(c.rpc("marketing_read_surface_publication_contexts",{p_campaign:campaign,p_expected_revision:5}));
  console.log("PASS: authenticated reviewed approval, generic/unbound/stale denial, exact binding, OFF preservation, pause and stale reapproval denial");

  // Real Chromium for the new admin workflow, using only this already synthetic
  // draft and its registered PNGs. Preserve the independent lifecycle below.
  const savedCampaign=JSON.parse(owner("select to_jsonb(c) from public.marketing_campaigns c where id="+q(campaign)));
  const savedPartner=JSON.parse(owner("select to_jsonb(p) from public.marketing_partners p where id="+q(partner)));
  const savedPieces=JSON.parse(owner("select jsonb_agg(to_jsonb(k) order by id) from public.marketing_creatives k where campaign_id="+q(campaign)));
  const savedAssignments=JSON.parse(owner("select jsonb_agg(to_jsonb(a) order by id) from public.marketing_assignments a where campaign_id="+q(campaign)));
  const savedPlacements=JSON.parse(owner("select jsonb_agg(to_jsonb(p) order by key) from public.marketing_placements p"));
  const savedEditor=owner("select enabled::text from marketing_v2_private.editor_control where singleton");
  const savedUpload=owner("select enabled::text from marketing_v2_private.upload_control where singleton");
  const uiPath="/sistema-elo";
  assert.equal(savedCampaign.status,"draft");
  assert.equal(owner("select count(*) from marketing_v2_private.surface_context_reviews where path="+q(uiPath)),"0");
  assert.equal(owner("select count(*) from public.marketing_market_permissions where campaign_id="+q(campaign)),"0");
  const textSql=x=>x===null?"null":q(x);
  try{
   const browser=spawnSync(process.execPath,["tests/marketing-v2-browser-local.qa.mjs"],{env:{...process.env,QA_MARKETING_FINAL_BROWSER:"true",QA_MARKETING_EDITORIAL_BROWSER:"true",QA_MARKETING_REVIEWED_BROWSER:JSON.stringify({campaign,desktop,mobile,path:uiPath})},encoding:"utf8",timeout:240000,maxBuffer:4*1024*1024});
   // Forward only this explicit non-sensitive success marker.
   const marker=browser.stdout?.split("\n").find(x=>x.startsWith("PASS: real Chromium reviewed admin"));
   if(browser.status!==0){const diagnostic=browser.stderr?.split("\n").find(x=>x.startsWith("Reviewed admin approval diagnostic"));if(diagnostic)console.error(diagnostic);}
   assert.equal(browser.status,0,(browser.stderr??"").slice(-1800)||browser.error?.message);
   assert.ok(marker);console.log(marker);
   assert.equal(owner("select status from public.marketing_campaigns where id="+q(campaign)),"paused");
   assert.equal(owner("select (not enabled and emergency_off)::text from marketing_v2_private.publication_control where singleton"),"true");
   assert.equal(owner("select count(*) from public.marketing_change_log where entity_id="+q(campaign)+" and action in ('publication_approved','publication_paused')"),"2");
  }finally{
   // Scope cleanup to this disposable synthetic campaign, its static review,
   // and the exact fields altered by the two real admin state transitions.
   owner("BEGIN; delete from public.marketing_assignments where campaign_id="+q(campaign)+" and content_id in (select id::text from marketing_v2_private.surface_context_reviews where path="+q(uiPath)+"); delete from public.marketing_change_log where entity='surface_context_review' and entity_id in (select id::text from marketing_v2_private.surface_context_reviews where path="+q(uiPath)+"); delete from marketing_v2_private.surface_context_reviews where path="+q(uiPath)+"; delete from public.marketing_market_permissions where campaign_id="+q(campaign)+"; delete from public.marketing_change_log where entity_id="+q(campaign)+" and action in ('publication_approved','publication_paused');"+
   savedAssignments.map(x=>"update public.marketing_assignments set enabled="+x.enabled+",revision="+x.revision+" where id="+q(x.id)+";").join("")+
   savedPieces.map(x=>"update public.marketing_creatives set approved="+x.approved+",revision="+x.revision+" where id="+q(x.id)+";").join("")+
   savedPlacements.map(x=>"update public.marketing_placements set enabled="+x.enabled+",revision="+x.revision+" where key="+q(x.key)+";").join("")+
   "update public.marketing_partners set active="+savedPartner.active+",revision="+savedPartner.revision+",updated_at="+q(savedPartner.updated_at)+",approved_destination_hosts=ARRAY["+savedPartner.approved_destination_hosts.map(q).join(",")+"]::text[] where id="+q(partner)+";"+
   "update public.marketing_campaigns set status="+q(savedCampaign.status)+",revision="+savedCampaign.revision+",verified_at="+textSql(savedCampaign.verified_at)+",disclosure="+textSql(savedCampaign.disclosure)+",updated_at="+q(savedCampaign.updated_at)+" where id="+q(campaign)+";"+
   "update marketing_v2_private.editor_control set enabled="+savedEditor+" where singleton;update marketing_v2_private.upload_control set enabled="+savedUpload+" where singleton;COMMIT;");
  }
  assert.equal(stat(),before,"reviewed UI cleanup preserves independent lifecycle");

 }finally{
  // Restore ONLY synthetic fixture rows before the independent original lifecycle test.
  if(made)owner("begin;delete from public.marketing_assignments where campaign_id="+q(campaign)+" and content_id="+q(staticId)+";delete from marketing_v2_private.surface_context_reviews where id in ("+[staticId,clubReview].map(q).join(",")+");delete from public.marketing_partners where id="+q(other)+";drop table public.academy_lessons,public.academy_modules,public.glossary_terms,public.tournaments,public.leagues,public.clubs;delete from public.marketing_change_log where entity_id="+q(campaign)+" and action in ('draft_context_saved','draft_context_removed','draft_updated');update public.marketing_campaigns set revision="+original.revision+",updated_at="+q(original.updated_at)+" where id="+q(campaign)+";commit");
  owner("update marketing_v2_private.upload_control set enabled="+gate+" where singleton;update public.marketing_partners set active="+priorActive+" where id="+q(partner));
 }
}
