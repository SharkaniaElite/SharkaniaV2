import {PUBLISHER_EDGE_PATH,PUBLISHER_ORIGIN,publisherCommand,publisherCountry,publisherToken,signPublisherRelay} from "../../../src/lib/marketing-v2/publisher-relay-protocol";
import type {PublisherEvent} from "../../../src/lib/marketing-v2/publisher-relay-protocol";
type Env={MARKETING_V2_GUEST_MEASUREMENT_ENABLED?:string;MARKETING_V2_CONTEXTUAL_ENABLED?:string;MARKETING_V2_PUBLIC_ENABLED?:string;MARKETING_V2_PUBLIC_RELAY_SECRET_HEX?:string;SUPABASE_URL?:string;SUPABASE_ANON_KEY?:string};
type EdgeRequest=Request&{cf?:{country?:unknown;botManagement?:{verifiedBot?:unknown}}};
/** Actual Pages-to-Edge adapter. All browser-shaped values are untrusted declarations.
 * Only request.cf supplies location, never HTTP headers. No service_role or owner credential.
 * A separate deployment/configuration authorization is required; OFF by default.
 */
export function createPublisherRelay(request:EdgeRequest,env:Env,transport:typeof fetch=fetch){
 const country=request.cf?.country,secret=env.MARKETING_V2_PUBLIC_RELAY_SECRET_HEX??"",apiKey=env.SUPABASE_ANON_KEY??"";
 const contextual=request.headers.get("x-sharkania-contextual")==="1";
 const enabled=()=>env.MARKETING_V2_PUBLIC_ENABLED==="true"&&(!contextual||env.MARKETING_V2_CONTEXTUAL_ENABLED==="true"&&publisherToken(apiKey)&&!request.headers.has("authorization"))&&env.SUPABASE_URL?.replace(/\/$/,"")===PUBLISHER_ORIGIN&&
  /^[a-f0-9]{64}$/.test(secret)&&apiKey.length>0&&apiKey.length<=8192;
 if(!enabled()||!publisherCountry(country)||request.headers.get("x-sharkania-age-declaration")!=="18")return undefined;
 const ua=request.headers.get("user-agent")??"";
 // Only exclude positively observed automation indicators; this is not verified human identity.
 const renewal=request.headers.get("x-sharkania-renewal")==="1";
 const guestMeasurement=contextual&&env.MARKETING_V2_GUEST_MEASUREMENT_ENABLED==="true";
 const humanSignal=ua.length>0&&ua.length<=512&&!/bot|crawl|spider|headless|phantomjs|curl|wget|python-requests/i.test(ua)&&request.cf?.botManagement?.verifiedBot!==true;
 const send=async(action:"page"|"asset"|"event"|"grant"|"withdraw",path:string,device:"desktop"|"mobile",token:string,creative:string|null,signal:AbortSignal,event?:{capability:string;event?:PublisherEvent}|{scope:string;version:string;noticeSha256:string},assetSha256?:string)=>{
  const write=action==="event"||action==="grant"||action==="withdraw";
  if(!enabled()||signal.aborted||!publisherToken(token)||contextual&&(token!==apiKey||write&&(!guestMeasurement||action!=="withdraw"&&!humanSignal))||!contextual&&(action==="grant"||action==="withdraw"))return null;
  const measurementAllowed=contextual?write:humanSignal&&!(action==="page"&&renewal);
  const command={issued:Date.now(),country,path,device,action,creative,declaredAge:18,networkRisk:"unknown",measurementAllowed,...(contextual?{contextual:true as const}:{}),...(event??{}),...(assetSha256?{assetSha256}:{})};
  if(!publisherCommand(command))return null;
  const body=JSON.stringify(command),signature=await signPublisherRelay(secret,body,token);
  // POST is not cacheable by the default Cloudflare HTTP cache. Keep explicit request
  // and response cache controls; old Pages compatibility dates reject RequestInit.cache.
  // Manual redirect never sends relay credentials to another location. Reject all non-2xx.
  const res=await transport(PUBLISHER_ORIGIN+PUBLISHER_EDGE_PATH,{method:"POST",headers:{apikey:apiKey,Authorization:"Bearer "+token,"Content-Type":"application/json","x-sharkania-relay-signature":signature,"Cache-Control":"no-store, no-cache","Pragma":"no-cache"},body,signal,redirect:"manual"});
  if(!res.ok||res.redirected||signal.aborted||res.headers.get("cache-control")!=="private, no-store, max-age=0" )return null;
  if(res.status===204)return action==="asset"&&assetSha256&&res.headers.get("x-sharkania-asset-sha256")===assetSha256&&!res.body?{unchanged:assetSha256}:null;
  if(!res.body)return null;
  const limit=action==="asset"?2097152:65536;
  const mime=res.headers.get("content-type")?.split(";")[0]?.trim();
  if(mime!==(action==="asset"?"image/png":"application/json"))return null;
  const reader=res.body.getReader(),chunks:Uint8Array[]=[];let size=0;
  try{
   while(true){const {done,value}=await reader.read();if(signal.aborted)return null;if(done)break;size+=value.byteLength;if(size>limit)return null;chunks.push(value);}
   if(!size||signal.aborted)return null;
   const bytes=new Uint8Array(size);let off=0;for(const c of chunks){bytes.set(c,off);off+=c.length;}
   return action==="asset"?bytes:JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
  }finally{void reader.cancel().catch(()=>{});reader.releaseLock();}
 };
 return {
  mode:"publisher" as const,enabled,...(contextual?{contextual:true as const,guestMeasurement}:{}),
  // Authentication is performed by the Edge backend, not inferred here.
  resolveSession:async(token:string,signal:AbortSignal)=>enabled()&&!signal.aborted?(contextual?(token===""?apiKey:null):publisherToken(token)?token:null):null,
  page:async(path:string,device:"desktop"|"mobile",token:string,signal:AbortSignal)=>{
   const data=await send("page",path,device,token,null,signal);
   return data??{pieces:[],validUntil:null,legacyFallback:false as const};
  },
  event:async(path:string,device:"desktop"|"mobile",token:string,id:string,capability:string,event:PublisherEvent,signal:AbortSignal)=>{
   const value=await send("event",path,device,token,id,signal,{capability,event});return value?.accepted===true;
  },
  grantGuest:async(path:string,device:"desktop"|"mobile",token:string,id:string,scope:string,version:string,noticeSha256:string,signal:AbortSignal)=>send("grant",path,device,token,id,signal,{scope,version,noticeSha256}),
  withdrawGuest:async(path:string,device:"desktop"|"mobile",token:string,id:string,capability:string,signal:AbortSignal)=>{const r=await send("withdraw",path,device,token,id,signal,{capability});return r?.accepted===true;},
  asset:async(path:string,device:"desktop"|"mobile",token:string,id:string,signal:AbortSignal,digest?:string)=>{
   const result=await send("asset",path,device,token,id,signal,undefined,digest);
   return result instanceof Uint8Array?{bytes:result,mime:"image/png"}:digest&&result?.unchanged===digest?{unchanged:digest,mime:"image/png"}:null;
  }
 };
}
