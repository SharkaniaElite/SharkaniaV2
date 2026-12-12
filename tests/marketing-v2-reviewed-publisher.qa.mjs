// Disposable real Postgres + private Storage metadata from already-approved lifecycle fixture.
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {readFileSync} from "node:fs";
export async function runReviewedPublisherQA({owner,svc,anon,player,campaign,partner,desktop,mobile,wrongCreative}){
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
 "insert into public.tournaments values("+[q(tour),q(slug),q(club),q(league),"'scheduled'"].join(",")+");"+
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
 // Same entity UUID in a different educational table must not reuse an assignment.
 const aliasId=randomUUID();
 statements.push("insert into public.academy_modules values("+q(term)+",'fundamentos',0,true);insert into marketing_v2_private.surface_context_reviews(id,path,family,entity_id,editorial_relevant,enabled,evidence_url,reviewed_at,review_due_at) values("+q(aliasId)+",'/academia/fundamentos','education',"+q(term)+",true,true,'https://source.example/review',now()-interval '1 minute',now()+interval '1 day');");
 check(content("/academia/fundamentos")+"->>'contentId'="+q(term),"same UUID on other canonical path");
 check(snap("/academia/fundamentos","education_end")+" IS NULL","binding cannot cross educational route");flush();
 statements.push("update marketing_v2_private.surface_context_reviews set revision=2 where path='/glosario';");
 check(snap("/glosario","education_end","desktop",1)+" IS NULL AND "+snap("/glosario","education_end","desktop",2)+" IS NULL AND "+proof("/glosario","education_end","desktop",desktop,2)+" IS NULL","new review does not silently renew assignment");flush();
 statements.push("update marketing_v2_private.surface_context_reviews set revision=1 where path='/glosario';");
 const higher=randomUUID();
 statements.push("update public.marketing_assignments set priority=50 where campaign_id="+q(campaign)+" and placement_key='education_end' and content_id="+q(staticId)+";insert into public.marketing_campaigns(id,partner_id,slug,title) values("+[q(higher),q(partner),q("qa-"+higher),"'Synthetic higher intent'"].join(",")+");insert into public.marketing_assignments(campaign_id,placement_key,content_id,enabled,priority,explicit_device_selection) values("+q(higher)+",'education_end',"+q(staticId)+",true,100,true);");
 check(snap("/glosario","education_end")+" IS NULL","unbound highest intent blocks eligible lower");flush();
 statements.push("delete from public.marketing_assignments where campaign_id="+q(higher)+";delete from public.marketing_campaigns where id="+q(higher)+";");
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
 owner(setup+statements.join("\n")+"ROLLBACK;");
 const args={p_country:"XY",p_declared_age:18,p_device:"desktop",p_path:"/glosario",p_placement:"education_end",p_context_revision:1};
 for(const [name,body] of [["marketing_read_reviewed_publisher_snapshot",args],["marketing_read_reviewed_publisher_proof",{...args,p_creative:desktop}]]){
  const denied=await svc.rpc(name,body);assert.ok(!denied.error,denied.error?.message);assert.equal(denied.data,null);
  for(const c of [anon,player])assert.ok((await c.rpc(name,body)).error);
 }
 console.log("PASS: five reviewed families and static education, exact PC/mobile assignment and private proof, no generic fallback, context revision, exclusive parent, OFF and service-only REST");
 console.log("PASS: persistent exact reviewed assignment binding, unbound/stale highest intent denied, education UUID alias denied");
}
