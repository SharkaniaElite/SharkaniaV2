// UX06B delta: actual disposable Auth/PostgREST/SQL and private Storage.
import assert from "node:assert/strict";
import {randomUUID,createHash} from "node:crypto";
import {execFileSync} from "node:child_process";
import {readFileSync} from "node:fs";
import ts from "typescript";
const {editorialPreviewIntent,parseRedactedPieceEditorial}=await import("data:text/javascript;base64,"+Buffer.from(ts.transpileModule(readFileSync(new URL("../src/lib/marketing-v2/editorial-draft-contract.ts",import.meta.url),"utf8"),{compilerOptions:{target:ts.ScriptTarget.ES2023,module:ts.ModuleKind.ESNext}}).outputText).toString("base64"));
import {createClient} from "@supabase/supabase-js";
assert.equal(process.env.GITHUB_ACTIONS,"true");
assert.equal(process.env.QA_SUPABASE_URL,"http://127.0.0.1:54321");
assert.equal(process.env.PGHOST,"127.0.0.1");
assert.equal(process.env.PGPORT,"55432");
assert.equal(process.env.PGDATABASE,"postgres");
const url=process.env.QA_SUPABASE_URL,anonKey=process.env.QA_SUPABASE_ANON_KEY,serviceKey=process.env.QA_SUPABASE_SERVICE_ROLE_KEY;
assert.ok(anonKey&&serviceKey&&anonKey!==serviceKey);
const opts={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}};
const svc=createClient(url,serviceKey,opts),anon=createClient(url,anonKey,opts);
const ok=r=>{assert.ok(!r.error,r.error?.message);return r.data;};
const owner=sql=>execFileSync("psql",["-X","-qAt","-v","ON_ERROR_STOP=1","-c",sql],{encoding:"utf8"}).trim();
async function identity(role){
 const email=randomUUID()+"@example.test",password=randomUUID()+"Aa9!";
 const u=ok(await svc.auth.admin.createUser({email,password,email_confirm:true})).user;
 ok(await svc.from("profiles").insert({id:u.id,role}));
 const c=createClient(url,anonKey,opts),session=ok(await c.auth.signInWithPassword({email,password})).session;
 assert.ok(session?.access_token);return {c,id:u.id,token:session.access_token};
}
const admin=await identity("super_admin"),player=await identity("player");
const gates=(e,u)=>owner("update marketing_v2_private.editor_control set enabled="+e+" where singleton;update marketing_v2_private.upload_control set enabled="+u+" where singleton;");
const meta={title:"UX06B synthetic",partner:"wptglobal",summary:"",sourceUrl:"",destinationUrl:"",startsAt:"",endsAt:"",reviewDueAt:"",placements:["article_mid"]};
const payload={title:"PC title",description:"PC description",sourceUrl:"https://example.test/source",destinationUrl:"https://example.test/pc",verifiedOn:"2026-12-01",reviewBy:"2026-12-31",customText:"PC text",customCode:"PC-SYNTHETIC"};
const posts=ok(await admin.c.from("blog_posts").select("id,slug"));
const article=posts.find(p=>p.slug==="qa-promo").id,special=posts.find(p=>p.slug==="bases-oficiales-liga-sharkania-noviembre-2026").id;
let draft,desktop,mobile,revision;
const snap=()=>owner("select row_to_json(c)::text from public.marketing_campaigns c where id='"+draft.id+"'");
const pieceRows=async()=>ok(await admin.c.from("marketing_creatives").select("*").eq("campaign_id",draft.id).order("id"));
const assignments=async()=>ok(await admin.c.from("marketing_assignments").select("*").eq("campaign_id",draft.id).order("id"));
const changeCount=()=>owner("select count(*) from public.marketing_change_log where entity_id in ('"+draft.id+"','"+desktop+"','"+mobile+"')");
const save=(c,patch={})=>c.rpc("marketing_save_piece_editorial",{p_campaign:draft.id,p_expected_revision:revision,p_creative:desktop,p_payload:payload,...patch});
const scope=(c,patch={})=>c.rpc("marketing_save_article_proposal",{p_campaign:draft.id,p_expected_revision:revision,p_article:article,p_placement:"article_mid",p_priority:8,p_desktop:desktop,p_mobile:mobile,p_remove:false,...patch});
const advance=r=>{const x=ok(r);assert.equal(x.id,draft.id);assert.equal(x.revision,revision+1);revision=x.revision;return x;};
async function attachTo(c,expectedRevision,device){
 const id=randomUUID(),[width,height]=device==="desktop"?[970,250]:[640,200];
 const image=execFileSync(process.env.QA_MARKETING_PYTHON,["-c","from PIL import Image\nimport sys\nImage.new('RGB',("+width+","+height+"),(30,60,90)).save(sys.stdout.buffer,format='PNG')"],{maxBuffer:2097152});
 ok(await svc.storage.from("marketing-v2-drafts").upload(c.id+"/"+id+".png",image,{contentType:"image/png",upsert:false}));
 const r=ok(await svc.rpc("marketing_register_creative",{p_actor:admin.id,p_campaign:c.id,p_creative:id,p_expected_revision:expectedRevision,p_device:device,p_format:"billboard",p_width:width,p_height:height,p_alt:"Synthetic "+device,p_mime:"image/png",p_bytes:image.length,p_checksum:createHash("sha256").update(image).digest("hex")}));
 assert.equal(r.campaignRevision,expectedRevision+1);return id;
}
async function attach(device){const id=await attachTo(draft,revision,device);revision++;return id;}

try{
 gates(true,true);
 draft=ok(await admin.c.rpc("marketing_save_advanced_draft",{p_id:null,p_expected_revision:null,p_payload:meta}));revision=draft.revision;
 desktop=await attach("desktop");mobile=await attach("mobile");
 const initial=await pieceRows();const initCount=Number(changeCount());
 for(const c of [anon,svc,player.c]){assert.ok((await save(c)).error);assert.ok((await scope(c)).error);}
 assert.ok((await admin.c.from("marketing_creatives").update({editorial_custom_code:"DIRECT"}).eq("id",desktop)).error);
 assert.ok((await admin.c.from("marketing_assignments").update({enabled:true}).eq("campaign_id",draft.id)).error);
 gates(true,false);assert.ok((await save(admin.c)).error);assert.ok((await scope(admin.c)).error);
 gates(false,true);assert.ok((await save(admin.c)).error);assert.ok((await scope(admin.c)).error);
 gates(true,true);
 for(const p_payload of [{...payload,approved:true},{...payload,sourceUrl:"javascript:alert(1)"},{...payload,destinationUrl:"javascript:alert(1)"},{...payload,destinationUrl:"https://u:p@example.test/"},{...payload,sourceUrl:"https://u:p@example.test/"},{...payload,verifiedOn:"2026-02-30"},{...payload,reviewBy:"2026-11-30"},{...payload,customCode:"x".repeat(121)}])assert.ok((await save(admin.c,{p_payload})).error);
 assert.deepEqual(await pieceRows(),initial);assert.equal(Number(changeCount()),initCount);
 advance(await save(admin.c));advance(await save(admin.c,{p_creative:mobile,p_payload:{...payload,title:"Mobile title",destinationUrl:"https://example.test/mobile",customText:"Mobile text",customCode:""}}));
 const pieces=await pieceRows();
 assert.equal(pieces.find(x=>x.id===desktop).editorial_custom_code,"PC-SYNTHETIC");
 assert.equal(pieces.find(x=>x.id===mobile).editorial_custom_code,null);
 assert.equal(pieces.find(x=>x.id===desktop).editorial_destination_url,"https://example.test/pc");
 assert.equal(pieces.find(x=>x.id===mobile).editorial_destination_url,"https://example.test/mobile");
 for(const c of [anon,player.c]){const denied=await c.from("marketing_creatives").select("editorial_destination_url").eq("campaign_id",draft.id);assert.ok(denied.error||Array.isArray(denied.data)&&denied.data.length===0,"private destination read denial");}
 for(const p of pieces){const original=initial.find(x=>x.id===p.id);for(const key of ["alt","checksum","storage_path","verified_at","verified_mime","verified_bytes","approved","registration_expected_revision"])assert.equal(p[key],original[key]);}
 assert.equal((await save(admin.c,{p_expected_revision:revision-1})).error?.code,"40001");
 for(const patch of [{p_article:randomUUID()},{p_article:special},{p_placement:"home_featured"},{p_priority:101},{p_desktop:mobile},{p_mobile:desktop},{p_desktop:randomUUID()}])assert.ok((await scope(admin.c,patch)).error);
 const a=advance(await scope(admin.c));assert.equal(a.removed,false);
 let scoped=(await assignments()).find(x=>x.id===a.assignmentId);
 assert.equal(scoped.enabled,false);assert.equal(scoped.content_id,article);assert.equal(scoped.priority,8);
 assert.equal(scoped.desktop_creative_id,desktop);assert.equal(scoped.mobile_creative_id,mobile);
 assert.equal((await scope(admin.c,{p_expected_revision:revision-1})).error?.code,"40001");
 const generic=(await assignments()).find(x=>x.content_id===null);
 assert.ok(generic);
 // Removing a generic placement never removes its scoped override.
 advance(await admin.c.rpc("marketing_save_advanced_draft",{p_id:draft.id,p_expected_revision:revision,p_payload:{...meta,title:"Renamed",placements:[]}}));
 assert.deepEqual(await assignments(),[scoped]);
 assert.ok((await admin.c.rpc("marketing_save_advanced_draft",{p_id:draft.id,p_expected_revision:revision,p_payload:{...meta,partner:"ignition",placements:[]}})).error);
 const updated=advance(await scope(admin.c,{p_mobile:null,p_priority:3}));assert.equal(updated.assignmentId,a.assignmentId);
 scoped=(await assignments())[0];assert.equal(scoped.mobile_creative_id,null);assert.equal(scoped.desktop_creative_id,desktop);assert.equal(scoped.priority,3);
 // Separate synthetic article and second campaign; cross-campaign selection is real, not a fake ID.
 const ruleArticle=randomUUID();
 owner("insert into public.blog_posts(id,slug,title,category,published) values ('"+ruleArticle+"','qa-ux06b-rule-"+ruleArticle+"','Synthetic rule QA','Noticias',false)");
 const legacyBefore=owner("select row_to_json(p)::text from public.blog_posts p where id='"+ruleArticle+"'");
 const partnerRows=ok(await admin.c.from("marketing_partners").select("id,slug").in("slug",["wptglobal","ignition"]));
 const wpt=partnerRows.find(p=>p.slug==="wptglobal").id,ignition=partnerRows.find(p=>p.slug==="ignition").id;
 const rule=(c,expected,partner,id=ruleArticle)=>c.rpc("marketing_save_article_editorial_rule",{p_article:id,p_expected_revision:expected,p_partner:partner});
 const read=(c,id=ruleArticle)=>c.rpc("marketing_read_article_editorial_preview",{p_article:id,p_placement:"article_end"});
 const resolve=(r,device)=>editorialPreviewIntent({contentId:ruleArticle,placement:"article_end",device,exclusivePartnerId:r.rule.partnerId,proposals:r.proposals,pieces:r.pieces.map(p=>({...p,editorial:parseRedactedPieceEditorial(p.editorial)}))});
 const second=ok(await admin.c.rpc("marketing_save_advanced_draft",{p_id:null,p_expected_revision:null,p_payload:{...meta,title:"UX06B competing campaign",partner:"ignition",placements:[]}}));
 const secondPc=await attachTo(second,second.revision,"desktop");let secondRevision=second.revision+1;
 const secondScope=(priority)=>admin.c.rpc("marketing_save_article_proposal",{p_campaign:second.id,p_expected_revision:secondRevision,p_article:ruleArticle,p_placement:"article_end",p_priority:priority,p_desktop:secondPc,p_mobile:null,p_remove:false});
 assert.ok((await scope(admin.c,{p_article:ruleArticle,p_placement:"article_end",p_desktop:secondPc,p_mobile:null})).error,"cross-campaign creative");
 const first=advance(await scope(admin.c,{p_article:ruleArticle,p_placement:"article_end",p_priority:4}));
 const competitor=ok(await secondScope(9));secondRevision=competitor.revision;
 for(const c of [anon,svc,player.c]){assert.ok((await read(c)).error);assert.ok((await rule(c,0,wpt)).error);}
 assert.equal(owner("select has_table_privilege('authenticated','marketing_v2_private.article_editorial_rules','INSERT')::text"),"false");
 gates(true,false);assert.ok((await read(admin.c)).error);assert.ok((await rule(admin.c,0,wpt)).error);gates(true,true);
 let r=ok(await read(admin.c));assert.equal(r.rule.source,"none");assert.equal(resolve(r,"desktop").pieceId,secondPc);assert.equal(resolve(r,"mobile").kind,"empty");
 assert.equal(JSON.stringify(r).includes("storage_path"),false);assert.equal(JSON.stringify(r).includes("destinationUrl"),false);
 secondRevision=ok(await secondScope(4)).revision;r=ok(await read(admin.c));assert.equal(resolve(r,"desktop").kind,"blocked");
 assert.equal(ok(await rule(admin.c,0,wpt)).revision,1);
 assert.equal((await rule(admin.c,0,ignition)).error?.code,"40001");
 r=ok(await read(admin.c));assert.equal(r.rule.partnerId,wpt);assert.equal(resolve(r,"desktop").pieceId,desktop);assert.equal(resolve(r,"mobile").pieceId,mobile);
 assert.ok((await secondScope(5)).error,"exclusive mismatch on subsequent write");
 assert.equal(ok(await rule(admin.c,1,null)).revision,2);
 r=ok(await read(admin.c));assert.equal(r.rule.source,"configured");assert.equal(resolve(r,"desktop").kind,"blocked");
 const historic=ok(await read(admin.c,special));assert.equal(historic.rule.source,"legacy");assert.equal(historic.rule.partnerId,ignition);
 assert.ok((await rule(admin.c,0,wpt,special)).error);assert.ok((await rule(admin.c,0,null,special)).error);
 assert.equal(owner("select row_to_json(p)::text from public.blog_posts p where id='"+ruleArticle+"'"),legacyBefore);
 assert.equal(owner("select count(*) from public.marketing_change_log where entity='article_editorial_rule' and entity_id='"+ruleArticle+"'"),"2");
 const stoppedSecond=ok(await admin.c.rpc("marketing_stop_draft",{p_id:second.id,p_expected_revision:secondRevision,p_state:"archived",p_reason:"Synthetic exclusivity QA"}));
 assert.equal(stoppedSecond.status,"archived");r=ok(await read(admin.c));assert.equal(resolve(r,"desktop").pieceId,desktop);
 assert.equal(r.proposals.some(p=>p.campaignId===second.id),false);
 advance(await scope(admin.c,{p_article:ruleArticle,p_placement:"article_end",p_remove:true,p_desktop:null,p_mobile:null}));assert.equal(first.removed,false);
 console.log("PASS: UX06B live rule CAS/role/gates, exact scope priority, tie, exclusive partner, cross-campaign image denial, archived exclusion, no legacy mutation");
 const before=snap(),beforeRows=await assignments(),beforeLog=changeCount();
 owner("update public.profiles set role='player' where id='"+admin.id+"'");
 assert.ok((await save(admin.c)).error);assert.ok((await scope(admin.c)).error);
 owner("update public.profiles set role='super_admin' where id='"+admin.id+"'");
 assert.equal(snap(),before);assert.deepEqual(await assignments(),beforeRows);assert.equal(changeCount(),beforeLog);
 // Independent revoked admin session while the campaign is still editable.
 const other=await identity("super_admin"),revoked=createClient(url,anonKey,{...opts,global:{headers:{Authorization:"Bearer "+other.token}}});
 const live=await other.c.from("marketing_campaigns").select("id").eq("id",draft.id).single();
 assert.equal(ok(live).id,draft.id);
 const beforeRevoke=snap(),beforeRevokeRows=await assignments(),beforeRevokeLog=changeCount();
 ok(await other.c.auth.signOut());
 assert.ok((await save(revoked)).error,"revoked live draft metadata write");
 assert.ok((await scope(revoked)).error,"revoked live draft assignment write");
 assert.equal(snap(),beforeRevoke);assert.deepEqual(await assignments(),beforeRevokeRows);assert.equal(changeCount(),beforeRevokeLog);
 advance(await scope(admin.c,{p_remove:true,p_desktop:null,p_mobile:null}));assert.deepEqual(await assignments(),[]);
 advance(await scope(admin.c));
 const stopped=ok(await admin.c.rpc("marketing_stop_draft",{p_id:draft.id,p_expected_revision:revision,p_state:"archived",p_reason:"Synthetic UX06B"}));revision=stopped.revision;
 const hist=await assignments(),historyPieces=await pieceRows(),historyCount=changeCount();
 assert.ok((await save(admin.c)).error);assert.ok((await scope(admin.c)).error);
 assert.deepEqual(await assignments(),hist);assert.deepEqual(await pieceRows(),historyPieces);assert.equal(changeCount(),historyCount);
 assert.equal(owner("select (not enabled and emergency_off)::text from marketing_v2_private.publication_control where singleton"),"true");
 assert.equal(owner("select count(*) from public.marketing_market_permissions where campaign_id='"+draft.id+"'"),"0");
 assert.equal(owner("select count(*) from public.marketing_assignments where campaign_id='"+draft.id+"' and enabled"),"0");
 assert.equal(owner("select count(*) from marketing_v2_private.consent_policy where enabled"),"0");
 const stale=createClient(url,anonKey,{...opts,global:{headers:{Authorization:"Bearer "+admin.token}}});
 ok(await admin.c.auth.signOut());assert.ok((await save(stale)).error);assert.ok((await scope(stale)).error);
 console.log("PASS: UX06B editorial per-piece metadata, scoped assignment, generic preservation, CAS, role/gate, immutable history, publication OFF");
}finally{gates(false,false);}
