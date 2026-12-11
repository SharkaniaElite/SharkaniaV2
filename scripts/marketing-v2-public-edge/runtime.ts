import {PUBLISHER_ORIGIN,PUBLISHER_EDGE_PATH,publisherCommand,publisherToken,verifyPublisherRelay} from "../../src/lib/marketing-v2/publisher-relay-protocol.ts";
import type {PublisherCommand} from "../../src/lib/marketing-v2/publisher-relay-protocol.ts";
import {createAudienceEvidenceReader} from "../../src/lib/marketing-v2/audience-evidence.ts";
import type {EvidenceBundle} from "../../src/lib/marketing-v2/audience-evidence.ts";
import {createPersistedConsentReader} from "../../src/lib/marketing-v2/persisted-consent.ts";
import {createIsolatedSnapshotReader} from "../../src/lib/marketing-v2/page-snapshot-reader.ts";
import {createIsolatedAssetProofReader} from "../../src/lib/marketing-v2/page-asset-gate.ts";
import {createBoundedEvidenceProjection,createBoundedEvidenceAssetGate} from "../../src/lib/marketing-v2/evidence-bound-io.ts";
import type {ContentContext,PublicPiece} from "../../src/lib/marketing-v2/page-projection.ts";
import type {AssetProof} from "../../src/lib/marketing-v2/page-asset-gate.ts";
import {CONSENT_NOTICES} from "../../src/lib/marketing-v2/consent-client.ts";
import {GUEST_MEASUREMENT_NOTICE} from "../../src/lib/marketing-v2/guest-measurement-notice.ts";
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const headers={"cache-control":"private, no-store, max-age=0","x-content-type-options":"nosniff","x-robots-tag":"noindex, nofollow"};
// Temporary production diagnosis. Fixed codes only; never log inputs or credentials.
// Expire automatically and bound emission per handler/isolate.
type EdgeDiagnosticCode="ENV_DISABLED"|"ENV_URL"|"ENV_KEYS"|"ENV_RELAY_FORMAT"|"REQUEST_SHAPE"|"TOKEN_FORMAT"|"BODY_REJECTED"|"SIGNATURE"|"SIGNATURE_MISSING"|"SIGNATURE_FORMAT"|"SIGNATURE_CRYPTO"|"COMMAND"|"CONTEXTUAL_DISABLED"|"ANON_MISMATCH"|"GUEST_WRITE_DISABLED"|"SNAPSHOT_HTTP"|"SNAPSHOT_EMPTY"|"SNAPSHOT_EXCEPTION"|"PROJECTION_EMPTY"|"EXPIRED"|"HANDLER_EXCEPTION";
const edgeDiagnosticUntil=Date.parse("2026-12-12T00:00:00Z");
export function edgeDiagnosticActive(now:number){return now<edgeDiagnosticUntil;}
const deny=()=>new Response('{"error":"not_available"}',{status:404,headers:{...headers,"content-type":"application/json"}});
const record=(v:unknown):v is Record<string,unknown>=>typeof v==="object"&&v!==null&&!Array.isArray(v);
const now=()=>new Date().toISOString();
type Config={url:string;anonKey:string;contextualAnonSha256?:string;serviceKey:string;relaySecret:string;enabled:()=>boolean;contextualEnabled?:()=>boolean;guestMeasurementEnabled?:()=>boolean};
const RPC=new Set(["marketing_read_consent","marketing_read_publisher_content","marketing_read_publisher_snapshot","marketing_read_declared_asset_proof","marketing_issue_publisher_measurement","marketing_record_publisher_measurement","marketing_issue_guest_measurement","marketing_record_guest_measurement","marketing_withdraw_guest_measurement"]);
async function bounded(res:Response,limit:number,signal:AbortSignal):Promise<Uint8Array|null>{
 if(!res.ok||res.redirected||signal.aborted||!res.body)return null;
 const reader=res.body.getReader(),chunks:Uint8Array[]=[];let n=0;
 try{
  for(;;){const {done,value}=await reader.read();if(signal.aborted)return null;if(done)break;n+=value.length;if(n>limit)return null;chunks.push(value);}
  if(!n)return null;
  const bytes=new Uint8Array(n);let off=0;for(const c of chunks){bytes.set(c,off);off+=c.length;}return bytes;
 }finally{void reader.cancel().catch(()=>{});reader.releaseLock();}
}
async function json(res:Response,limit:number,signal:AbortSignal):Promise<unknown>{
 if(res.headers.get("content-type")?.split(";")[0]?.trim()!=="application/json")return null;
 const bytes=await bounded(res,limit,signal);return bytes?JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes)):null;
}
function claims(token:string){
 try{
  const segment=token.split(".")[1];if(!segment)return null;
  const payload=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(Uint8Array.from(atob(segment.replace(/-/g,"+").replace(/_/g,"/")),c=>c.charCodeAt(0))));
  if(!record(payload)||typeof payload.sub!=="string"||!UUID.test(payload.sub)||typeof payload.session_id!=="string"||!UUID.test(payload.session_id)||
   typeof payload.exp!=="number"||!Number.isSafeInteger(payload.exp)||payload.exp*1000<=Date.now()||payload.role!=="authenticated")return null;
  return {userId:payload.sub,sessionId:payload.session_id,expiresAt:payload.exp*1000};
 }catch{return null;}
}
/** Actual server runtime. Supabase service credentials exist only inside this Edge function.
 * The upstream transport is injectable solely for the existing disposable integration QA.
 * No browser credential, global permission change, public Storage URL or raw identity persistence.
 */
export function createPublisherEdgeHandler(config:Config,transport:typeof fetch=fetch){
 let lastDiagnostic=0;
 return async(request:Request):Promise<Response>=>{
  const target=new URL(request.url);
  const eligible=request.method==="POST"&&[PUBLISHER_EDGE_PATH,"/marketing-v2-public"].includes(target.pathname)&&!target.search;
  const report=(code:EdgeDiagnosticCode)=>{
   const time=Date.now();if(!eligible||!edgeDiagnosticActive(time)||time-lastDiagnostic<30000)return;
   lastDiagnostic=time;try{console.warn("SHARKANIA_B06_EDGE_DIAG "+code);}catch{/* diagnostic must not change authorization */}
  };
  const rejected=(code:EdgeDiagnosticCode)=>{report(code);return deny();};
  if(!config.enabled())return rejected("ENV_DISABLED");
  if(config.url!==PUBLISHER_ORIGIN)return rejected("ENV_URL");
  if(!config.anonKey||!config.serviceKey)return rejected("ENV_KEYS");
  if(!/^[a-f0-9]{64}$/.test(config.relaySecret))return rejected("ENV_RELAY_FORMAT");
  if(!eligible||request.headers.get("content-type")!=="application/json")return rejected("REQUEST_SHAPE");
  const auth=request.headers.get("authorization")??"",token=auth.startsWith("Bearer ")?auth.slice(7):"";
  if(!publisherToken(token))return rejected("TOKEN_FORMAT");
  const controller=new AbortController(),signal=AbortSignal.any([controller.signal,request.signal]);
  const timer=setTimeout(()=>controller.abort(),14000);
  try{
   const reader=request.body?.getReader();if(!reader)return rejected("BODY_REJECTED");
   const chunks:Uint8Array[]=[];let size=0;
   try{for(;;){const {done,value}=await reader.read();if(signal.aborted)return rejected("BODY_REJECTED");if(done)break;size+=value.length;if(size>1024)return rejected("BODY_REJECTED");chunks.push(value);}}
   finally{void reader.cancel().catch(()=>{});reader.releaseLock();}
   const input=new Uint8Array(size);let offset=0;for(const c of chunks){input.set(c,offset);offset+=c.length;}
   const body=new TextDecoder("utf-8",{fatal:true}).decode(input);
   if(!await verifyPublisherRelay(config.relaySecret,body,token,request.headers.get("x-sharkania-relay-signature")??"",report))return deny();
   const command:unknown=JSON.parse(body);if(!publisherCommand(command)||!config.enabled())return rejected("COMMAND");
   const result=await resolve(command,token,signal,command.contextual===true&&command.action==="page"&&command.path==="/"?report:()=>{});
   return !config.enabled()||command.contextual===true&&config.contextualEnabled?.()!==true||signal.aborted?rejected("EXPIRED"):result;
  }catch{return rejected("HANDLER_EXCEPTION");}finally{clearTimeout(timer);controller.abort();}
 };
 async function resolve(c:PublisherCommand,token:string,signal:AbortSignal,report:(code:EdgeDiagnosticCode)=>void):Promise<Response>{
  // The JWT is not an eligibility assertion. Auth validates it on every evidence read;
  // the private consent RPC additionally checks that the session is still live.
  const contextual=c.contextual===true;
  const guestWrite=contextual&&(c.action==="event"||c.action==="grant"||c.action==="withdraw");
  if(contextual&&config.contextualEnabled?.()!==true){report("CONTEXTUAL_DISABLED");return deny();}
  if(contextual){
   // Hosted Edge may inject a modern publishable key. Pin the exact legacy relay JWT
   // independently, without logging or storing the raw public credential in source.
   const pin=config.contextualAnonSha256;
   const matches=pin===undefined?token===config.anonKey:
    /^[a-f0-9]{64}$/.test(pin)&&Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(token))),b=>b.toString(16).padStart(2,"0")).join("")===pin;
   if(!matches){report("ANON_MISMATCH");return deny();}
  }
  if(guestWrite&&config.guestMeasurementEnabled?.()!==true){report("GUEST_WRITE_DISABLED");return deny();}
  const identity=contextual?null:claims(token);if(!contextual&&!identity)return deny();
  const issued=Date.now(),end=Math.min(issued+14000,identity?.expiresAt??Infinity,c.issued+15000);
  const current=()=>config.enabled()&&(!contextual||config.contextualEnabled?.()===true)&&(!guestWrite||config.guestMeasurementEnabled?.()===true)&&!signal.aborted&&Date.now()>=issued&&Date.now()<end;
  const api=(path:string,key:string,bearer:string,init:RequestInit={},parent?:AbortSignal)=>{
   if(!current())throw Error("closed");
   // Modern server API keys are not JWTs; use apikey only for service calls.
   const serviceHeader=key===bearer&&key.startsWith("sb_secret_")?{}:{authorization:"Bearer "+bearer};
   return transport(config.url+path,{...init,headers:{apikey:key,...serviceHeader,...init.headers},
    signal:parent?AbortSignal.any([signal,parent,AbortSignal.timeout(3000)]):AbortSignal.any([signal,AbortSignal.timeout(3000)]),redirect:"error",cache:"no-store"});
  };
  const rpc=async(name:string,args:Record<string,unknown>,parent?:AbortSignal)=>{
   if(!RPC.has(name))return {data:null,error:true};
   try{
    const res=await api("/rest/v1/rpc/"+name,config.serviceKey,config.serviceKey,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(args)},parent);
    const data=await json(res,1048576,parent??signal);
    if(name==="marketing_read_publisher_snapshot"){
     if(!res.ok)report("SNAPSHOT_HTTP");
     else if(!record(data)||!Array.isArray(data.assignments)||!data.assignments.length)report("SNAPSHOT_EMPTY");
    }
    return {data,error:!res.ok};
   }catch(error){if(name==="marketing_read_publisher_snapshot")report("SNAPSHOT_EXCEPTION");throw error;}
  };
  if(c.action==="withdraw"){
   if(!guestWrite||!current())return deny();
   const {data,error}=await rpc("marketing_withdraw_guest_measurement",{p_capability:c.capability},signal);
   return !error&&data===true&&current()?new Response('{"accepted":true}',{headers:{...headers,"content-type":"application/json"}}):deny();
  }
  const consent=createPersistedConsentReader(rpc),handle={};let requestMeasurement=false,displayGeneration:string|undefined;
  const source={now,read:async(h:typeof handle,parent:AbortSignal):Promise<EvidenceBundle|null>=>{
   if(h!==handle||!current()||!identity)return null;
   const auth=await api("/auth/v1/user",config.anonKey,token,{},parent);
   const user=await json(auth,65536,parent);
   if(!record(user)||user.id!==identity.userId||user.is_anonymous===true)return null;
   const display=await consent(identity,"commercial_display",parent);
   if(!display||!current())return null;
   const measurement=requestMeasurement?await consent(identity,"commercial_measurement",parent):null;
   const bound={sessionId:identity.sessionId,issuedAt:new Date(issued).toISOString(),expiresAt:new Date(end).toISOString(),revokedAt:null};
   return {session:{...bound,issuer:"sharkania-auth",active:true},ageDeclaration:{...bound,issuer:"sharkania-publisher-declaration",threshold:18},
    location:{...bound,issuer:"sharkania-cloudflare-location",countryCode:c.country,networkRisk:"unknown"},display,...(measurement?{measurement}:{})};
  }};
  const evidence=createAudienceEvidenceReader(source,{territories:[{countryCode:c.country,scope:"location_only",minAge:18,acceptPublisherDeclaration:true,acceptUnknownNetworkRisk:true}],
   sessionIssuers:["sharkania-auth"],ageIssuers:[],declarationIssuers:["sharkania-publisher-declaration"],locationIssuers:["sharkania-cloudflare-location"],residenceIssuers:[],
   consentIssuers:["sharkania-consent-v2"],displayVersion:CONSENT_NOTICES.commercial_display.version,measurementVersion:CONSENT_NOTICES.commercial_measurement.version,requireConsentGeneration:true});
  const snapshot=createIsolatedSnapshotReader(rpc,"https://sharkania.com"),proof=createIsolatedAssetProofReader(rpc);
  const providers={now,readAudience:async(h:typeof handle,parent?:AbortSignal)=>{
    if(contextual)return h===handle&&current()?{countryCode:c.country,verifiedAgeThreshold:null,declaredAgeThreshold:18 as const,networkRisk:"unknown" as const,validUntil:new Date(end).toISOString()}:null;
    const a=await evidence.readAudience(h,parent);
    if(!a||displayGeneration!==undefined&&displayGeneration!==a.consentGeneration)return null;
    displayGeneration=a.consentGeneration;return a;
   },readContent:async(path:string,parent?:AbortSignal):Promise<ContentContext|null>=>{
    const {data,error}=await rpc("marketing_read_publisher_content",{p_path:path},parent);
    if(error||!record(data)||data.path!==path||data.family!=="article"||typeof data.contentId!=="string"||!UUID.test(data.contentId)||!record(data.sponsorship)||!(data.articleLength==="short"||data.articleLength==="long"))return null;
    const s=data.sponsorship;
    const sponsorship=s.kind==="none"?{kind:"none" as const}:s.kind==="exclusive"&&typeof s.partnerId==="string"&&UUID.test(s.partnerId)&&typeof s.partnerSlug==="string"&&/^[a-z0-9-]{1,80}$/.test(s.partnerSlug)?{kind:"exclusive" as const,partnerId:s.partnerId,partnerSlug:s.partnerSlug}:null;
    return sponsorship?{path,family:"article",contentId:data.contentId,articleLength:data.articleLength,sponsorship,validUntil:new Date(end).toISOString()}:null;
   },readSnapshot:(scope:Parameters<typeof snapshot>[0],parent?:AbortSignal)=>snapshot({...scope,locationOnly:true},parent)};
  const mode={mode:"publisher" as const,get enabled(){return current();},emergencyOff:false,approvedAssetHosts:["sharkania.com"]};
  const page=createBoundedEvidenceProjection(mode,providers);
  const asset=createBoundedEvidenceAssetGate(mode,{...providers,readProof:(scope,id,parent)=>proof({...scope,locationOnly:true},id,parent),
   downloadPrivate:async(p:AssetProof,parent?:AbortSignal)=>{
    if(p.mime!=="image/png")return null;
    const res=await api("/storage/v1/object/authenticated/marketing-v2-drafts/"+p.path,config.serviceKey,config.serviceKey,{},parent);
    return res.headers.get("content-type")?.split(";")[0]?.trim()==="image/png"?bounded(res,p.bytes,parent??signal):null;
   }});
  if(c.action==="asset"&&c.creative){
   const result=await asset(c.path,c.device,handle,c.creative,signal);
   if(!result||result.mime!=="image/png"||!current())return deny();
   // The private asset gate has already downloaded, verified and reauthorized these exact bytes.
   // A browser digest is only a transfer hint, never evidence of eligibility.
   if(c.assetSha256){
    const digest=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new Uint8Array(result.bytes).buffer)),b=>b.toString(16).padStart(2,"0")).join("");
    if(!current())return deny();
    if(digest===c.assetSha256)return new Response(null,{status:204,headers:{...headers,"x-sharkania-asset-sha256":digest}});
   }
   return new Response(new Uint8Array(result.bytes).buffer,{headers:{...headers,"content-type":"image/png"}});
  }
  if(c.action!=="page"&&c.action!=="event"&&c.action!=="grant")return deny();
  const result=await page(c.path,c.device,handle,signal);
  if(!current()||!result.pieces.length||!result.validUntil){report(!current()?"EXPIRED":"PROJECTION_EMPTY");return deny();}
  const projectionEnd=Date.parse(result.validUntil);
  const meta=(p:PublicPiece)=>{
   if(!p.telemetry||!p.editorial)return null;
   const family=c.path==="/"?"home":c.path==="/promociones"?"promotion_directory":"article";
   return {campaignId:p.campaignId,creativeId:p.creativeId,campaignRevision:p.telemetry.campaignRevision,creativeRevision:p.telemetry.creativeRevision,
    partner:p.telemetry.partner,placement:p.placement,family,device:c.device,destinationUrl:p.destinationUrl,sourceUrl:p.sourceUrl,affiliateHost:new URL(p.destinationUrl).hostname,termsHost:new URL(p.sourceUrl).hostname};
  };
  if(guestWrite&&(c.action==="grant"||c.action==="event")){
   const chosen=result.pieces.filter(p=>p.creativeId===c.creative);
   const p_meta=chosen.length===1&&chosen[0]?meta(chosen[0]):null;
   if(!p_meta||!current()||Date.now()>=projectionEnd)return deny();
   const base={p_country:c.country,p_path:c.path,p_meta};
   if(c.action==="grant"){
    if(c.version!==GUEST_MEASUREMENT_NOTICE.version||c.noticeSha256!==GUEST_MEASUREMENT_NOTICE.sha256)return deny();
    const {data,error}=await rpc("marketing_issue_guest_measurement",{...base,p_scope:c.scope,p_version:c.version,p_notice_sha256:c.noticeSha256},signal);
    if(error||!current()||!record(data)||typeof data.capability!=="string"||!UUID.test(data.capability)||typeof data.expiresAt!=="string"||!Number.isFinite(Date.parse(data.expiresAt))||Date.parse(data.expiresAt)<=Date.now()||Date.parse(data.expiresAt)>Date.now()+300000)return deny();
    return new Response(JSON.stringify({capability:data.capability,expiresAt:data.expiresAt}),{headers:{...headers,"content-type":"application/json"}});
   }
   const {data,error}=await rpc("marketing_record_guest_measurement",{...base,p_capability:c.capability,p_event:c.event},signal);
   return !error&&data===true&&current()?new Response('{"accepted":true}',{headers:{...headers,"content-type":"application/json"}}):deny();
  }
  requestMeasurement=!contextual&&c.measurementAllowed;
  const measured=requestMeasurement?await evidence.readMeasurement(handle,signal):null;
  const eligible=measured&&measured.displayGeneration===displayGeneration&&UUID.test(measured.displayGeneration??"")&&UUID.test(measured.measurementGeneration??"")&&current()&&Date.now()<projectionEnd;
  const args=(p:PublicPiece)=>{
   const p_meta=meta(p);if(!identity||!eligible||!measured||!p_meta)return null;
   return {p_subject:identity.userId,p_session:identity.sessionId,p_display:measured.displayGeneration,p_measurement:measured.measurementGeneration,p_country:c.country,p_path:c.path,p_meta};
  };
  if(c.action==="event"){
   const chosen=result.pieces.filter(p=>p.creativeId===c.creative);
   if(chosen.length!==1||!chosen[0])return deny();
   const a=args(chosen[0]);if(!a||!current())return deny();
   const {data,error}=await rpc("marketing_record_publisher_measurement",{...a,p_capability:c.capability,p_event:c.event},signal);
   if(error||data!==true||!current())return deny();
   return new Response('{"accepted":true}',{headers:{...headers,"content-type":"application/json"}});
  }
  const scope=crypto.randomUUID();
  const pieces=[];
  for(const p of result.pieces){
   let measurement:{capability:string;expiresAt:string}|undefined;
   const a=args(p);
   if(a&&measured&&current()){
    try{
     // The fresh projection/evidence gates issue only now; SQL independently bounds the capability by live consent/session and 5 minutes.
     const deadline=Math.min(Date.now()+300000,identity?.expiresAt??0);
     const {data,error}=await rpc("marketing_issue_publisher_measurement",{...a,p_scope:scope,p_deadline:new Date(deadline).toISOString()},signal);
     if(!error&&record(data)&&typeof data.capability==="string"&&UUID.test(data.capability)&&typeof data.expiresAt==="string"&&Date.parse(data.expiresAt)>Date.now()&&Date.parse(data.expiresAt)<=deadline)
      measurement={capability:data.capability,expiresAt:data.expiresAt};
    }catch{/* Measurement is optional; display remains independent. */}
   }
   pieces.push({placement:p.placement,campaignId:p.campaignId,partnerId:p.partnerId,creativeId:p.creativeId,title:p.title,disclosure:p.disclosure,
    commercial:{destinationUrl:p.destinationUrl,sourceUrl:p.sourceUrl,...p.editorial},...(measurement?{measurement}:{}),image:{width:p.image.width,height:p.image.height,alt:p.image.alt}});
  }
  requestMeasurement=false;
  if(!current()||Date.now()>=projectionEnd||!await providers.readAudience(handle,signal)||!current()||Date.now()>=projectionEnd)return deny();
  return new Response(JSON.stringify({pieces,validUntil:result.validUntil,legacyFallback:false}),{headers:{...headers,"content-type":"application/json"}});
 }
}
