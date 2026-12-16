import type {Device,PlacementKey} from "./core";
import {PLACEMENTS,MARKETING_V2_DIRECTORY_CARD_LIMIT} from "./core";
import {classifyMarketingPath} from "./page-routes";
import type {EventName} from "./analytics";
import type {PageProjection,PublicPiece} from "./page-projection";

/** Isolated preview consumes only the protected HTTP DTO. No active links or telemetry. */
export type PreviewPiece=Omit<PublicPiece,"sourceUrl"|"destinationUrl"|"telemetry"|"editorial">&{commercial?:{destinationUrl:string;sourceUrl:string;description:string;customText:string;customCode:string};measurement?:{capability:string;expiresAt:string}};
export type GuestPermission={capability:string;expiresAt:string;deadline:number};
export type PreviewProjection=Omit<PageProjection,"pieces">&{pieces:readonly PreviewPiece[]};
const CACHE="private, no-store, max-age=0";
const BASE="https://sharkania.com/api/marketing-v2/";
const ID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const JWT=/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const empty=():PreviewProjection=>({pieces:[],validUntil:null,cacheControl:CACHE,legacyFallback:false});
const record=(x:unknown):x is Record<string,unknown>=>x!==null&&typeof x==="object"&&!Array.isArray(x);
const keys=(x:Record<string,unknown>,expected:string[])=>Object.keys(x).length===expected.length&&expected.every(k=>Object.prototype.hasOwnProperty.call(x,k));
const text=(v:unknown,n:number):v is string=>typeof v==="string"&&!!v.trim()&&v.length<=n;
const id=(v:unknown):v is string=>typeof v==="string"&&ID.test(v);
const url=(route:string,path:string,device:Device)=>BASE+route+"?"+new URLSearchParams({path,device});
const scope=(path:string,device:Device)=>["desktop","mobile"].includes(device)&&classifyMarketingPath(path).placements.length>0;
const mime=(r:Response)=>r.headers.get("content-type")?.split(";")[0]?.trim();
async function bounded(r:Response,max:number,signal:AbortSignal):Promise<Uint8Array|null>{
 if(!r.body||signal.aborted)return null;
 const reader=r.body.getReader(),chunks:Uint8Array[]=[];let size=0;
 try{
  for(;;){const {done,value}=await reader.read();if(signal.aborted)return null;if(done)break;
   size+=value.byteLength;if(size>max)return null;chunks.push(value);}
  const bytes=new Uint8Array(size);let offset=0;
  for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
  return size?bytes:null;
 }finally{void reader.cancel().catch(()=>{});reader.releaseLock();}
}
function parse(value:unknown,path:string,device:Device,publisher:boolean):PreviewProjection{
 if(!record(value)||!keys(value,["pieces","validUntil","cacheControl","legacyFallback"])||
 value.cacheControl!==CACHE||value.legacyFallback!==false||typeof value.validUntil!=="string"||
 !Array.isArray(value.pieces))return empty();
 const now=Date.now(),end=Date.parse(value.validUntil);
 if(!Number.isFinite(end)||end<=now||end>now+15000)return empty();
 const route=classifyMarketingPath(path),directory=route.family==="promotion_directory";
 const cap=directory?MARKETING_V2_DIRECTORY_CARD_LIMIT:route.family==="home"||route.family==="article"?2:1;
 if(value.pieces.length<1||value.pieces.length>cap)return empty();
 const pieces:PreviewPiece[]=[],creativeIds=new Set<string>(),partners=new Set<string>(),campaigns=new Set<string>(),placements=new Set<string>();
 for(const p of value.pieces){
  if(!record(p)||!keys(p,["placement","campaignId","partnerId","creativeId","title","disclosure","image",...(publisher?["commercial",...(Object.prototype.hasOwnProperty.call(p,"measurement")?["measurement"]:[])]:[])])||
   typeof p.placement!=="string"||!route.placements.includes(p.placement as PlacementKey)||
   !id(p.campaignId)||!id(p.partnerId)||!id(p.creativeId)||creativeIds.has(p.creativeId)||
   !text(p.title,300)||!text(p.disclosure,1000)||!record(p.image)||!keys(p.image,["src","width","height","alt"])||
   !text(p.image.alt,500))return empty();
  const placement=p.placement as PlacementKey,rule=PLACEMENTS[placement];
  if(rule.desktopOnly&&device!=="desktop"||!directory&&placements.has(placement)||
     directory&&(partners.has(p.partnerId)||campaigns.has(p.campaignId)))return empty();
  // The server owns exact format validation. The client bounds dimensions and never
  // accepts arbitrary image URLs; it does not make an eligibility decision.
  const {width,height}=p.image;
  if(typeof width!=="number"||typeof height!=="number"||!Number.isInteger(width)||!Number.isInteger(height)||
     width<1||width>970||height<1||height>405)return empty();
  const src=new URL(url("asset/"+p.creativeId,path,device));
  if(p.image.src!==src.pathname+src.search)return empty();
  let commercial:PreviewPiece["commercial"];
  if(publisher){
   const c=p.commercial;
   const https=(v:unknown):v is string=>{try{if(typeof v!=="string"||v.length>2000||!/^https:\/\//.test(v)||/[\s\\]/.test(v))return false;const u=new URL(v);return u.protocol==="https:"&&!u.username&&!u.password&&!u.port;}catch{return false;}};
   if(!record(c)||!keys(c,["destinationUrl","sourceUrl","description","customText","customCode"])||!https(c.destinationUrl)||!https(c.sourceUrl)||typeof c.description!=="string"||c.description.length>4000||typeof c.customText!=="string"||c.customText.length>500||typeof c.customCode!=="string"||c.customCode.length>120)return empty();
   commercial={destinationUrl:c.destinationUrl,sourceUrl:c.sourceUrl,description:c.description,customText:c.customText,customCode:c.customCode};
  }
  let measurement:PreviewPiece["measurement"];
  if(publisher&&Object.prototype.hasOwnProperty.call(p,"measurement")){
   const m=p.measurement;
   if(!record(m)||!keys(m,["capability","expiresAt"])||!id(m.capability)||typeof m.expiresAt!=="string"||!Number.isFinite(Date.parse(m.expiresAt))||Date.parse(m.expiresAt)>now+300000)return empty();
   if(Date.parse(m.expiresAt)>now)measurement={capability:m.capability,expiresAt:m.expiresAt};
  }
  creativeIds.add(p.creativeId);partners.add(p.partnerId);campaigns.add(p.campaignId);placements.add(placement);
  pieces.push({placement,campaignId:p.campaignId,partnerId:p.partnerId,creativeId:p.creativeId,title:p.title,disclosure:p.disclosure,...(commercial?{commercial}:{}),...(measurement?{measurement}:{}),
    image:{src:src.pathname+src.search,width,height,alt:p.image.alt}});
 }
 return {pieces,validUntil:value.validUntil,cacheControl:CACHE,legacyFallback:false};
}
/** Explicit injected transport only. No default fetch, runtime flag, token storage, or production mount. */
export function createIsolatedProtectedPreviewClient(transport:(request:Request)=>Promise<Response>,getToken:()=>string|null,getDeclaration?:()=>boolean,publisher=false,contextual=false,guestMeasurement=false){
 let selection:{key:string;guest:boolean}|null=null;
 const selectionKey=(path:string,device:Device)=>path+"|"+device;
 const request=async(route:string,path:string,device:Device,signal:AbortSignal,body?:string,guest=false,extra:Record<string,string>={})=>{
  if(signal.aborted||!scope(path,device))return null;
  const token=guest?null:getToken();
  if(guest?(!publisher||!contextual||body!==undefined&&!guestMeasurement||getDeclaration?.()!==true):(!token||token.length>8185||!JWT.test(token)))return null;
  const r=await transport(new Request(url(route,path,device),{method:body?"POST":"GET",headers:{...(guest?{"x-sharkania-contextual":"1"}:{Authorization:"Bearer "+token}),...(getDeclaration?.()===true?{"x-sharkania-age-declaration":"18"}:{}),...(body?{"Content-Type":"application/json"}:{}),...extra},...(body?{body}:{}),
    cache:"no-store",redirect:"error",credentials:"omit",signal}));
  if(signal.aborted||!r.ok||r.redirected||r.headers.get("cache-control")!==CACHE||
     r.headers.get("cross-origin-resource-policy")!=="same-origin")return null;
  return r;
 };
 const readPage=async(path:string,device:Device,signal:AbortSignal,guest:boolean,renew=false):Promise<PreviewProjection>=>{
  try{const r=await request("page",path,device,signal,undefined,guest,renew&&publisher?{"x-sharkania-renewal":"1"}:{});if(!r||mime(r)!=="application/json")return empty();
   const bytes=await bounded(r,65536,signal);if(!bytes||signal.aborted)return empty();
   const raw=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
   if((guest||renew)&&Array.isArray(raw?.pieces)&&raw.pieces.some((p:unknown)=>record(p)&&Object.prototype.hasOwnProperty.call(p,"measurement")))return empty();
   return parse(raw,path,device,publisher);
  }catch{return empty();}
 };
 const project=async(path:string,device:Device,signal:AbortSignal,renew=false):Promise<PreviewProjection>=>{
  let guest=contextual&&(!getToken()||renew&&selection?.key===selectionKey(path,device)&&selection.guest);
  let result=await readPage(path,device,signal,guest,renew);
  if(!guest&&contextual&&!result.pieces.length&&!signal.aborted){guest=true;result=await readPage(path,device,signal,true,renew);}
  if(!signal.aborted)selection={key:selectionKey(path,device),guest};
  return result;
 };
 const guestWrite=async(path:string,device:Device,creativeId:string,body:Record<string,unknown>,signal:AbortSignal,withdraw=false,grant=false)=>{
  if(!guestMeasurement||getToken()||!id(creativeId)||!withdraw&&(selection?.key!==selectionKey(path,device)||!selection.guest))return null;
  try{const r=await request("event/"+creativeId,path,device,signal,JSON.stringify(body),true);if(!r||mime(r)!=="application/json")return null;
   const bytes=await bounded(r,256,signal);if(!bytes||signal.aborted)return null;
   const value=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
   return grant?{value,serverTime:r.headers.get("x-sharkania-grant-time")}:value;
  }catch{return null;}
 };
 return {
  async grantGuest(path:string,device:Device,creativeId:string,scopeId:string,version:string,noticeSha256:string,signal:AbortSignal){
   if(!id(scopeId)||!/^[a-z0-9-]{1,80}$/.test(version)||!/^[a-f0-9]{64}$/.test(noticeSha256))return null;
   const started=performance.now();
   const response=await guestWrite(path,device,creativeId,{action:"grant",scope:scopeId,version,noticeSha256},signal,false,true);
   const received=performance.now(),r=response?.value,serverTime=response?.serverTime;
   if(signal.aborted||!record(r)||!keys(r,["capability","expiresAt"])||!id(r.capability)||typeof r.expiresAt!=="string"||
      typeof serverTime!=="string"||!/^[1-9][0-9]{12}$/.test(serverTime))return null;
   const remaining=Date.parse(r.expiresAt)-Number(serverTime);
   // Charge the entire round trip and parsing time against the server's remaining
   // lifetime. Never use the browser wall clock to extend a guest authorization.
   const deadline=started+remaining;
   if(!Number.isFinite(started)||!Number.isFinite(received)||received<started||!Number.isFinite(remaining)||remaining<=0||remaining>300000||deadline<=received)return null;
   return {capability:r.capability,expiresAt:r.expiresAt,deadline} satisfies GuestPermission;
  },
  async recordGuest(path:string,device:Device,creativeId:string,capability:string,event:EventName,signal:AbortSignal){
   if(!id(capability)||!["partner_promotion_impression","partner_promotion_click","partner_promotion_terms_click"].includes(event))return false;
   return (await guestWrite(path,device,creativeId,{capability,event},signal))?.accepted===true;
  },
  async withdrawGuest(path:string,device:Device,creativeId:string,capability:string,signal:AbortSignal){
   if(!id(capability))return false;
   return (await guestWrite(path,device,creativeId,{action:"withdraw",capability},signal,true))?.accepted===true;
  },
  loadPage:(path:string,device:Device,signal:AbortSignal)=>project(path,device,signal),
  // A renewal extends display through fresh eligibility checks only; never issues another measurement admission.
  renewPage:(path:string,device:Device,signal:AbortSignal)=>contextual?project(path,device,signal,true):Promise.resolve(empty()),
  async recordEvent(path:string,device:Device,creativeId:string,capability:string,event:EventName,signal:AbortSignal):Promise<boolean>{
   try{if(!publisher||contextual&&(selection?.key!==selectionKey(path,device)||selection.guest)||!id(creativeId)||!id(capability)||!["partner_promotion_impression","partner_promotion_click","partner_promotion_terms_click"].includes(event))return false;
    const r=await request("event/"+creativeId,path,device,signal,JSON.stringify({capability,event}));if(!r||mime(r)!=="application/json")return false;
    const bytes=await bounded(r,128,signal);return !!bytes&&!signal.aborted&&JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes))?.accepted===true;
   }catch{return false;}
  },
  async loadAsset(path:string,device:Device,creativeId:string,signal:AbortSignal,prior?:Blob):Promise<Blob|null>{
   try{if(!id(creativeId))return null;
    const digest=publisher&&prior?.type==="image/png"&&prior.size>0&&prior.size<=2097152?Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",await prior.arrayBuffer())),b=>b.toString(16).padStart(2,"0")).join(""):null;
    const r=await request("asset/"+creativeId,path,device,signal,undefined,contextual&&selection?.key===selectionKey(path,device)&&selection.guest===true,digest?{"x-sharkania-asset-sha256":digest}:{});
    if(r?.status===204){
     if(!digest||!prior||r.headers.get("x-sharkania-asset-sha256")!==digest)return null;
     // Fetch implementations may expose an empty ReadableStream rather than null
     // for an actual HTTP 204. Verify absence of bytes, not its object identity.
     if(r.body){
      const reader=r.body.getReader();let empty=false;
      try{for(let i=0;i<4;i++){const {done,value}=await reader.read();if(signal.aborted)return null;if(done){empty=true;break;}if(value.byteLength!==0)return null;}}
      finally{void reader.cancel().catch(()=>{});reader.releaseLock();}
      if(!empty)return null;
     }
     return signal.aborted?null:prior;
    }
    if(!r||r.status!==200||mime(r)!=="image/png")return null;const bytes=await bounded(r,2097152,signal);
    return bytes&&!signal.aborted?new Blob([new Uint8Array(bytes).buffer],{type:"image/png"}):null;
   }catch{return null;}
  },
 };
}
