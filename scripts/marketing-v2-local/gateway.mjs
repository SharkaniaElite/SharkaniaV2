// Isolated Node candidate; no production route, no public listener, no browser key.
import {createClient} from "@supabase/supabase-js";
import {createHash,createHmac,timingSafeEqual} from "node:crypto";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
const LIMIT=2097152, BODY_LIMIT=2800000, BUCKET="marketing-v2-drafts";
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MIMES=["image/png","image/jpeg","image/webp"];
const SIZES={billboard:{desktop:[970,250],mobile:[640,200]},compact:{desktop:[728,90],mobile:[320,100]},rectangle:{desktop:[300,250],mobile:[300,250]},card:{desktop:[720,405],mobile:[720,405]}};
const opts={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}};
class Failure extends Error{constructor(status,code){super(code);this.status=status;this.code=code;}}
const fail=(status,code)=>{throw new Failure(status,code);};
const json=(status,data)=>new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});
const hash=b=>createHash("sha256").update(b).digest("hex");
const checked=(r)=>{if(r.error)fail(503,"service_unavailable");return r.data;};
async function readBounded(request){
 if(request.headers.get("content-type")!=="application/json")fail(415,"json_required");
 const length=request.headers.get("content-length");
 if(length&&(!/^\d+$/.test(length)||Number(length)>BODY_LIMIT))fail(413,"body_too_large");
 if(!request.body)fail(400,"body_required");
 const reader=request.body.getReader(),parts=[];let total=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;total+=value.length;if(total>BODY_LIMIT){await reader.cancel();fail(413,"body_too_large");}parts.push(Buffer.from(value));}}
 finally{reader.releaseLock();}
 try{return JSON.parse(Buffer.concat(parts).toString("utf8"));}catch{fail(400,"invalid_json");}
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
 const bytes=Buffer.from(b.base64,"base64");
 if(!bytes.length||bytes.length>LIMIT||bytes.toString("base64")!==b.base64)fail(400,"invalid_bytes");
 return {...b,alt:b.alt.trim(),bytes,size:SIZES[b.format][b.device]};
}
function decode(b,python){
 const r=spawnSync(python,[fileURLToPath(new URL("./decode.py",import.meta.url)),String(b.size[0]),String(b.size[1]),b.mime],
 {input:b.bytes,timeout:6000,maxBuffer:LIMIT+1024,env:{PATH:"/usr/bin:/bin",PYTHONNOUSERSITE:"1",LANG:"C.UTF-8"},encoding:"buffer"});
 if(r.error)fail(503,"decoder_unavailable");
 if(r.status!==0||!r.stdout?.length||r.stdout.length>LIMIT)fail(422,"invalid_image");
 return r.stdout;
}
function operationId(secret,actor,campaign,requestId){
 const a=createHmac("sha256",secret).update(actor+"/"+campaign+"/"+requestId).digest().subarray(0,16);
 a[6]=(a[6]&15)|128;a[8]=(a[8]&63)|128;const h=a.toString("hex");
 return h.slice(0,8)+"-"+h.slice(8,12)+"-"+h.slice(12,16)+"-"+h.slice(16,20)+"-"+h.slice(20);
}
export function createLocalCreativeGateway({url,anonKey,serviceKey,operationSecret,python}){
 if(url!=="http://127.0.0.1:54321"||!anonKey||!serviceKey||anonKey===serviceKey||
 !Buffer.isBuffer(operationSecret)||operationSecret.length<32||typeof python!=="string"||!python.startsWith("/"))throw new Error("Local isolated configuration required");
 const svc=createClient(url,serviceKey,opts);
 async function authenticate(request){
  const authorization=request.headers.get("authorization")??"";
  if(!/^Bearer [A-Za-z0-9_.-]+$/.test(authorization)||authorization.length>8192)fail(401,"authentication_required");
  const token=authorization.slice(7);
  const userClient=createClient(url,anonKey,{...opts,global:{headers:{Authorization:authorization}}});
  const auth=await userClient.auth.getUser(token);
  if(auth.error||!auth.data.user?.id)fail(401,"authentication_required");
  const actor=auth.data.user.id;
  const role=checked(await userClient.from("profiles").select("role").eq("id",actor).maybeSingle());
  if(role?.role!=="super_admin")fail(403,"super_admin_required");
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
  return Buffer.from(await r.data.arrayBuffer());
 }
 return async request=>{
  try{
   const endpoint=new URL(request.url);
   if(endpoint.origin!=="http://127.0.0.1:54323"||endpoint.search)fail(404,"not_found");
   if(request.method==="POST"&&endpoint.pathname==="/creatives"){
    const {actor,userClient}=await authenticate(request);
    const b=parseUpload(await readBounded(request));
    const draft=await getDraft(userClient,b.campaignId);
    const id=operationId(operationSecret,actor,b.campaignId,b.requestId);
    const path=b.campaignId+"/"+id+".png";
    const prior=checked(await userClient.from("marketing_creatives").select("id").eq("id",id).maybeSingle());
    if(!prior&&draft.revision!==b.expectedRevision)fail(409,"revision_conflict");
    const clean=decode(b,python),digest=hash(clean);
    // Immutable path, no overwrite. An ambiguous write is reconciled by exact bytes.
    if(!prior){
     const upload=await svc.storage.from(BUCKET).upload(path,clean,{contentType:"image/png",upsert:false,cacheControl:"0"});
     if(upload.error){/* May be a lost response or an already uploaded operation. Read back below. */}
    }
    const stored=await download(path);
    if(stored.length!==clean.length||!timingSafeEqual(stored,clean))fail(409,"operation_conflict");
    const registration=await svc.rpc("marketing_register_creative",{p_actor:actor,p_campaign:b.campaignId,p_creative:id,
     p_expected_revision:b.expectedRevision,p_device:b.device,p_format:b.format,p_width:b.size[0],p_height:b.size[1],
     p_alt:b.alt,p_mime:"image/png",p_bytes:stored.length,p_checksum:digest});
    if(registration.error){
     if(registration.error.code==="40001")fail(409,"revision_conflict");
     if(registration.error.code==="42501")fail(403,"super_admin_required");
     // Do not delete: RPC may have committed, and unregistered objects remain private.
     fail(503,"retry_same_request");
    }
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
    await authenticate(request);
    return json(200,{registered:rows.length,unregistered,missing,mode:"read_only_snapshot",deleted:0});
   }
   const match=/^\/creatives\/([0-9a-f-]+)$/.exec(endpoint.pathname);
   if(request.method==="GET"&&match&&UUID.test(match[1])){
    const {userClient}=await authenticate(request);
    const row=checked(await userClient.from("marketing_creatives").select("id,campaign_id,storage_path,checksum,verified_bytes,verified_mime,approved").eq("id",match[1]).maybeSingle());
    if(!row||row.approved||row.verified_mime!=="image/png"||row.storage_path!==row.campaign_id+"/"+row.id+".png")fail(404,"creative_unavailable");
    await getPreviewCampaign(userClient,row.campaign_id);
    const stored=await download(row.storage_path);
    if(stored.length!==row.verified_bytes||hash(stored)!==row.checksum)fail(503,"object_integrity");
    // Recheck role, allowed preview state and exact asset metadata before returning bytes.
    const fresh=await authenticate(request);
    await getPreviewCampaign(fresh.userClient,row.campaign_id);
    const current=checked(await fresh.userClient.from("marketing_creatives").select("id,campaign_id,storage_path,checksum,verified_bytes,verified_mime,approved").eq("id",row.id).maybeSingle());
    if(!current||Object.keys(row).some(k=>current[k]!==row[k]))fail(404,"creative_unavailable");
    return new Response(stored,{headers:{"Content-Type":"image/png","Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff","Content-Security-Policy":"default-src 'none'","Cross-Origin-Resource-Policy":"same-origin","Content-Disposition":"inline; filename=creative.png"}});
   }
   fail(404,"not_found");
  }catch(e){return e instanceof Failure?json(e.status,{error:e.code}):json(503,{error:"service_unavailable"});}
 };
}
