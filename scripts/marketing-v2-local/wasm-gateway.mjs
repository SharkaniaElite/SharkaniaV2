// Shared WASM gateway; local and exact hosted entrypoints, never a browser import.
import {createClient} from "@supabase/supabase-js";
import {sanitizeRaster} from "../marketing-v2-edge-decoder/adapter.mjs";
const LIMIT=2097152, BODY_LIMIT=2800000, BUCKET="marketing-v2-drafts";
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MIMES=["image/png","image/webp"];
const SIZES={billboard:{desktop:[970,250],mobile:[640,200]},compact:{desktop:[728,90],mobile:[320,100]},rectangle:{desktop:[300,250],mobile:[300,250]},card:{desktop:[720,405],mobile:[720,405]}};
const opts={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}};
class Failure extends Error{constructor(status,code){super(code);this.status=status;this.code=code;}}
const fail=(status,code)=>{throw new Failure(status,code);};
const json=(status,data)=>new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});
const hex=b=>Array.from(b,v=>v.toString(16).padStart(2,"0")).join("");
const hash=async b=>hex(new Uint8Array(await crypto.subtle.digest("SHA-256",b)));
const joinBytes=(parts,total)=>{const out=new Uint8Array(total);let pos=0;for(const part of parts){out.set(part,pos);pos+=part.length;}return out;};
const sameBytes=(a,b)=>{if(a.length!==b.length)return false;let diff=0;for(let i=0;i<a.length;i++)diff|=a[i]^b[i];return diff===0;};
function decodeBase64(value){
 if(value.length%4!==0)fail(400,"invalid_bytes");
 // Enforce canonical zero padding bits, not merely successful atob.
 const alphabet="ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
 if(value.endsWith("==")&&(alphabet.indexOf(value[value.length-3])&15)!==0)fail(400,"invalid_bytes");
 if(value.endsWith("=")&&!value.endsWith("==")&&(alphabet.indexOf(value[value.length-2])&3)!==0)fail(400,"invalid_bytes");
 try{const raw=atob(value);return Uint8Array.from(raw,c=>c.charCodeAt(0));}catch{fail(400,"invalid_bytes");}
}
// Each request owns its own deadline; no cross-request mutable state.
function requireLive(signal){if(signal.aborted)fail(503,"request_cancelled_or_timeout");}
async function readChunk(reader,signal,status,code){
 if(signal.aborted)fail(status,code);
 let onAbort;
 try{return await Promise.race([reader.read(),new Promise((_,reject)=>{
  onAbort=()=>reject(new Failure(status,code));signal.addEventListener("abort",onAbort,{once:true});
  if(signal.aborted)onAbort();
 })]);}finally{if(onAbort)signal.removeEventListener("abort",onAbort);}
}
function boundedTransport(base,transport,signal){
 return async(input,init={})=>{
  requireLive(signal);
  const target=new URL(input instanceof Request?input.url:String(input));
  if(target.origin!==base||target.username||target.password||target.hash||
   !["/auth/v1/","/rest/v1/","/storage/v1/"].some(p=>target.pathname.startsWith(p)))fail(503,"upstream_denied");
  const signals=[signal,AbortSignal.timeout(5000)];
  if(input instanceof Request)signals.push(input.signal);
  if(init.signal)signals.push(init.signal);
  const combined=AbortSignal.any(signals);
  const response=await transport(input,{...init,signal:combined,redirect:"error",cache:"no-store"});
  requireLive(combined);
  if(response.status>=300&&response.status<400)fail(503,"upstream_denied");
  return response;
 };
}
const checked=(r)=>{if(r.error)fail(503,"service_unavailable");return r.data;};
async function readBounded(request,signal){
 if(request.headers.get("content-type")!=="application/json")fail(415,"json_required");
 const length=request.headers.get("content-length");
 if(length&&(!/^\d+$/.test(length)||Number(length)>BODY_LIMIT))fail(413,"body_too_large");
 if(!request.body)fail(400,"body_required");
 const reader=request.body.getReader(),parts=[];let total=0,finished=false;
 const bodySignal=AbortSignal.any([signal,AbortSignal.timeout(3000)]);
 try{while(true){const {done,value}=await readChunk(reader,bodySignal,408,"body_timeout");if(done){finished=true;break;}total+=value.length;if(total>BODY_LIMIT)fail(413,"body_too_large");parts.push(value);}}
 finally{if(!finished)void reader.cancel().catch(()=>{});reader.releaseLock();}
 if(length!==null&&Number(length)!==total)fail(400,"body_length_mismatch");
 try{return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(joinBytes(parts,total)));}catch{fail(400,"invalid_json");}
}
function parseUpload(b){
 const keys=["campaignId","expectedRevision","requestId","device","format","alt","mime","base64"];
 if(!b||typeof b!=="object"||Array.isArray(b)||Object.keys(b).length!==keys.length||keys.some(k=>!Object.hasOwn(b,k)))fail(400,"invalid_fields");
 if(typeof b.campaignId!=="string"||!UUID.test(b.campaignId)||typeof b.requestId!=="string"||!UUID.test(b.requestId)||
 !Number.isInteger(b.expectedRevision)||b.expectedRevision<1||b.expectedRevision>=2147483647||
 !["desktop","mobile"].includes(b.device)||!Object.hasOwn(SIZES,b.format)||
 typeof b.alt!=="string"||b.alt.trim().length<1||b.alt.trim().length>300||/[\x00-\x1f\x7f]/.test(b.alt)||
 !MIMES.includes(b.mime)||typeof b.base64!=="string"||b.base64.length>Math.ceil(LIMIT/3)*4||
 !/^[A-Za-z0-9+/]*={0,2}$/.test(b.base64))fail(400,"invalid_fields");
 const bytes=decodeBase64(b.base64);
 if(!bytes.length||bytes.length>LIMIT)fail(400,"invalid_bytes");
 return {...b,alt:b.alt.trim(),bytes,size:SIZES[b.format][b.device]};
}
async function operationId(secret,actor,campaign,requestId){
 const key=await crypto.subtle.importKey("raw",secret,{name:"HMAC",hash:"SHA-256"},false,["sign"]);
 const a=new Uint8Array(await crypto.subtle.sign("HMAC",key,new TextEncoder().encode(actor+"/"+campaign+"/"+requestId))).subarray(0,16);
 a[6]=(a[6]&15)|128;a[8]=(a[8]&63)|128;const h=hex(a);
 return h.slice(0,8)+"-"+h.slice(8,12)+"-"+h.slice(12,16)+"-"+h.slice(16,20)+"-"+h.slice(20);
}
export function createWasmCreativeGateway(config){return createGateway(config,false);}
export function createHostedWasmCreativeGateway(config){return createGateway(config,true);}
function createGateway({url,anonKey,serviceKey,operationSecret,wasmModule,serviceFetch=fetch,userFetch=fetch},hosted){
 if(url!==(hosted?"https://nhpjzywfzljtlqaigzed.supabase.co":"http://127.0.0.1:54321")||!anonKey||!serviceKey||anonKey===serviceKey||
 !(operationSecret instanceof Uint8Array)||operationSecret.length<32||!(wasmModule instanceof WebAssembly.Module)||WebAssembly.Module.imports(wasmModule).length!==0||typeof serviceFetch!=="function"||typeof userFetch!=="function")throw new Error("Exact gateway configuration required");
 return async request=>{
  const signal=AbortSignal.any([request.signal,AbortSignal.timeout(20000)]);
  const serviceTransport=boundedTransport(url,serviceFetch,signal);
  const svc=createClient(url,serviceKey,{...opts,global:{fetch:serviceTransport}});
 async function authenticate(request){
  requireLive(signal);
  const authorization=request.headers.get("authorization")??"";
  if(!/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(authorization)||authorization.length>8192)fail(401,"authentication_required");
  const token=authorization.slice(7);
  const userClient=createClient(url,anonKey,{...opts,global:{headers:{Authorization:authorization},fetch:boundedTransport(url,userFetch,signal)}});
  const auth=await userClient.auth.getUser(token);
  if(auth.error&&(!auth.error.status||auth.error.status>=500))fail(503,"authentication_unavailable");
  if(auth.error||!auth.data.user?.id||auth.data.user.is_anonymous===true||!UUID.test(auth.data.user.id))fail(401,"authentication_required");
  const actor=auth.data.user.id;
  const role=checked(await userClient.from("profiles").select("role").eq("id",actor).maybeSingle());
  if(role?.role!=="super_admin")fail(403,"super_admin_required");
  if(hosted){
   const live=await userClient.rpc("marketing_check_creative_admin");
   if(live.error?.code==="42501")fail(403,"upload_disabled_or_role");
   if(live.error||live.data!==true)fail(503,"admission_unavailable");
  }
  return {actor,userClient};
 }
 async function getDraft(userClient,id){
  const draft=checked(await userClient.from("marketing_campaigns").select("id,status,revision").eq("id",id).maybeSingle());
  if(!draft||draft.status!=="draft")fail(404,"draft_unavailable");
  return draft;
 }
 async function getPreviewCampaign(userClient,id){
  const campaign=checked(await userClient.from("marketing_campaigns").select("id,status,revision").eq("id",id).maybeSingle());
  if(!campaign||!["draft","paused","archived"].includes(campaign.status))fail(404,"creative_unavailable");
  return campaign;
 }
 async function download(path){
  const r=await svc.storage.from(BUCKET).download(path);
  if(r.error||!r.data)fail(503,"object_unavailable");
  if(r.data.size>LIMIT||!r.data.size)fail(503,"object_integrity");
  return new Uint8Array(await r.data.arrayBuffer());
 }
  try{
   requireLive(signal);
   const endpoint=new URL(request.url);
   if(endpoint.origin!==(hosted?url:"http://127.0.0.1:54323")||endpoint.search)fail(404,"not_found");
   if(hosted){if(request.headers.get("origin")!=="https://sharkania.com")fail(403,"origin_denied");}
   else if(request.headers.has("origin")&&request.headers.get("origin")!==endpoint.origin||(request.headers.has("sec-fetch-site")&&request.headers.get("sec-fetch-site")!=="same-origin"))fail(403,"origin_denied");
   if(request.headers.has("content-encoding")&&request.headers.get("content-encoding")!=="identity")fail(415,"encoding_not_supported");
   if(request.method==="POST"&&endpoint.pathname==="/creatives"){
    const {actor,userClient}=await authenticate(request);
    const b=parseUpload(await readBounded(request,signal));
    const draft=await getDraft(userClient,b.campaignId);
    const id=await operationId(operationSecret,actor,b.campaignId,b.requestId);
    const path=b.campaignId+"/"+id+".png";
    const prior=checked(await userClient.from("marketing_creatives").select("id").eq("id",id).maybeSingle());
    if(!prior&&draft.revision!==b.expectedRevision)fail(409,"revision_conflict");
    const admission=await svc.rpc("marketing_admit_upload",{p_actor:actor});
    if(admission.error?.code==="54000")fail(429,"upload_rate_limit");
    if(admission.error?.code==="42501")fail(403,"upload_disabled_or_role");
    if(admission.error||admission.data!==true)fail(503,"admission_unavailable");
    requireLive(signal);
    let clean;
    try{clean=(await sanitizeRaster(wasmModule,b.bytes,b.size[0],b.size[1],b.mime)).bytes;}
    catch{fail(422,"invalid_image");}
    requireLive(signal);
    const digest=await hash(clean);
    await authenticate(request);
    // Immutable path, no overwrite. An ambiguous write is reconciled by exact bytes.
    requireLive(signal);
    if(!prior){
     const upload=await svc.storage.from(BUCKET).upload(path,clean,{contentType:"image/png",upsert:false,cacheControl:"0"});
     if(upload.error){/* May be a lost response or an already uploaded operation. Read back below. */}
    }
    const stored=await download(path);
    if(!sameBytes(stored,clean))fail(409,"operation_conflict");
    await authenticate(request);
    requireLive(signal);
    const registration=await svc.rpc("marketing_register_creative",{p_actor:actor,p_campaign:b.campaignId,p_creative:id,
     p_expected_revision:b.expectedRevision,p_device:b.device,p_format:b.format,p_width:b.size[0],p_height:b.size[1],
     p_alt:b.alt,p_mime:"image/png",p_bytes:stored.length,p_checksum:digest});
    if(registration.error){
     if(registration.error.code==="40001")fail(409,"revision_conflict");
     if(registration.error.code==="42501")fail(403,"upload_disabled_or_role");
     // Do not delete: RPC may have committed, and unregistered objects remain private.
     fail(503,"retry_same_request");
    }
    await authenticate(request);
    requireLive(signal);
    return json(200,registration.data);
   }
   // Non-destructive reconciliation for one persisted draft. Never delete from a read snapshot.
   const report=/^\/reconcile\/([0-9a-f-]+)$/.exec(endpoint.pathname);
   if(request.method==="GET"&&report&&UUID.test(report[1])){
    const {userClient}=await authenticate(request);
    await getDraft(userClient,report[1]);
    const rows=checked(await userClient.from("marketing_creatives").select("id,storage_path,checksum,verified_bytes").eq("campaign_id",report[1]).limit(101));
    const objects=checked(await svc.storage.from(BUCKET).list(report[1],{limit:101,sortBy:{column:"name",order:"asc"}}));
    if(rows.length>100||objects.length>100)fail(409,"reconciliation_limit");
    const objectNames=new Set(objects.map(x=>report[1]+"/"+x.name));
    const registered=new Set(rows.map(x=>x.storage_path));
    const missing=rows.filter(x=>!objectNames.has(x.storage_path)).map(x=>x.id);
    const unregistered=objects.filter(x=>!registered.has(report[1]+"/"+x.name)).length;
    const fresh=await authenticate(request);
    if(hosted)await getDraft(fresh.userClient,report[1]);
    requireLive(signal);
    return json(200,{registered:rows.length,unregistered,missing,mode:"read_only_snapshot",deleted:0});
   }
   const match=/^\/creatives\/([0-9a-f-]+)$/.exec(endpoint.pathname);
   if(request.method==="GET"&&match&&UUID.test(match[1])){
    const {userClient}=await authenticate(request);
    const row=checked(await userClient.from("marketing_creatives").select("id,campaign_id,storage_path,checksum,verified_bytes,verified_mime,approved").eq("id",match[1]).maybeSingle());
    if(!row||row.approved||row.verified_mime!=="image/png"||row.storage_path!==row.campaign_id+"/"+row.id+".png")fail(404,"creative_unavailable");
    await getPreviewCampaign(userClient,row.campaign_id);
    const stored=await download(row.storage_path);
    if(stored.length!==row.verified_bytes||await hash(stored)!==row.checksum)fail(503,"object_integrity");
    // Recheck role, gates, allowed preview state and exact asset metadata after the privileged download.
    const fresh=await authenticate(request);
    {
     await getPreviewCampaign(fresh.userClient,row.campaign_id);
     const current=checked(await fresh.userClient.from("marketing_creatives").select("id,campaign_id,storage_path,checksum,verified_bytes,verified_mime,approved").eq("id",row.id).maybeSingle());
     if(!current||Object.keys(row).some(k=>current[k]!==row[k]))fail(404,"creative_unavailable");
    }
    requireLive(signal);
    return new Response(stored,{headers:{"Content-Type":"image/png","Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff","Content-Security-Policy":"default-src 'none'","Cross-Origin-Resource-Policy":"same-origin","Content-Disposition":"inline; filename=creative.png"}});
   }
   fail(404,"not_found");
  }catch(e){return e instanceof Failure?json(e.status,{error:e.code}):json(503,{error:"service_unavailable"});}
 };
}
