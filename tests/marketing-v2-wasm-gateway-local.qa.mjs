// Only disposable Supabase in GitHub Actions. No production endpoints.
import assert from "node:assert/strict";
import {randomUUID,randomBytes,createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import {execFileSync} from "node:child_process";
import {createClient} from "@supabase/supabase-js";
import {createWasmCreativeGateway,createHostedWasmCreativeGateway} from "../scripts/marketing-v2-local/wasm-gateway.mjs";
import {createEdgeHandler} from "../scripts/marketing-v2-edge-function/handler.mjs";
const url=process.env.QA_SUPABASE_URL,anonKey=process.env.QA_SUPABASE_ANON_KEY,serviceKey=process.env.QA_SUPABASE_SERVICE_ROLE_KEY;
assert.equal(process.env.GITHUB_ACTIONS,"true");
assert.equal(url,"http://127.0.0.1:54321");
const wasm=readFileSync(process.env.QA_MARKETING_WASM);
assert.equal(createHash("sha256").update(wasm).digest("hex"),"521f63f623280351cc65befa6fd108efe44efa1c83ff4ff284e678d1a81df51a");
const wasmModule=await WebAssembly.compile(wasm);
const opts={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}};
const svc=createClient(url,serviceKey,opts);
function ok(r){assert.ok(!r.error,r.error?.message);return r.data;}
function sql(statement){return execFileSync("psql",["-X","-h","127.0.0.1","-p","55432","-U","postgres","-d","postgres","-v","ON_ERROR_STOP=1","-Atc",statement],{encoding:"utf8",env:{...process.env,PGPASSWORD:"postgres"}}).trim();}
const gates=(editor,upload)=>sql("update marketing_v2_private.editor_control set enabled="+editor+" where singleton; update marketing_v2_private.upload_control set enabled="+upload+" where singleton;");
const reset=()=>sql("delete from marketing_v2_private.upload_actor_rate; update marketing_v2_private.upload_control set attempts=0,window_start='-infinity' where singleton;");
async function identity(role){
 const email=randomUUID()+"@example.test",password=randomUUID()+"Aa9!";
 const u=ok(await svc.auth.admin.createUser({email,password,email_confirm:true,user_metadata:{role:"super_admin"}})).user;
 ok(await svc.from("profiles").insert({id:u.id,role}));
 const c=createClient(url,anonKey,opts);
 return {c,id:u.id,token:ok(await c.auth.signInWithPassword({email,password})).session.access_token};
}
let fault=null,raceArrivals=0,releaseRace;
const raceBarrier=new Promise(resolve=>{releaseRace=resolve;});
const config={url,anonKey,serviceKey,operationSecret:randomBytes(32),wasmModule,serviceFetch:async(input,init)=>{
 const u=String(input instanceof Request?input.url:input);
 if(fault==="race"&&u.includes("/storage/v1/object/marketing-v2-drafts/")&&init.method==="POST"){
  if(++raceArrivals===2){fault=null;releaseRace();}
  let timeout;try{await Promise.race([raceBarrier,new Promise((_,reject)=>{timeout=setTimeout(()=>reject(Error("race barrier timeout")),5000);})]);}finally{clearTimeout(timeout);}
 }
 const response=await fetch(input,init);
 if(fault==="lost-registration"&&u.endsWith("/rpc/marketing_register_creative")&&response.ok){
  fault=null;await response.arrayBuffer();throw Error("synthetic lost response after commit");
 }
 if(fault==="lost-upload"&&u.includes("/storage/v1/object/marketing-v2-drafts/")&&init.method==="POST"&&response.ok){
  fault=null;await response.arrayBuffer();throw Error("synthetic lost response after object write");
 }
 if(fault==="disable-after-upload"&&u.includes("/storage/v1/object/marketing-v2-drafts/")&&init.method==="POST"&&response.ok){
  fault=null;gates(true,false);
 }
 return response;
}};
const gateway=createWasmCreativeGateway(config);
assert.throws(()=>createWasmCreativeGateway({...config,url:"https://example.test"}));
const admin=await identity("super_admin"),player=await identity("player");
const meta={title:"Synthetic WASM integration",partner:"wptglobal",summary:"",sourceUrl:"",destinationUrl:"",startsAt:"",endsAt:"",reviewDueAt:"",placements:[]};
const image=format=>execFileSync(process.env.QA_MARKETING_PYTHON,["-c","from PIL import Image\nimport sys\nImage.new('RGB',(970,250),(20,120,90)).save(sys.stdout.buffer,format=sys.argv[1])",format],{maxBuffer:2097152});
const png=image("PNG"),webp=image("WEBP"),jpeg=image("JPEG");
let draft;
const make=(revision,bytes=png,mime="image/png")=>({campaignId:draft.id,expectedRevision:revision,requestId:randomUUID(),device:"desktop",format:"billboard",alt:"Synthetic WASM",mime,base64:bytes.toString("base64")});
async function call(method,path,who,body,extra={}){
 const headers={...extra};if(who)headers.Authorization="Bearer "+who.token;
 if(body!==undefined)headers["Content-Type"]="application/json";
 return gateway(new Request("http://127.0.0.1:54323"+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body)}));
}
async function status(expected,who,body,extra){const r=await call("POST","/creatives",who,body,extra);assert.equal(r.status,expected,await r.clone().text());return r;}
async function revision(){return ok(await admin.c.from("marketing_campaigns").select("revision").eq("id",draft.id).single()).revision;}
async function pieces(){return ok(await admin.c.from("marketing_creatives").select("id,approved,checksum,verified_bytes").eq("campaign_id",draft.id));}
async function report(){const r=await call("GET","/reconcile/"+draft.id,admin);assert.equal(r.status,200);return r.json();}
try{
 assert.equal(sql("select enabled from marketing_v2_private.upload_control where singleton;"),"f");
 gates(true,false);reset();
 draft=ok(await admin.c.rpc("marketing_save_draft",{p_id:null,p_expected_revision:null,p_payload:meta}));
 const base=make(1);
 // No credential-bearing redirects and no success after cancelled or stalled requests.
 let requests=0;
 const rejected=createWasmCreativeGateway({...config,userFetch:async(input,init)=>{
  requests++;assert.equal(init.redirect,"error");assert.equal(init.cache,"no-store");
  assert.ok(init.signal instanceof AbortSignal);
  return new Response(null,{status:302,headers:{Location:"https://example.test"}});
 }});
 const makeRequest=(init={})=>new Request("http://127.0.0.1:54323/creatives",{method:"POST",headers:{Authorization:"Bearer "+admin.token,"Content-Type":"application/json"},body:JSON.stringify(base),...init});
 assert.equal((await rejected(makeRequest())).status,503);assert.equal(requests,1);
 const aborted=new AbortController();aborted.abort();
 assert.equal((await rejected(makeRequest({signal:aborted.signal}))).status,503);assert.equal(requests,1);
 const stalled=createWasmCreativeGateway({...config,userFetch:async(input,init)=>{
  await new Promise((_,reject)=>{if(init.signal.aborted)reject(init.signal.reason);else init.signal.addEventListener("abort",()=>reject(init.signal.reason),{once:true});});
 }});
 // AbortSignal.timeout uses an unref'ed timer in Node. A synthetic fetch has no
 // socket to keep the event loop alive. A referenced watchdog fails loudly if
 // the actual deadline never fires; it does not abort the request itself.
 async function withWatchdog(operation,ms){
  let watchdog;
  try{return await Promise.race([operation(),new Promise((_,reject)=>{
   watchdog=setTimeout(()=>reject(Error("QA watchdog: deadline did not settle")),ms);
  })]);}finally{clearTimeout(watchdog);}
 }
 const networkStart=Date.now();assert.equal((await withWatchdog(()=>stalled(makeRequest()),9000)).status,503);
 assert.ok(Date.now()-networkStart<8000,"auth deadline");
 let cancelled=false;
 const slow=new ReadableStream({start(controller){controller.enqueue(new TextEncoder().encode("{"));},cancel(){cancelled=true;}});
 const bodyStart=Date.now();
 assert.equal((await withWatchdog(()=>gateway(makeRequest({body:slow,duplex:"half"})),7000)).status,408);
 assert.ok(cancelled&&Date.now()-bodyStart<6000,"body deadline and cancellation");
 assert.equal((await gateway(makeRequest({body:new Uint8Array([0xc0,0xaf])}))).status,400);
 assert.equal((await gateway(makeRequest({headers:{Authorization:"Bearer "+admin.token,"Content-Type":"application/json","Content-Length":"2"}}))).status,400);
 await status(403,admin,base,{"Sec-Fetch-Site":"same-site"});
 assert.equal(await revision(),1);
 console.log("PASS: bounded user/service transport, redirect denial, request cancellation, body deadline and strict envelope");

 await status(401,null,base);await status(403,player,base);
 await status(403,admin,base,{Origin:"https://example.test"});
 await status(413,admin,{...base,base64:"A".repeat(2800001)});
 await status(403,admin,base);assert.equal(await revision(),1);
 gates(false,true);await status(403,admin,base);
 gates(true,true);await status(400,admin,make(1,jpeg,"image/jpeg"));
 await status(422,admin,make(1,jpeg,"image/png"));
 assert.equal(sql("select attempts from marketing_v2_private.upload_actor_rate where actor='"+admin.id+"';"),"1");
 reset();
 const first=await (await status(200,admin,base)).json();
 assert.equal(first.campaignRevision,2);
 assert.deepEqual(await (await status(200,admin,base)).json(),first);
 const p=await call("GET","/creatives/"+first.id,admin);assert.equal(p.status,200);
 assert.match(p.headers.get("cache-control"),/no-store/);
 const bytes=Buffer.from(await p.arrayBuffer());
 const row=(await pieces()).find(x=>x.id===first.id);
 assert.equal(row.checksum,createHash("sha256").update(bytes).digest("hex"));
 assert.equal(row.verified_bytes,bytes.length);assert.equal(row.approved,false);
 assert.equal((await call("GET","/creatives/"+first.id,player)).status,403);
 reset();
 const second=make(2,webp,"image/webp");
 fault="lost-upload";const lostUpload=await call("POST","/creatives",admin,second);
 assert.equal(fault,null);
 if(lostUpload.status===503)await status(200,admin,second);else assert.equal(lostUpload.status,200,await lostUpload.text());
 assert.equal(await revision(),3);
 reset();
 const third=make(3);fault="lost-registration";
 await status(503,admin,third);assert.equal(fault,null);assert.equal(await revision(),4);
 const thirdRetry=await (await status(200,admin,third)).json();assert.equal(thirdRetry.campaignRevision,4);
 assert.equal((await pieces()).length,3);
 reset();
 const fourth=make(4);fault="disable-after-upload";
 await status(403,admin,fourth);assert.equal(fault,null);assert.equal(await revision(),4);
 assert.equal((await report()).unregistered,1);
 gates(true,true);await status(200,admin,fourth);
 assert.equal((await report()).unregistered,0);assert.equal(await revision(),5);
 reset();
 fault="race";const candidates=await Promise.all([call("POST","/creatives",admin,make(5)),call("POST","/creatives",admin,make(5,webp,"image/webp"))]);
 assert.equal(raceArrivals,2);assert.equal(fault,null);
 assert.deepEqual(candidates.map(r=>r.status).sort(),[200,409]);
 assert.equal(await revision(),6);assert.equal((await pieces()).length,5);
 const rec=await report();assert.equal(rec.deleted,0);assert.equal(rec.unregistered,1);assert.deepEqual(rec.missing,[]);
 const audit=ok(await admin.c.from("marketing_change_log").select("action").eq("entity_id",draft.id));
 assert.equal(audit.filter(a=>a.action==="creative_attached").length,5);
 gates(true,false);await status(403,admin,make(6));
 console.log("PASS: isolated WASM gateway, real private Storage, gates, rate admission, PNG/WebP, JPEG rejection, lost replies, revocation and concurrent revision");
 // Exercise exact hosted routes and new SQL guard while mapping all upstream I/O to the disposable stack.
 const prod="https://nhpjzywfzljtlqaigzed.supabase.co",app="https://sharkania.com",basePath="/functions/v1/marketing-v2-creative";
 let enabled=false,loads=0,upstream=0;
 const localTransport=(input,init)=>{
  const u=new URL(input instanceof Request?input.url:String(input));assert.equal(u.origin,prod);
  assert.ok(["/auth/v1/","/rest/v1/","/storage/v1/"].some(p=>u.pathname.startsWith(p)));
  upstream++;return fetch(url+u.pathname+u.search,init);
 };
 const hosted=createHostedWasmCreativeGateway({...config,url:prod,userFetch:localTransport,serviceFetch:localTransport});
 const edge=createEdgeHandler({enabled:()=>enabled,getGateway:async()=>{loads++;return hosted;}});
 const edgeCall=(method,path,who,body,extra={})=>edge(new Request(prod+basePath+path,{method,headers:{Origin:app,...(who?{Authorization:"Bearer "+who.token}:{}),...(body?{"Content-Type":"application/json"}:{}),...extra},body:body?JSON.stringify(body):undefined}));
 assert.equal((await edgeCall("GET","/creatives/"+first.id,admin)).status,404);assert.equal(loads,0);
 enabled=true;
 assert.equal((await edgeCall("GET","/creatives/"+first.id,admin,undefined,{Origin:"https://example.test"})).status,403);
 assert.equal((await edgeCall("GET","/creatives/"+first.id,null)).status,401);
 assert.equal(loads,0);
 const preflight=await edgeCall("OPTIONS","/creatives",null,undefined,{"Access-Control-Request-Method":"POST","Access-Control-Request-Headers":"authorization,apikey,content-type"});
 assert.equal(preflight.status,204);assert.equal(preflight.headers.get("access-control-allow-origin"),app);assert.equal(preflight.headers.get("access-control-allow-credentials"),null);assert.equal(loads,0);
 assert.equal((await edgeCall("OPTIONS","/creatives",null,undefined,{"Access-Control-Request-Method":"POST","Access-Control-Request-Headers":"authorization,x-bad"})).status,403);
 assert.equal((await edgeCall("GET","/creatives/"+first.id+"?x=1",admin)).status,404);
 assert.equal((await edgeCall("GET","/creatives/"+first.id,admin)).status,403,"upload gate OFF denies private preview");
 gates(false,true);
 assert.equal((await edgeCall("GET","/creatives/"+first.id,admin)).status,403,"editor gate OFF");
 gates(true,true);reset();
 assert.ok((await svc.rpc("marketing_check_creative_admin")).error);
 assert.ok((await player.c.rpc("marketing_check_creative_admin")).error);
 assert.equal(ok(await admin.c.rpc("marketing_check_creative_admin")),true);
 assert.equal((await edgeCall("GET","/creatives/"+first.id,player)).status,403);
 const preview=await edgeCall("GET","/creatives/"+first.id,admin);assert.equal(preview.status,200,await preview.clone().text());
 assert.equal(preview.headers.get("access-control-allow-origin"),app);assert.match(preview.headers.get("cache-control"),/no-store/);
 assert.equal(createHash("sha256").update(Buffer.from(await preview.arrayBuffer())).digest("hex"),row.checksum);
 const mobile=execFileSync(process.env.QA_MARKETING_PYTHON,["-c","from PIL import Image\\nimport sys\\nImage.new('RGB',(640,200),(80,40,120)).save(sys.stdout.buffer,format='PNG')".replaceAll("\\n","\n")],{maxBuffer:2097152});
 const uploaded=await edgeCall("POST","/creatives",admin,{...make(6,mobile),device:"mobile"});
 assert.equal(uploaded.status,200,await uploaded.clone().text());const receipt=await uploaded.json();assert.equal(receipt.campaignRevision,7);
 const mobilePreview=await edgeCall("GET","/creatives/"+receipt.id,admin);assert.equal(mobilePreview.status,200);
 const mobileBytes=Buffer.from(await mobilePreview.arrayBuffer());assert.equal(mobileBytes.readUInt32BE(16),640);assert.equal(mobileBytes.readUInt32BE(20),200);
 // Device-specific proposals persist independently and never grant publication.
 const saved=ok(await admin.c.rpc("marketing_save_advanced_draft",{p_id:draft.id,p_expected_revision:7,p_payload:{...meta,placements:["article_mid","article_sidebar"]}}));
 assert.equal(saved.revision,8);
 const select=(who,revision,device,creative,placement="article_mid")=>who.rpc("marketing_select_draft_creative",{p_campaign:draft.id,p_expected_revision:revision,p_placement:placement,p_device:device,p_creative:creative});
 assert.ok((await select(player.c,8,"desktop",first.id)).error);
 assert.ok((await select(svc,8,"desktop",first.id)).error);
 assert.ok((await select(admin.c,8,"mobile",first.id)).error);
 assert.ok((await select(admin.c,8,"mobile",receipt.id,"article_sidebar")).error);
 assert.ok((await select(admin.c,8,"desktop",receipt.id)).error);
 assert.ok((await select(admin.c,8,"desktop",first.id,"article_sidebar")).error);
 gates(true,false);assert.ok((await select(admin.c,8,"desktop",first.id)).error);gates(true,true);
 assert.equal(ok(await select(admin.c,8,"desktop",first.id)).revision,9);
 assert.equal((await select(admin.c,8,"mobile",receipt.id)).error?.code,"40001");
 assert.equal(ok(await select(admin.c,9,"mobile",receipt.id)).revision,10);
 const assignment=()=>admin.c.from("marketing_assignments").select("enabled,explicit_device_selection,desktop_creative_id,mobile_creative_id,creative_id").eq("campaign_id",draft.id).eq("placement_key","article_mid").single();
 assert.deepEqual(ok(await assignment()),{enabled:false,explicit_device_selection:true,desktop_creative_id:first.id,mobile_creative_id:receipt.id,creative_id:null});
 assert.ok((await admin.c.from("marketing_assignments").update({enabled:true}).eq("campaign_id",draft.id)).error);
 assert.equal(ok(await select(admin.c,10,"mobile",null)).revision,11);
 assert.equal(ok(await assignment()).mobile_creative_id,null);assert.equal(ok(await assignment()).desktop_creative_id,first.id);
 assert.equal(ok(await select(admin.c,11,"mobile",receipt.id)).revision,12);
 assert.equal(ok(await select(admin.c,12,"desktop",null)).revision,13);
 assert.equal(ok(await assignment()).desktop_creative_id,null);
 assert.equal(ok(await assignment()).mobile_creative_id,receipt.id);
 assert.equal(ok(await select(admin.c,13,"desktop",first.id)).revision,14);
 assert.equal((await pieces()).filter(p=>p.approved).length,0);
 assert.equal(sql("select enabled from marketing_v2_private.publication_control where singleton"),"f");
 console.log("PASS: persistent private device placement selection, format, role, CAS, clear and no approval");
 ok(await admin.c.auth.signOut());
 assert.ok((await edgeCall("GET","/creatives/"+receipt.id,admin)).status>=400,"revoked session cannot preview");
 assert.ok(upstream>0);
 console.log("PASS: hosted HTTP contract mapped exclusively to disposable Auth/SQL/Storage; exact CORS, independent OFF, live session, PC/mobile PNG and private preview");
}finally{gates(false,false);reset();}
