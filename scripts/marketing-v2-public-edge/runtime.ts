import {PUBLISHER_ORIGIN,PUBLISHER_EDGE_PATH,publisherCommand,publisherToken,verifyPublisherRelay} from "../../src/lib/marketing-v2/publisher-relay-protocol.ts";
import type {PublisherCommand} from "../../src/lib/marketing-v2/publisher-relay-protocol.ts";
import {createAudienceEvidenceReader} from "../../src/lib/marketing-v2/audience-evidence.ts";
import type {EvidenceBundle} from "../../src/lib/marketing-v2/audience-evidence.ts";
import {createPersistedConsentReader} from "../../src/lib/marketing-v2/persisted-consent.ts";
import {createIsolatedSnapshotReader} from "../../src/lib/marketing-v2/page-snapshot-reader.ts";
import {createIsolatedAssetProofReader} from "../../src/lib/marketing-v2/page-asset-gate.ts";
import {createBoundedEvidenceProjection,createBoundedEvidenceAssetGate} from "../../src/lib/marketing-v2/evidence-bound-io.ts";
import type {ContentContext} from "../../src/lib/marketing-v2/page-projection.ts";
import type {AssetProof} from "../../src/lib/marketing-v2/page-asset-gate.ts";
import {CONSENT_NOTICES} from "../../src/lib/marketing-v2/consent-client.ts";
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const headers={"cache-control":"private, no-store, max-age=0","x-content-type-options":"nosniff","x-robots-tag":"noindex, nofollow"};
const deny=()=>new Response('{"error":"not_available"}',{status:404,headers:{...headers,"content-type":"application/json"}});
const record=(v:unknown):v is Record<string,unknown>=>typeof v==="object"&&v!==null&&!Array.isArray(v);
const now=()=>new Date().toISOString();
type Config={url:string;anonKey:string;serviceKey:string;relaySecret:string;enabled:()=>boolean};
const RPC=new Set(["marketing_read_consent","marketing_read_publisher_content","marketing_read_publisher_snapshot","marketing_read_declared_asset_proof"]);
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
 return async(request:Request):Promise<Response>=>{
  if(!config.enabled()||config.url!==PUBLISHER_ORIGIN||!config.anonKey||!config.serviceKey||!/^[a-f0-9]{64}$/.test(config.relaySecret))return deny();
  const target=new URL(request.url);
  if(request.method!=="POST"||![PUBLISHER_EDGE_PATH,"/marketing-v2-public"].includes(target.pathname)||target.search||request.headers.get("content-type")!=="application/json")return deny();
  const auth=request.headers.get("authorization")??"",token=auth.startsWith("Bearer ")?auth.slice(7):"";
  if(!publisherToken(token))return deny();
  const controller=new AbortController(),signal=AbortSignal.any([controller.signal,request.signal]);
  const timer=setTimeout(()=>controller.abort(),14000);
  try{
   const reader=request.body?.getReader();if(!reader)return deny();
   const chunks:Uint8Array[]=[];let size=0;
   try{for(;;){const {done,value}=await reader.read();if(signal.aborted)return deny();if(done)break;size+=value.length;if(size>1024)return deny();chunks.push(value);}}
   finally{void reader.cancel().catch(()=>{});reader.releaseLock();}
   const input=new Uint8Array(size);let offset=0;for(const c of chunks){input.set(c,offset);offset+=c.length;}
   const body=new TextDecoder("utf-8",{fatal:true}).decode(input);
   if(!await verifyPublisherRelay(config.relaySecret,body,token,request.headers.get("x-sharkania-relay-signature")??""))return deny();
   const command:unknown=JSON.parse(body);if(!publisherCommand(command)||!config.enabled())return deny();
   const result=await resolve(command,token,signal);
   return !config.enabled()||signal.aborted?deny():result;
  }catch{return deny();}finally{clearTimeout(timer);controller.abort();}
 };
 async function resolve(c:PublisherCommand,token:string,signal:AbortSignal):Promise<Response>{
  // The JWT is not an eligibility assertion. Auth validates it on every evidence read;
  // the private consent RPC additionally checks that the session is still live.
  const identity=claims(token);if(!identity)return deny();
  const issued=Date.now(),end=Math.min(issued+14000,identity.expiresAt,c.issued+15000);
  const current=()=>config.enabled()&&!signal.aborted&&Date.now()>=issued&&Date.now()<end;
  const api=(path:string,key:string,bearer:string,init:RequestInit={},parent?:AbortSignal)=>{
   if(!current())throw Error("closed");
   return transport(config.url+path,{...init,headers:{apikey:key,authorization:"Bearer "+bearer,...init.headers},
    signal:parent?AbortSignal.any([signal,parent,AbortSignal.timeout(3000)]):AbortSignal.any([signal,AbortSignal.timeout(3000)]),redirect:"error",cache:"no-store"});
  };
  const rpc=async(name:string,args:Record<string,unknown>,parent?:AbortSignal)=>{
   if(!RPC.has(name))return {data:null,error:true};
   const res=await api("/rest/v1/rpc/"+name,config.serviceKey,config.serviceKey,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(args)},parent);
   return {data:await json(res,1048576,parent??signal),error:!res.ok};
  };
  const consent=createPersistedConsentReader(rpc),handle={};
  const source={now,read:async(h:typeof handle,parent:AbortSignal):Promise<EvidenceBundle|null>=>{
   if(h!==handle||!current())return null;
   const auth=await api("/auth/v1/user",config.anonKey,token,{},parent);
   const user=await json(auth,65536,parent);
   if(!record(user)||user.id!==identity.userId||user.is_anonymous===true)return null;
   const display=await consent(identity,"commercial_display",parent);
   if(!display||!current())return null;
   const bound={sessionId:identity.sessionId,issuedAt:new Date(issued).toISOString(),expiresAt:new Date(end).toISOString(),revokedAt:null};
   return {session:{...bound,issuer:"sharkania-auth",active:true},ageDeclaration:{...bound,issuer:"sharkania-publisher-declaration",threshold:18},
    location:{...bound,issuer:"sharkania-cloudflare-location",countryCode:c.country,networkRisk:"unknown"},display};
  }};
  const evidence=createAudienceEvidenceReader(source,{territories:[{countryCode:c.country,scope:"location_only",minAge:18,acceptPublisherDeclaration:true,acceptUnknownNetworkRisk:true}],
   sessionIssuers:["sharkania-auth"],ageIssuers:[],declarationIssuers:["sharkania-publisher-declaration"],locationIssuers:["sharkania-cloudflare-location"],residenceIssuers:[],
   consentIssuers:["sharkania-consent-v2"],displayVersion:CONSENT_NOTICES.commercial_display.version,measurementVersion:CONSENT_NOTICES.commercial_measurement.version,requireConsentGeneration:true});
  const snapshot=createIsolatedSnapshotReader(rpc,"https://sharkania.com"),proof=createIsolatedAssetProofReader(rpc);
  const providers={now,readAudience:evidence.readAudience,readContent:async(path:string,parent?:AbortSignal):Promise<ContentContext|null>=>{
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
   return new Response(new Uint8Array(result.bytes).buffer,{headers:{...headers,"content-type":"image/png"}});
  }
  if(c.action!=="page")return deny();
  const result=await page(c.path,c.device,handle,signal);
  if(!current()||!result.pieces.length||!result.validUntil)return deny();
  // Only validated per-piece editorial metadata and destinations; never raw evidence.
  const pieces=result.pieces.map(p=>({placement:p.placement,campaignId:p.campaignId,partnerId:p.partnerId,creativeId:p.creativeId,title:p.title,disclosure:p.disclosure,commercial:{destinationUrl:p.destinationUrl,sourceUrl:p.sourceUrl,...p.editorial},image:{width:p.image.width,height:p.image.height,alt:p.image.alt}}));
  return new Response(JSON.stringify({pieces,validUntil:result.validUntil,legacyFallback:false}),{headers:{...headers,"content-type":"application/json"}});
 }
}
