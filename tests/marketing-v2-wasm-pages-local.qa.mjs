// Real workerd + real disposable Supabase; no Cloudflare deployment.
import assert from "node:assert/strict";
import {readFileSync,writeFileSync,mkdirSync,copyFileSync,symlinkSync,mkdtempSync,rmSync} from "node:fs";
import {randomUUID,randomBytes,createHash} from "node:crypto";
import {spawn,execFileSync} from "node:child_process";
import {join,resolve} from "node:path";
import {once} from "node:events";
import {createClient} from "@supabase/supabase-js";
const url=process.env.QA_SUPABASE_URL,anonKey=process.env.QA_SUPABASE_ANON_KEY,serviceKey=process.env.QA_SUPABASE_SERVICE_ROLE_KEY;
assert.equal(process.env.GITHUB_ACTIONS,"true");assert.equal(url,"http://127.0.0.1:54321");
assert.ok(anonKey&&serviceKey&&anonKey!==serviceKey);
assert.equal(createHash("sha256").update(readFileSync(process.env.QA_MARKETING_WASM)).digest("hex"),"521f63f623280351cc65befa6fd108efe44efa1c83ff4ff284e678d1a81df51a");
const opts={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}};
const svc=createClient(url,serviceKey,opts);
function ok(r){assert.ok(!r.error,r.error?.message);return r.data;}
function sql(statement){return execFileSync("psql",["-X","-h","127.0.0.1","-p","54322","-U","postgres","-d","postgres","-v","ON_ERROR_STOP=1","-Atc",statement],{encoding:"utf8",env:{...process.env,PGPASSWORD:"postgres"}}).trim();}
const gates=(editor,upload)=>sql("update marketing_v2_private.editor_control set enabled="+editor+" where singleton; update marketing_v2_private.upload_control set enabled="+upload+" where singleton;");
const reset=()=>sql("delete from marketing_v2_private.upload_actor_rate; update marketing_v2_private.upload_control set attempts=0,window_start='-infinity' where singleton;");
async function identity(role){
 const email=randomUUID()+"@example.test",password=randomUUID()+"Aa9!";
 const u=ok(await svc.auth.admin.createUser({email,password,email_confirm:true,user_metadata:{role:"super_admin"}})).user;
 ok(await svc.from("profiles").insert({id:u.id,role}));
 const c=createClient(url,anonKey,opts);
 return {c,id:u.id,token:ok(await c.auth.signInWithPassword({email,password})).session.access_token};
}
const project=mkdtempSync(join(process.env.RUNNER_TEMP,"marketing-pages-gateway-"));
const root=resolve(".");
const origin="http://127.0.0.1:54323";
const secret=randomBytes(32).toString("hex");
let child,exited;
try{
 for(const dir of ["functions","public","lib/marketing-v2-local","lib/marketing-v2-edge-decoder"])mkdirSync(join(project,dir),{recursive:true});
 symlinkSync(join(root,"node_modules"),join(project,"node_modules"),"dir");
 copyFileSync(join(root,"scripts/marketing-v2-local/wasm-gateway.mjs"),join(project,"lib/marketing-v2-local/wasm-gateway.mjs"));
 copyFileSync(join(root,"scripts/marketing-v2-edge-decoder/adapter.mjs"),join(project,"lib/marketing-v2-edge-decoder/adapter.mjs"));
 copyFileSync(process.env.QA_MARKETING_WASM,join(project,"lib/decoder.wasm"));
 writeFileSync(join(project,"public/index.html"),"isolated WASM gateway QA");
 writeFileSync(join(project,"wrangler.toml"),'name = "marketing-v2-gateway-qa"\ncompatibility_date = "2024-01-01"\ncompatibility_flags = ["cache_option_enabled", "fetch_redirect_error", "enable_request_signal"]\npages_build_output_dir = "public"\n');
 // Only synthetic local secrets; never log or upload this file.
 writeFileSync(join(project,".dev.vars"),["QA_ANON="+anonKey,"QA_SERVICE="+serviceKey,"QA_OP="+secret].join("\n")+"\n",{mode:0o600});
 writeFileSync(join(project,"functions/[[path]].js"),[
 'import wasm from "../lib/decoder.wasm";',
 'import {createWasmCreativeGateway} from "../lib/marketing-v2-local/wasm-gateway.mjs";',
 'export async function onRequest({request,env,next}) {',
 ' const u=new URL(request.url);',
 ' if(u.origin!=="http://127.0.0.1:54323")return new Response(null,{status:404});',
 ' if(u.pathname==="/")return next();',
 ' if(!/^([a-f0-9]{64})$/.test(env.QA_OP||""))return new Response(null,{status:503});',
 ' const secret=Uint8Array.from(env.QA_OP.match(/../g),v=>parseInt(v,16));',
 ' return createWasmCreativeGateway({url:"http://127.0.0.1:54321",anonKey:env.QA_ANON,serviceKey:env.QA_SERVICE,operationSecret:secret,wasmModule:wasm})(request);',
 '}'
 ].join("\n"));
 // No account credentials are passed into the local workerd process.
 const env={PATH:process.env.PATH,HOME:process.env.HOME,CI:"true",WRANGLER_SEND_METRICS:"false"};
 child=spawn("npx",["--yes","wrangler@4.171.0","pages","dev","public","--ip","127.0.0.1","--port","54323"],{cwd:project,env,stdio:"ignore",detached:true});
 exited=once(child,"exit");
 const deadline=Date.now()+120000;let ready=false;
 while(Date.now()<deadline){
  if(child.exitCode!==null)throw Error("isolated Pages exited");
  try{const r=await fetch(origin+"/",{signal:AbortSignal.timeout(1000)});if(r.ok&&(await r.text()).includes("isolated WASM gateway QA")){ready=true;break}}catch{}
  await new Promise(r=>setTimeout(r,250));
 }
 assert.ok(ready,"local Pages gateway readiness");
 const admin=await identity("super_admin"),player=await identity("player");
 const meta={title:"Synthetic actual Pages gateway",partner:"wptglobal",summary:"",sourceUrl:"",destinationUrl:"",startsAt:"",endsAt:"",reviewDueAt:"",placements:[]};
 gates(true,false);reset();
 const draft=ok(await admin.c.rpc("marketing_save_draft",{p_id:null,p_expected_revision:null,p_payload:meta}));
 const image=format=>execFileSync(process.env.QA_MARKETING_PYTHON,["-c","from PIL import Image\nimport sys\nImage.new('RGB',(970,250),(18,85,140)).save(sys.stdout.buffer,format=sys.argv[1])",format],{maxBuffer:2097152});
 const png=image("PNG"),webp=image("WEBP"),jpeg=image("JPEG");
 const make=(revision,bytes=png,mime="image/png")=>({campaignId:draft.id,expectedRevision:revision,requestId:randomUUID(),device:"desktop",format:"billboard",alt:"Synthetic actual Pages",mime,base64:bytes.toString("base64")});
 async function call(method,path,who,body,extra={}){
  const headers={...extra};if(who)headers.Authorization="Bearer "+who.token;
  if(body!==undefined)headers["Content-Type"]="application/json";
  return fetch(origin+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(20000)});
 }
 async function status(expected,who,body,extra){const r=await call("POST","/creatives",who,body,extra);assert.equal(r.status,expected,await r.clone().text());return r;}
 const base=make(1);
 await status(401,null,base);await status(403,player,base);await status(403,admin,base,{Origin:"https://example.test"});
 await status(403,admin,base);gates(false,true);await status(403,admin,base);
 gates(true,true);
 await status(413,admin,{...base,base64:"A".repeat(2800001)});
 await status(400,admin,make(1,jpeg,"image/jpeg"));
 await status(422,admin,make(1,jpeg,"image/png"));
 reset();
 // Exercise the real HTTP 429 mapping with actual SQL counters.
 // Avoid a fixed-minute rollover while seeding and issuing the two requests.
 const seconds=Number(sql("select extract(second from clock_timestamp());"));
 if(seconds>53)await new Promise(resolve=>setTimeout(resolve,Math.ceil((60-seconds)*1000)+250));
 sql("insert into marketing_v2_private.upload_actor_rate(actor,window_start,attempts) values ('"+admin.id+"',date_trunc('minute',now()),6);");
 const actorLimit=await status(429,admin,base);assert.deepEqual(await actorLimit.json(),{error:"upload_rate_limit"});
 reset();
 sql("update marketing_v2_private.upload_control set attempts=30,window_start=date_trunc('minute',now()) where singleton;");
 const globalLimit=await status(429,admin,base);assert.deepEqual(await globalLimit.json(),{error:"upload_rate_limit"});
 assert.equal(ok(await admin.c.from("marketing_campaigns").select("revision").eq("id",draft.id).single()).revision,1);
 reset();
 console.log("PASS: real Pages HTTP 429 for actor and global upload admission, no draft mutation");
 const first=await (await status(200,admin,base)).json();assert.equal(first.campaignRevision,2);
 assert.deepEqual(await (await status(200,admin,base)).json(),first);
 const second=await (await status(200,admin,make(2,webp,"image/webp"))).json();assert.equal(second.campaignRevision,3);
 const path="/creatives/"+second.id;
 const preview=await call("GET",path,admin);assert.equal(preview.status,200);
 assert.equal(preview.headers.get("content-type"),"image/png");assert.match(preview.headers.get("cache-control"),/no-store/);
 assert.equal(preview.headers.get("access-control-allow-origin"),null);
 const bytes=Buffer.from(await preview.arrayBuffer());
 const row=ok(await admin.c.from("marketing_creatives").select("checksum,verified_bytes,approved").eq("id",second.id).single());
 assert.deepEqual(row,{checksum:createHash("sha256").update(bytes).digest("hex"),verified_bytes:bytes.length,approved:false});
 assert.equal((await call("GET",path,player)).status,403);assert.equal((await call("GET",path,null)).status,401);
 const report=await call("GET","/reconcile/"+draft.id,admin);assert.equal(report.status,200);
 assert.deepEqual(await report.json(),{registered:2,unregistered:0,missing:[],mode:"read_only_snapshot",deleted:0});
 sql("update public.profiles set role='player' where id='"+admin.id+"';");
 await status(403,admin,make(3));assert.equal((await call("GET",path,admin)).status,403);
 sql("update public.profiles set role='super_admin' where id='"+admin.id+"';");
 gates(true,false);await status(403,admin,make(3));
 assert.equal(ok(await admin.c.from("marketing_campaigns").select("revision").eq("id",draft.id).single()).revision,3);
 console.log("PASS: real local Pages/workerd HTTP gateway, authenticated PNG/WebP, private preview, role revocation, gate OFF and no public CORS");
}finally{
 gates(false,false);reset();
 if(child){try{process.kill(-child.pid,"SIGTERM")}catch(e){if(e.code!=="ESRCH")throw e}
  if(child.exitCode===null){let timer;try{await Promise.race([exited,new Promise(resolve=>{timer=setTimeout(resolve,3000);})]);}finally{clearTimeout(timer);}}
  if(child.exitCode===null){try{process.kill(-child.pid,"SIGKILL")}catch(e){if(e.code!=="ESRCH")throw e}}
 }
 rmSync(join(project,".dev.vars"),{force:true});
}
