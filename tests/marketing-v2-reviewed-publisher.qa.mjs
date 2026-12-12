// Disposable real Postgres + private Storage metadata from already-approved lifecycle fixture.
import assert from "node:assert/strict";
import {randomUUID,createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import {spawn,spawnSync} from "node:child_process";
import {runListSurfacePublisherQA} from "./marketing-v2-list-surfaces.qa.mjs";
export async function runReviewedPublisherQA({owner,svc,anon,player,identity,anonKey,serviceKey,campaign,partner,desktop,mobile,wrongCreative}){
 assert.equal(process.env.GITHUB_ACTIONS,"true");assert.equal(process.env.QA_SUPABASE_URL,"http://127.0.0.1:54321");
 assert.equal(process.env.PGHOST,"127.0.0.1");assert.equal(process.env.PGPORT,"55432");
 const q=x=>"'"+String(x).replaceAll("'","''")+"'";
 const club=randomUUID(),league=randomUUID(),tour=randomUUID(),term=randomUUID(),promo=randomUUID(),staticId=randomUUID(),other=randomUUID();
 const slug="qa-reviewed-publisher-"+randomUUID(),otherSlug="qa-other-"+randomUUID();
 const ddl=readFileSync(new URL("./marketing-v2-reviewed-contexts-smoke.sql",import.meta.url),"utf8").split("DO $qa$")[0].replace("BEGIN;","");
 const cases=[["tournament","/tournament/"+slug,"tournament_info",tour,partner],
 ["club","/clubs/"+slug,"club_info",club,partner],["league","/leagues/"+slug,"league_info",league,partner],
 ["education","/glosario/"+slug,"education_end",term,null],["education","/glosario","education_end",staticId,null],
 ["promotion_detail","/promociones/"+slug,"promotion_detail",promo,partner]];
 const setup="BEGIN;"+ddl+
 "insert into public.clubs values("+[q(club),q(slug),"true"].join(",")+");"+
 "insert into public.leagues values("+[q(league),q(slug),"'active'"].join(",")+");"+
 "insert into public.tournaments(id,slug,club_id,league_id,status) values("+[q(tour),q(slug),q(club),q(league),"'scheduled'"].join(",")+");"+
 "insert into public.glossary_terms values("+[q(term),q(slug),"true"].join(",")+");"+
 "insert into public.marketing_partners(id,slug,name,active) values("+[q(other),q(otherSlug),"'Synthetic exclusive other'","true"].join(",")+");"+
 "insert into public.blog_posts(id,slug,title,category,published,published_at,tags,body) values("+[q(promo),q(slug),"'Synthetic promotion'","'Promociones'","true","now()-interval '1 hour'","array['partner:wptglobal','verified-on:'||((now() at time zone 'America/Santiago')::date-1)::text,'review-by:'||((now() at time zone 'America/Santiago')::date+1)::text]","'[]'"].join(",")+");"+
 "insert into marketing_v2_private.article_editorial_rules(article_id,partner_id,revision) values("+[q(promo),q(partner),1].join(",")+");"+
 cases.map(([f,p,slot,id,sponsor])=>"insert into marketing_v2_private.surface_context_reviews(id,path,family,entity_id,partner_id,editorial_relevant,enabled,evidence_url,reviewed_at,review_due_at) values("+
 [q(p==="/glosario"?id:randomUUID()),q(p),q(f),p==="/glosario"?"null":q(id),sponsor?q(sponsor):"null",f==="education","true","'https://source.example/review'","now()-interval '1 minute'","now()+interval '1 day'"].join(",")+");").join("")+
 "update public.marketing_placements set enabled=true where key in ('tournament_info','club_info','league_info','education_end','promotion_detail');";
 const insertAssignment=(slot,id,pc=desktop,phone=mobile)=>"insert into public.marketing_assignments(campaign_id,placement_key,content_id,enabled,priority,explicit_device_selection,desktop_creative_id,mobile_creative_id) values("+[q(campaign),q(slot),id?q(id):"null","true",100,"true",pc?q(pc):"null",phone?q(phone):"null"].join(",")+");";
 const snap=(p,slot,dev="desktop",revision=1,country="XY",age=18)=>"marketing_v2_private.read_reviewed_publisher_snapshot("+[q(country),age,q(dev),q(p),q(slot),revision].join(",")+")";
 const proof=(p,slot,dev,id,revision=1)=>"marketing_v2_private.read_reviewed_publisher_proof("+[q("XY"),18,q(dev),q(p),q(slot),revision,q(id)].join(",")+")";
 const content=p=>"marketing_v2_private.read_publisher_content("+q(p)+")";
 const checks=[];const check=(expr,msg)=>checks.push("IF ("+expr+") IS NOT TRUE THEN RAISE EXCEPTION "+q(msg)+"; END IF;");
 const statements=[];const flush=()=>{if(checks.length){statements.push("DO $test$ BEGIN "+checks.splice(0).join("\n")+" END $test$;");}};
 for(const [f,p,slot,id] of cases){
  check(content(p)+"->>'family'="+q(f)+" AND "+content(p)+"->>'contentId'="+q(id)+" AND "+content(p)+"->>'contextRevision'='1'","canonical reviewed content "+p);
  check(snap(p,slot)+" IS NULL","no assignment "+p);
 }
 flush();
 // Generic-only assignment must not be used even with a valid review and approved piece.
 statements.push(insertAssignment("education_end",null));
 check(snap("/glosario","education_end")+" IS NULL","generic-only forbidden");flush();
 for(const [,p,slot,id] of cases)statements.push(insertAssignment(slot,id));
 for(const [,p,slot,id] of cases)check(snap(p,slot)+" IS NULL AND "+proof(p,slot,"desktop",desktop)+" IS NULL","unbound exact intent denies");flush();
 for(const [,p,slot,id] of cases)statements.push("insert into marketing_v2_private.surface_assignment_reviews(assignment_id,context_id,context_revision) select a.id,r.id,r.revision from public.marketing_assignments a cross join marketing_v2_private.surface_context_reviews r where a.campaign_id="+q(campaign)+" and a.placement_key="+q(slot)+" and a.content_id="+q(id)+" and r.path="+q(p)+";");
 for(const [,p,slot,id] of cases)check("exists(select 1 from public.marketing_assignments a where a.campaign_id="+q(campaign)+" and a.placement_key="+q(slot)+" and a.content_id="+q(id)+" and marketing_v2_private.valid_surface_assignment_review(a,"+q(partner)+"))","approval context exact "+p);flush();
 for(const [,p,slot,id] of cases){
  for(const [dev,piece] of [["desktop",desktop],["mobile",mobile]]){
   const s=snap(p,slot,dev),pr=proof(p,slot,dev,piece);
   check("jsonb_array_length("+s+"->'assignments')=1 AND "+s+"->'assignments'->0->>'creativeId'="+q(piece)+" AND "+s+"->'assignments'->0->>'contentId'="+q(id),"exact reviewed selection "+p+" "+dev);
   check("jsonb_array_length("+s+"->'creatives')=1 AND "+s+"->'creatives'->0->'publisherEditorial'->>'title' IS NOT NULL","exact editorial "+p+" "+dev);
   check(pr+"->>'id'="+q(piece),"private proof "+p+" "+dev);
   check(proof(p,slot,dev,dev==="desktop"?mobile:desktop)+" IS NULL","wrong device proof "+p);
   check(proof(p,slot,dev,wrongCreative)+" IS NULL","unassigned creative proof "+p);
  }
  check(snap(p,slot,"desktop",2)+" IS NULL","stale revision");
  check(snap(p,slot,"desktop",1,"ZZ")+" IS NULL","country denied");
  check(snap(p,slot,"desktop",1,"XY",17)+" IS NULL","age denied");
  check(snap(p,"article_end")+" IS NULL","wrong placement");
 }
 check(content("/tournament/missing")+" IS NULL AND "+content("/promociones/freeroll-diario")+" IS NULL AND "+content("/ignition")+" IS NULL","unknown and reserved routes");
 flush();

 // Real Auth consent is granted through GoTrue/PostgREST before this disposable
 // transaction. Both measurement RPC paths run with exact SQL selections.
 const actor=await identity();
 const previous=JSON.parse(owner("select jsonb_agg(to_jsonb(p) order by purpose) from marketing_v2_private.consent_policy p"));
 const sqlText=v=>v===null?"null":q(v),gens={};
 const higher=randomUUID(),higherPiece=randomUUID(),higherKey=higher+"/"+higherPiece+".png";
 let higherUploaded=false;
 try{
  for(const purpose of ["commercial_display","commercial_measurement"]){
   owner("update marketing_v2_private.consent_policy set enabled=true,version='reviewed-qa-v1',notice_sha256='"+ "b".repeat(64)+"' where purpose="+q(purpose));
   const prepared=await actor.client.rpc("marketing_prepare_consent",{p_purpose:purpose});
   assert.ok(!prepared.error,prepared.error?.message);assert.ok(prepared.data?.prepareNonce);
   const granted=await actor.client.rpc("marketing_grant_consent",{p_purpose:purpose,p_version:prepared.data.version,p_notice_sha256:prepared.data.noticeSha256,p_expected:prepared.data.prepareNonce});
   assert.ok(!granted.error,granted.error?.message);assert.match(granted.data,/^[a-f0-9-]{36}$/);gens[purpose]=granted.data;
  }
 const authArgs=[actor.userId,actor.sessionId,gens.commercial_display,gens.commercial_measurement].map(q).join(",");
 statements.push("update marketing_v2_private.measurement_storage_control set enabled=true,retain_seconds=600;update marketing_v2_private.guest_measurement_policy set enabled=true;create temporary table qa_reviewed_measure_meta(path text,slot text,device text,meta jsonb,guest_cap uuid,auth_cap uuid,primary key(path,device));");
 for(const [family,p,slot] of cases)for(const dev of ["desktop","mobile"]){
  statements.push("insert into qa_reviewed_measure_meta(path,slot,device,meta) select "+[q(p),q(slot),q(dev)].join(",")+",jsonb_build_object('campaignId',c->>'id','creativeId',k->>'id','campaignRevision',c->'revision','creativeRevision',k->'revision','partner',p->>'slug','placement',"+q(slot)+",'family',"+q(family)+",'device',"+q(dev)+",'contextRevision',1,'destinationUrl',k->'publisherEditorial'->>'destinationUrl','sourceUrl',k->'publisherEditorial'->>'sourceUrl','affiliateHost','affiliate.example','termsHost','source.example') from (select "+snap(p,slot,dev)+" as x) s cross join lateral jsonb_array_elements(s.x->'campaigns') c cross join lateral jsonb_array_elements(s.x->'creatives') k cross join lateral jsonb_array_elements(s.x->'partners') p;");
 }
 statements.push(`DO $measure$
 DECLARE r record; gp record; g jsonb; a jsonb; new_meta jsonb;
 BEGIN
 SELECT * INTO gp FROM marketing_v2_private.guest_measurement_policy WHERE singleton;
 IF (SELECT count(*) FROM qa_reviewed_measure_meta)<>12 THEN RAISE EXCEPTION 'Missing contextual measurement fixtures'; END IF;
 FOR r IN SELECT * FROM qa_reviewed_measure_meta LOOP
  IF marketing_v2_private.guest_measurement_context('XY',r.path,r.meta) IS NULL OR marketing_v2_private.publisher_measurement_context(${authArgs},'XY',r.path,r.meta) IS NULL THEN RAISE EXCEPTION 'Reviewed context denied: % %',r.path,r.device; END IF;
  IF marketing_v2_private.guest_measurement_context('XY',r.path,r.meta-'contextRevision') IS NOT NULL OR marketing_v2_private.guest_measurement_context('XY',r.path,r.meta||jsonb_build_object('contextRevision',2)) IS NOT NULL OR marketing_v2_private.guest_measurement_context('ZZ',r.path,r.meta) IS NOT NULL OR marketing_v2_private.guest_measurement_context('XY','/admin',r.meta) IS NOT NULL THEN RAISE EXCEPTION 'Invalid reviewed measurement admitted'; END IF;
  g:=public.marketing_issue_guest_measurement('XY',r.path,r.meta,gen_random_uuid(),gp.version,gp.notice_sha256);
  a:=public.marketing_issue_publisher_measurement(${authArgs},'XY',r.path,r.meta,gen_random_uuid(),clock_timestamp()+interval '5 minutes');
  IF g IS NULL OR a IS NULL THEN RAISE EXCEPTION 'Reviewed capability denied: % %',r.path,r.device; END IF;
  UPDATE qa_reviewed_measure_meta SET guest_cap=(g->>'capability')::uuid,auth_cap=(a->>'capability')::uuid WHERE path=r.path AND device=r.device;
 END LOOP;
 PERFORM pg_sleep(1.05);
 FOR r IN SELECT * FROM qa_reviewed_measure_meta LOOP
  IF public.marketing_record_guest_measurement('XY',r.path,r.meta,r.guest_cap,'partner_promotion_impression') IS DISTINCT FROM true OR public.marketing_record_publisher_measurement(${authArgs},'XY',r.path,r.meta,r.auth_cap,'partner_promotion_impression') IS DISTINCT FROM true THEN RAISE EXCEPTION 'Reviewed impression denied: % %',r.path,r.device; END IF;
  IF public.marketing_record_guest_measurement('XY',r.path,r.meta,r.guest_cap,'partner_promotion_click') IS DISTINCT FROM true OR public.marketing_record_publisher_measurement(${authArgs},'XY',r.path,r.meta,r.auth_cap,'partner_promotion_click') IS DISTINCT FROM true THEN RAISE EXCEPTION 'Reviewed click denied'; END IF;
  IF public.marketing_record_guest_measurement('XY',r.path,r.meta,r.guest_cap,'partner_promotion_click') IS DISTINCT FROM false OR public.marketing_record_publisher_measurement(${authArgs},'XY',r.path,r.meta,r.auth_cap,'partner_promotion_click') IS DISTINCT FROM false THEN RAISE EXCEPTION 'Reviewed duplicate admitted'; END IF;
 END LOOP;
 -- Same path, same piece, new explicit registry revision + rebind: the old
 -- capability must still fail, even though the current selection is eligible.
 UPDATE marketing_v2_private.surface_context_reviews SET revision=2 WHERE path IN (SELECT path FROM qa_reviewed_measure_meta);
 UPDATE marketing_v2_private.surface_assignment_reviews b SET context_revision=2 FROM marketing_v2_private.surface_context_reviews x WHERE x.id=b.context_id AND x.path IN (SELECT path FROM qa_reviewed_measure_meta);
 FOR r IN SELECT * FROM qa_reviewed_measure_meta LOOP
  new_meta:=r.meta||jsonb_build_object('contextRevision',2);
  IF marketing_v2_private.guest_measurement_context('XY',r.path,new_meta) IS NULL OR marketing_v2_private.publisher_measurement_context(${authArgs},'XY',r.path,new_meta) IS NULL THEN RAISE EXCEPTION 'Explicit new revision not eligible'; END IF;
  IF public.marketing_record_guest_measurement('XY',r.path,new_meta,r.guest_cap,'partner_promotion_terms_click') IS DISTINCT FROM false OR public.marketing_record_publisher_measurement(${authArgs},'XY',r.path,new_meta,r.auth_cap,'partner_promotion_terms_click') IS DISTINCT FROM false OR public.marketing_record_guest_measurement('XY',r.path,r.meta,r.guest_cap,'partner_promotion_terms_click') IS DISTINCT FROM false OR public.marketing_record_publisher_measurement(${authArgs},'XY',r.path,r.meta,r.auth_cap,'partner_promotion_terms_click') IS DISTINCT FROM false THEN RAISE EXCEPTION 'Stale reviewed capability admitted'; END IF;
 END LOOP;
 UPDATE marketing_v2_private.surface_context_reviews SET revision=1 WHERE path IN (SELECT path FROM qa_reviewed_measure_meta);
 UPDATE marketing_v2_private.surface_assignment_reviews b SET context_revision=1 FROM marketing_v2_private.surface_context_reviews x WHERE x.id=b.context_id AND x.path IN (SELECT path FROM qa_reviewed_measure_meta);
 END $measure$;`);
 check("(select count(*) from marketing_v2_private.measurement_events where campaign_id="+q(campaign)+" and placement in ('tournament_info','club_info','league_info','education_end','promotion_detail'))=48","reviewed event exact count");
 check("(select coalesce(sum(impressions),0)=24 and coalesce(sum(qualified_clicks),0)=24 from marketing_v2_private.report_measurement(statement_timestamp()-interval '1 hour',statement_timestamp()) where campaign_id="+q(campaign)+")","reviewed aggregate report");
 check("NOT has_function_privilege('service_role','marketing_v2_private.lock_reviewed_measurement_context(text,text,integer)','EXECUTE') AND NOT has_function_privilege('authenticated','marketing_v2_private.lock_reviewed_measurement_context(text,text,integer)','EXECUTE')","private lock helper not API");flush();

 // Same entity UUID in a different educational table must not reuse an assignment.
 const aliasId=randomUUID();
 statements.push("insert into public.academy_modules values("+q(term)+",'fundamentos',0,true);insert into marketing_v2_private.surface_context_reviews(id,path,family,entity_id,editorial_relevant,enabled,evidence_url,reviewed_at,review_due_at) values("+q(aliasId)+",'/academia/fundamentos','education',"+q(term)+",true,true,'https://source.example/review',now()-interval '1 minute',now()+interval '1 day');");
 check(content("/academia/fundamentos")+"->>'contentId'="+q(term),"same UUID on other canonical path");
 check(snap("/academia/fundamentos","education_end")+" IS NULL","binding cannot cross educational route");flush();
 statements.push("update marketing_v2_private.surface_context_reviews set revision=2 where path='/glosario';");
 check(snap("/glosario","education_end","desktop",1)+" IS NULL AND "+snap("/glosario","education_end","desktop",2)+" IS NULL AND "+proof("/glosario","education_end","desktop",desktop,2)+" IS NULL","new review does not silently renew assignment");flush();
 statements.push("update marketing_v2_private.surface_context_reviews set revision=1 where path='/glosario';");
 // Copy actual private fixture bytes and their verified registration metadata.
 // Never invent verification fields or a storage object for the higher intent.
 const original=JSON.parse(owner("select jsonb_build_object('path',storage_path,'checksum',checksum,'bytes',verified_bytes,'mime',verified_mime) from public.marketing_creatives where id="+q(desktop)));
 const downloaded=await svc.storage.from("marketing-v2-drafts").download(original.path);
 assert.ok(!downloaded.error,downloaded.error?.message);
 const bytes=Buffer.from(await downloaded.data.arrayBuffer());
 assert.equal(original.mime,"image/png");assert.equal(bytes.length,original.bytes);assert.equal(createHash("sha256").update(bytes).digest("hex"),original.checksum);
 const copied=await svc.storage.from("marketing-v2-drafts").upload(higherKey,bytes,{contentType:"image/png",upsert:false});
 assert.ok(!copied.error,copied.error?.message);higherUploaded=true;
 statements.push("update public.marketing_assignments set priority=50 where campaign_id="+q(campaign)+" and placement_key='education_end' and content_id="+q(staticId)+";insert into public.marketing_campaigns(id,partner_id,slug,title) values("+[q(higher),q(partner),q("qa-"+higher),"'Synthetic higher intent'"].join(",")+");insert into public.marketing_creatives(id,campaign_id,device,format,storage_path,width,height,alt,checksum,verified_mime,verified_bytes,verified_at,verified_by,registration_expected_revision,editorial_title,editorial_source_url,editorial_destination_url,editorial_verified_on,editorial_review_by) select "+q(higherPiece)+","+q(higher)+",device,format,"+q(higherKey)+",width,height,alt,checksum,verified_mime,verified_bytes,verified_at,verified_by,1,editorial_title,editorial_source_url,editorial_destination_url,editorial_verified_on,editorial_review_by from public.marketing_creatives where id="+q(desktop)+";insert into public.marketing_assignments(campaign_id,placement_key,content_id,enabled,priority,explicit_device_selection,desktop_creative_id) values("+q(higher)+",'education_end',"+q(staticId)+",true,100,true,"+q(higherPiece)+");");
 check(snap("/glosario","education_end")+" IS NULL","unbound highest intent blocks eligible lower");flush();
 statements.push("delete from public.marketing_assignments where campaign_id="+q(higher)+";delete from public.marketing_creatives where id="+q(higherPiece)+";delete from public.marketing_campaigns where id="+q(higher)+";");
 check(snap("/glosario","education_end")+" IS NOT NULL","lower restored after higher intent removal");flush();
 statements.push("update public.marketing_assignments set desktop_creative_id=null where campaign_id="+q(campaign)+" and placement_key='education_end' and content_id="+q(staticId)+";");
 check(snap("/glosario","education_end")+" IS NULL","explicit empty denies generic fallback");
 check(snap("/glosario","education_end","mobile")+" IS NOT NULL","mobile independent of empty desktop");
 flush();
 statements.push("update marketing_v2_private.surface_context_reviews set partner_id="+q(other)+",revision=revision+1 where path="+q("/clubs/"+slug)+";");
 check(content("/clubs/"+slug)+"->'sponsorship'->>'partnerId'="+q(other),"other exclusive partner preserved");
 check(snap("/clubs/"+slug,"club_info","desktop",2)+" IS NULL","other sponsor cannot serve WPT");
 check(content("/tournament/"+slug)+" IS NULL","contradictory parent review denies tournament");
 flush();
 statements.push("update marketing_v2_private.surface_context_reviews set enabled=false,revision=revision+1 where path="+q("/leagues/"+slug)+";");
 check(content("/leagues/"+slug)+" IS NULL AND "+proof("/leagues/"+slug,"league_info","desktop",desktop)+" IS NULL","revoked context denies old proof");
 flush();
 statements.push("update marketing_v2_private.publication_control set emergency_off=true;");
 check(content("/glosario")+" IS NULL AND "+snap("/glosario/"+slug,"education_end")+" IS NULL","emergency OFF");
 flush();
 for(const signature of ["public.marketing_read_reviewed_publisher_snapshot(text,integer,text,text,text,integer)","public.marketing_read_reviewed_publisher_proof(text,integer,text,text,text,integer,uuid)"]){
  for(const role of ["anon","authenticated"])check("NOT has_function_privilege("+q(role)+","+q(signature)+",'EXECUTE')","API role denied "+role);
  check("has_function_privilege('service_role',"+q(signature)+",'EXECUTE')","service allowed");
 }
 flush();
 // psql -c sends a multi-statement string as one query message, keeping
 // statement_timestamp() fixed before the events are written by clock_timestamp().
 // stdin executes each top-level statement separately on the SAME connection;
 // BEGIN/ROLLBACK, ON_ERROR_STOP and every assertion remain intact.
 const transaction=spawnSync("psql",["-X","-qAt","-v","ON_ERROR_STOP=1","-f","-"],{
  input:setup+"\n"+statements.join("\n")+"\nROLLBACK;\n",encoding:"utf8"
 });
 assert.equal(transaction.status,0,transaction.stderr?.slice(0,1800)||transaction.error?.message);
 }finally{
  if(higherUploaded){const removed=await svc.storage.from("marketing-v2-drafts").remove([higherKey]);assert.ok(!removed.error,removed.error?.message);}
  for(const p of previous)owner("update marketing_v2_private.consent_policy set enabled="+p.enabled+",version="+sqlText(p.version)+",notice_sha256="+sqlText(p.notice_sha256)+" where purpose="+q(p.purpose));
  await actor.client.auth.signOut();
  await svc.auth.admin.deleteUser(actor.userId);
 }
 console.log("PASS: reviewed five families Auth/guest measurement exact revision, two devices, persistent impressions/clicks, dedup, stale capability after rebind and aggregate report");
 const args={p_country:"XY",p_declared_age:18,p_device:"desktop",p_path:"/glosario",p_placement:"education_end",p_context_revision:1};
 for(const [name,body] of [["marketing_read_reviewed_publisher_snapshot",args],["marketing_read_reviewed_publisher_proof",{...args,p_creative:desktop}]]){
  const denied=await svc.rpc(name,body);assert.ok(!denied.error,denied.error?.message);assert.equal(denied.data,null);
  for(const c of [anon,player])assert.ok((await c.rpc(name,body)).error);
 }
 console.log("PASS: five reviewed families and static education, exact PC/mobile assignment and private proof, no generic fallback, context revision, exclusive parent, OFF and service-only REST");
 console.log("PASS: persistent exact reviewed assignment binding, unbound/stale highest intent denied, education UUID alias denied");
 // Commit ONLY disposable fixture rows so separate real REST/Storage connections
 // can see the contexts. The earlier transaction remains unchanged and rolled back.
 const slotKeys="('tournament_info','club_info','league_info','education_end','promotion_detail')";
 const savedSlots=JSON.parse(owner("select jsonb_agg(to_jsonb(p) order by key) from public.marketing_placements p where key in "+slotKeys));
 assert.equal(savedSlots.length,5);
 const fixtureCases=cases.filter(([,path])=>path!=="/glosario");
 const bindings=cases.map(([,p,slot,id])=>"insert into marketing_v2_private.surface_assignment_reviews(assignment_id,context_id,context_revision) select a.id,r.id,r.revision from public.marketing_assignments a cross join marketing_v2_private.surface_context_reviews r where a.campaign_id="+q(campaign)+" and a.placement_key="+q(slot)+" and a.content_id="+q(id)+" and r.path="+q(p)+";").join("");
 const httpCases=fixtureCases.flatMap(([family,path,placement])=>["desktop","mobile"].map(device=>({family,path,placement,device,id:device==="desktop"?desktop:mobile,width:device==="desktop"?728:320,height:device==="desktop"?90:100,destination:"https://affiliate.example/piece"+(device==="mobile"?"-mobile":"")})));
 const paths=cases.map(([,p])=>q(p)).join(",");
 let committed=false;
 try{
  owner(setup+cases.map(([,p,slot,id])=>insertAssignment(slot,id)).join("")+bindings+"COMMIT;");committed=true;
  // Positive baseline, then independent connection holds a conflicting table
  // lock without any data change. NOWAIT helper must fail closed and recover.
  const target=httpCases[0],lockCall="marketing_v2_private.lock_reviewed_measurement_context("+[q(target.path),q(target.placement),1].join(",")+")";
  assert.equal(owner("select ("+lockCall+" is not null)::text"),"true");
  for(const table of ["marketing_v2_private.surface_context_reviews","public.tournaments","public.marketing_assignments","marketing_v2_private.surface_assignment_reviews"]){
   const child=spawn("psql",["-X","-qAt","-v","ON_ERROR_STOP=1","-f","-"],{stdio:["pipe","pipe","pipe"]});
   let timer;
   const closed=new Promise(resolve=>child.once("close",resolve));
   try{
    await new Promise((resolve,reject)=>{
     let buffer="";
     timer=setTimeout(()=>reject(Error("lock fixture readiness timeout "+table)),10000);
     child.once("error",reject);child.once("exit",code=>reject(Error("lock fixture exited "+code)));
     child.stdout.on("data",data=>{buffer+=data.toString();if(buffer.includes("qa-lock-held"))resolve();});
     child.stdin.write("BEGIN; LOCK TABLE "+table+" IN ROW EXCLUSIVE MODE; SELECT 'qa-lock-held';\n");
    });
    assert.equal(owner("select ("+lockCall+" is null)::text"),"true",table+" NOWAIT");
   }finally{
    clearTimeout(timer);child.stdin.end("ROLLBACK;\n");
    const killer=setTimeout(()=>child.kill("SIGKILL"),5000);
    try{assert.equal(await closed,0,"lock fixture cleanup");}finally{clearTimeout(killer);}
   }
   assert.equal(owner("select ("+lockCall+" is not null)::text"),"true",table+" restored");
  }
  console.log("PASS: reviewed registry, entity, assignment and binding lock contention denies without waiting; baseline restored");
  await runListSurfacePublisherQA({owner,svc,identity,anonKey,serviceKey,campaignId:campaign,cases:httpCases,reviewed:true,deniedPaths:["/tournament/missing","/clubs/missing","/leagues/missing","/glosario/missing","/promociones/missing","/promociones/freeroll-diario","/promociones/coinpoker","/ignition"],verifyContext:async request=>{
   for(const c of httpCases.filter(c=>c.device==="desktop")){
    const where=" where path="+q(c.path);
    const saved=JSON.parse(owner("select to_jsonb(r) from marketing_v2_private.surface_context_reviews r"+where));
    try{
     for(const patch of ["enabled=false","review_due_at=reviewed_at+interval '1 second'","revision=revision+1"]){
      owner("update marketing_v2_private.surface_context_reviews set "+patch+where);
      for(const guest of [false,true]){
       assert.equal((await request({...c,guest})).status,404,c.path+" "+patch);
       assert.equal((await request({...c,guest,route:"asset/"+c.id})).status,404,c.path+" "+patch+" asset");
      }
      owner("update marketing_v2_private.surface_context_reviews set enabled="+saved.enabled+",review_due_at="+q(saved.review_due_at)+",revision="+saved.revision+where);
     }
     for(const guest of [false,true]){
      const response=await request({...c,guest,headers:{"x-sharkania-renewal":"1"}});assert.equal(response.status,200,c.path+" restored");
      assert.equal((await response.json()).pieces[0]?.creativeId,c.id);
     }
    }finally{owner("update marketing_v2_private.surface_context_reviews set enabled="+saved.enabled+",review_due_at="+q(saved.review_due_at)+",revision="+saved.revision+where);}
   }
   console.log("PASS: real signed reviewed page and private asset deny revoked, expired and stale bindings for all five families, then restore");
  }});
 }finally{
  if(committed)owner("BEGIN; delete from public.marketing_assignments where campaign_id="+q(campaign)+" and placement_key in "+slotKeys+" and content_id in ("+cases.map(([,p,slot,id])=>q(id)).join(",")+"); delete from marketing_v2_private.surface_context_reviews where path in ("+paths+"); delete from marketing_v2_private.article_editorial_rules where article_id="+q(promo)+"; delete from public.blog_posts where id="+q(promo)+"; delete from public.marketing_partners where id="+q(other)+"; drop table public.academy_lessons,public.academy_modules,public.glossary_terms,public.tournaments,public.leagues,public.clubs; "+savedSlots.map(p=>"update public.marketing_placements set enabled="+p.enabled+",revision="+p.revision+" where key="+q(p.key)+";").join("")+" COMMIT;");
 }
}
