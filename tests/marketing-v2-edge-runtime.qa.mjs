// Actual local Edge Runtime over HTTP, no remote endpoint or project link.
import assert from "node:assert/strict";
import {randomUUID,createHash} from "node:crypto";
import {execFileSync} from "node:child_process";
import {createClient} from "@supabase/supabase-js";
assert.equal(process.env.GITHUB_ACTIONS,"true");
const url=process.env.QA_SUPABASE_URL,anonKey=process.env.QA_SUPABASE_ANON_KEY,serviceKey=process.env.QA_SUPABASE_SERVICE_ROLE_KEY;
assert.equal(url,"http://127.0.0.1:54321");assert.ok(anonKey&&serviceKey&&anonKey!==serviceKey);
const base=url+"/functions/v1/marketing-v2-creative",origin="https://sharkania.com";
const opts={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}};
const svc=createClient(url,serviceKey,opts);
const ok=r=>{assert.ok(!r.error,r.error?.message);return r.data;};
const sql=s=>execFileSync("psql",["-X","-qAt","-h","127.0.0.1","-p","55432","-U","postgres","-d","postgres","-v","ON_ERROR_STOP=1","-c",s],{encoding:"utf8",env:{...process.env,PGPASSWORD:"postgres"}}).trim();
const gates=(editor,upload)=>sql("update marketing_v2_private.editor_control set enabled="+editor+" where singleton; update marketing_v2_private.upload_control set enabled="+upload+" where singleton;");
async function identity(role){
 const email=randomUUID()+"@example.test",password=randomUUID()+"Aa9!";
 const u=ok(await svc.auth.admin.createUser({email,password,email_confirm:true})).user;
 ok(await svc.from("profiles").insert({id:u.id,role}));
 const c=createClient(url,anonKey,opts);
 return {c,id:u.id,token:ok(await c.auth.signInWithPassword({email,password})).session.access_token};
}
const admin=await identity("super_admin"),player=await identity("player");
const direct=process.env.QA_EDGE_DIRECT_URL;
assert.match(direct??"",/^http:\/\/(?:10\.\d+\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+|192\.168\.\d+\.\d+):8081\/marketing-v2-creative$/);
const call=(method,path,who,body,extra={},target=base)=>fetch(target+path,{method,headers:{Origin:origin,apikey:anonKey,...(who?{Authorization:"Bearer "+who.token}:{}),...(body?{"Content-Type":"application/json"}:{}),...extra},body:body?JSON.stringify(body):undefined,redirect:"error",signal:AbortSignal.timeout(25000)});
const preflightHeaders={"Access-Control-Request-Method":"POST","Access-Control-Request-Headers":"authorization,apikey,content-type"};
let ready=false,last=0,lastTransport="none";
for(let i=0;i<30;i++){
 let r;
 try{r=await call("OPTIONS","/creatives",null,null,preflightHeaders,direct);}catch(e){lastTransport=String(e?.cause?.code??e?.name??"unknown").replace(/[^A-Za-z0-9_-]/g,"").slice(0,80); }
 if(r){last=r.status;if(r.status===204){
  assert.equal(r.headers.get("access-control-allow-origin"),origin);
  assert.equal(r.headers.get("access-control-allow-methods"),"POST");
  assert.equal(r.headers.get("access-control-allow-headers"),"authorization, apikey, content-type");
  assert.equal(r.headers.get("access-control-allow-credentials"),null);
  ready=true;break;
 }}
 await new Promise(r=>setTimeout(r,2000));
}
assert.ok(ready,"Direct Edge Runtime preflight did not become ready; status "+last+"; transport "+lastTransport);
const deniedOrigin=await call("OPTIONS","/creatives",null,null,{...preflightHeaders,Origin:"https://example.test"},direct);
assert.equal(deniedOrigin.status,403);
assert.equal(deniedOrigin.headers.get("access-control-allow-origin"),null);
assert.equal((await call("OPTIONS","/creatives",null,null,{...preflightHeaders,"Access-Control-Request-Headers":"authorization,x-untrusted"},direct)).status,403);
const kongPreflight=await call("OPTIONS","/creatives",null,null,preflightHeaders);
assert.ok([200,204].includes(kongPreflight.status),"Local gateway preflight HTTP "+kongPreflight.status);
console.log("PASS: exact CORS on actual Edge Runtime, foreign origin and header denied; local Kong preflight HTTP "+kongPreflight.status);

const image=(w,h,format)=>execFileSync(process.env.QA_MARKETING_PYTHON,["-c","from PIL import Image\nimport sys\nImage.new('RGB',(int(sys.argv[1]),int(sys.argv[2])),(40,150,110)).save(sys.stdout.buffer,format=sys.argv[3])",String(w),String(h),format],{maxBuffer:2097152});
const slug="qa-edge-"+randomUUID();
try{
 gates(true,false);
 const partner=ok(await admin.c.rpc("marketing_save_partner",{p_id:null,p_expected_revision:null,p_slug:slug,p_name:"Synthetic Edge partner"}));
 const draft=ok(await admin.c.rpc("marketing_save_advanced_draft",{p_id:null,p_expected_revision:null,p_payload:{title:"Synthetic Edge",partner:slug,summary:"",sourceUrl:"",destinationUrl:"",startsAt:"",endsAt:"",reviewDueAt:"",placements:["article_mid"]}}));
 const payload=(revision,device,format,mime)=>({campaignId:draft.id,expectedRevision:revision,requestId:randomUUID(),device,format:"billboard",alt:"Synthetic "+device,mime,base64:image(device==="desktop"?970:640,device==="desktop"?250:200,format).toString("base64")});
 const desktop=payload(1,"desktop","PNG","image/png");
 assert.equal((await call("POST","/creatives",admin,desktop)).status,403);
 gates(true,true);
 assert.equal((await call("POST","/creatives",player,desktop)).status,403);
 assert.ok((await call("POST","/creatives",null,desktop)).status>=400);
 assert.ok((await call("POST","/creatives",admin,desktop,{Origin:"https://example.test"})).status>=400);
 const upload=await call("POST","/creatives",admin,desktop);
 assert.equal(upload.status,200,"actual Edge desktop HTTP "+upload.status);
 const pc=await upload.json();assert.equal(pc.campaignRevision,2);
 const mobile=await call("POST","/creatives",admin,payload(2,"mobile","WEBP","image/webp"));
 assert.equal(mobile.status,200,"actual Edge mobile HTTP "+mobile.status);
 const mb=await mobile.json();assert.equal(mb.campaignRevision,3);
 for(const [id,w,h] of [[pc.id,970,250],[mb.id,640,200]]){
  const r=await call("GET","/creatives/"+id,admin);
  assert.equal(r.status,200);assert.equal(r.headers.get("content-type"),"image/png");assert.match(r.headers.get("cache-control"),/no-store/);
  const directPreview=await call("GET","/creatives/"+id,admin,null,{},direct);
  assert.equal(directPreview.status,200);
  assert.equal(directPreview.headers.get("access-control-allow-origin"),origin);
  assert.equal(directPreview.headers.get("access-control-allow-credentials"),null);
  const bytes=Buffer.from(await r.arrayBuffer());assert.deepEqual(Buffer.from(await directPreview.arrayBuffer()),bytes);assert.equal(bytes.readUInt32BE(16),w);assert.equal(bytes.readUInt32BE(20),h);
  const row=ok(await admin.c.from("marketing_creatives").select("checksum,approved").eq("id",id).single());
  assert.equal(row.checksum,createHash("sha256").update(bytes).digest("hex"));assert.equal(row.approved,false);
 }
 const choose=(revision,device,id)=>admin.c.rpc("marketing_select_draft_creative",{p_campaign:draft.id,p_expected_revision:revision,p_placement:"article_mid",p_device:device,p_creative:id});
 assert.equal(ok(await choose(3,"desktop",pc.id)).revision,4);
 assert.equal(ok(await choose(4,"mobile",mb.id)).revision,5);
 // Only disposable synthetic eligibility; never use a real partner, country or destination.
 sql("update public.marketing_partners set active=true,approved_destination_hosts=array['example.test'] where id='"+partner.id+"'; update public.marketing_campaigns set status='approved',starts_at=now()-interval '1 hour',ends_at=now()+interval '1 hour',verified_at=now()-interval '1 minute',review_due_at=now()+interval '1 hour',source_url='https://example.test/source',destination_url='https://example.test/destination',disclosure='Synthetic' where id='"+draft.id+"'; insert into public.marketing_market_permissions(campaign_id,country_code,advertising,operator_eligible,evidence_url,legal_reviewed_at,legal_review_due_at) values('"+draft.id+"','XY','allowed',true,'https://example.test/evidence',now()-interval '1 minute',now()+interval '1 hour'); update public.marketing_creatives set approved=true where campaign_id='"+draft.id+"'; update public.marketing_assignments set enabled=true where campaign_id='"+draft.id+"'; update public.marketing_placements set enabled=true where key='article_mid'; update marketing_v2_private.publication_control set enabled=true,emergency_off=false where singleton;");
 const args=device=>({p_country:"XY",p_age:21,p_device:device,p_placements:["article_mid"],p_content_id:"qa-post",p_category:"Noticias",p_sponsor_id:partner.id,p_sponsor_slug:slug});
 for(const [device,id,other] of [["desktop",pc.id,mb.id],["mobile",mb.id,pc.id]]){
  const snapshot=ok(await svc.rpc("marketing_read_page_snapshot",args(device)));
  assert.deepEqual(snapshot.creatives.map(x=>x.id),[id]);assert.equal(snapshot.assignments[0].creativeId,id);
  assert.equal(ok(await svc.rpc("marketing_read_asset_proof",{...args(device),p_creative:other})),null);
  assert.equal(ok(await svc.rpc("marketing_read_asset_proof",{...args(device),p_creative:id})).id,id);
 }
 sql("update public.marketing_assignments set mobile_creative_id=null where campaign_id='"+draft.id+"'");
 assert.deepEqual(ok(await svc.rpc("marketing_read_page_snapshot",args("mobile"))).creatives,[]);
 assert.equal(ok(await svc.rpc("marketing_read_asset_proof",{...args("mobile"),p_creative:mb.id})),null);
 sql("update marketing_v2_private.publication_control set enabled=false,emergency_off=true where singleton; update public.marketing_assignments set enabled=false where campaign_id='"+draft.id+"'; update public.marketing_campaigns set status='draft' where id='"+draft.id+"'; update public.marketing_creatives set approved=false where campaign_id='"+draft.id+"'");
 gates(true,false);assert.equal((await call("GET","/creatives/"+pc.id,admin)).status,403);
 gates(true,true);ok(await admin.c.auth.signOut());assert.ok((await call("GET","/creatives/"+pc.id,admin)).status>=400);
 console.log("PASS: actual isolated Supabase Edge Runtime, exact WASM, JWT/CORS, private PNG/WebP PC/mobile, persisted device projection and no fallback");
}finally{
 sql("update marketing_v2_private.publication_control set enabled=false,emergency_off=true where singleton;");
 gates(false,false);
}
