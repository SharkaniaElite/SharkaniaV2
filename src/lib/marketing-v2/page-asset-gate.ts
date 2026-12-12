import {createIsolatedPageProjection} from "./page-projection";
import type {Device} from "./core";
import type {IsolatedConfig,Providers,QueryScope} from "./page-projection";
export type AssetProof={id:string;campaignId:string;path:string;sha256:string;bytes:number;mime:"image/png"|"image/jpeg"|"image/webp";revision:number};
type Rpc=(name:string,args:Record<string,unknown>,signal?:AbortSignal)=>Promise<{data:unknown;error:unknown}>;
const uuid=(x:unknown):x is string=>typeof x==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(x);
const rec=(x:unknown):x is Record<string,unknown>=>typeof x==="object"&&x!==null&&!Array.isArray(x);
const suffix:Record<AssetProof["mime"],string>={"image/png":".png","image/jpeg":".jpg","image/webp":".webp"};
function parseProof(x:unknown,id:string):AssetProof|null{
 if(!rec(x)||x.id!==id||!uuid(x.id)||!uuid(x.campaignId)||typeof x.mime!=="string"||!Object.prototype.hasOwnProperty.call(suffix,x.mime)||
   typeof x.path!=="string"||typeof x.sha256!=="string"||!/^[a-f0-9]{64}$/.test(x.sha256)||typeof x.bytes!=="number"||!Number.isInteger(x.bytes)||x.bytes<1||x.bytes>2097152||
   typeof x.revision!=="number"||!Number.isInteger(x.revision)||x.revision<1)return null;
 const mime=x.mime as AssetProof["mime"];
 if(x.path!==x.campaignId+"/"+x.id+suffix[mime])return null;
 return {id:x.id,campaignId:x.campaignId,path:x.path,sha256:x.sha256,bytes:x.bytes,mime,revision:x.revision};
}
export function createIsolatedAssetProofReader(rpc:Rpc){
 return async(scope:QueryScope,id:string,signal?:AbortSignal):Promise<AssetProof|null>=>{
  if((typeof document!=="undefined"||(typeof window!=="undefined"&&!(window===globalThis&&typeof (globalThis as {Deno?:{serve?:unknown}}).Deno?.serve==="function")))||!uuid(id))return null;
  try{
   const declared=scope.declaredAgeThreshold!==undefined;
   if(declared&&(scope.declaredAgeThreshold!==18||scope.verifiedAgeThreshold!==null)||scope.locationOnly===true&&!declared)return null;
   if(scope.networkRisk!==undefined&&scope.networkRisk!=="clear"&&scope.networkRisk!=="unknown"||scope.networkRisk==="unknown"&&!declared)return null;
   const reviewed=scope.contextPath!==undefined||scope.contextRevision!==undefined;
   if(reviewed&&(!declared||scope.locationOnly!==true||scope.placements.length!==1||
    !["tournament_info","club_info","league_info","education_end","promotion_detail"].includes(scope.placements[0]??"")||
    typeof scope.contextPath!=="string"||scope.contextPath.length>512||!/^\/[a-z0-9]+(?:-[a-z0-9]+)*(?:\/[a-z0-9]+(?:-[a-z0-9]+)*){0,2}$/.test(scope.contextPath)||
    typeof scope.contextRevision!=="number"||!Number.isInteger(scope.contextRevision)||scope.contextRevision<1||scope.contextRevision>2147483647||!uuid(scope.contentId)||scope.category!==undefined))return null;
   const {data,error}=await (reviewed?rpc("marketing_read_reviewed_publisher_proof",{p_country:scope.countryCode,p_declared_age:18,p_device:scope.device,p_path:scope.contextPath,p_placement:scope.placements[0],p_context_revision:scope.contextRevision,p_creative:id},signal):rpc(declared?"marketing_read_declared_asset_proof":"marketing_read_asset_proof",{p_country:scope.countryCode,...(declared?{p_declared_age:18,...(scope.networkRisk==="unknown"?{p_network_risk:"unknown"}:{}),...(scope.locationOnly===true?{p_location_only:true}:{})}:{p_age:scope.verifiedAgeThreshold}),p_device:scope.device,p_placements:[...scope.placements],p_content_id:scope.contentId??null,p_category:scope.category??null,p_sponsor_id:scope.exclusivePartnerId??null,p_sponsor_slug:scope.exclusivePartnerSlug??null,p_creative:id},signal));
   return error?null:parseProof(data,id);
  }catch{return null;}
 };
}
export type AssetProviders<Handle>=Providers<Handle>&{
 readProof:(scope:QueryScope,id:string,signal?:AbortSignal)=>Promise<AssetProof|null>;
 downloadPrivate:(proof:AssetProof,signal?:AbortSignal)=>Promise<Uint8Array|null>;
};
export type AssetResult={bytes:Uint8Array;mime:AssetProof["mime"];cacheControl:"private, no-store, max-age=0";nosniff:"nosniff"};
/** Server-only fixture gate. No endpoint, no service key imported, no real audience verifier.
 * Resolve once per page render. A separate image request reauthorizes before and after download.
 * No already-served bytes can be retroactively recalled; no cache or signed URL is issued.
 */
export function createIsolatedAssetGate<Handle>(config:IsolatedConfig,providers:AssetProviders<Handle>,projectionFactory:typeof createIsolatedPageProjection=createIsolatedPageProjection){
 return async(path:string,device:Device,handle:Handle,id:string):Promise<AssetResult|null>=>{
  if((typeof document!=="undefined"||(typeof window!=="undefined"&&!(window===globalThis&&typeof (globalThis as {Deno?:{serve?:unknown}}).Deno?.serve==="function")))||(config.mode!=="isolated"&&config.mode!=="publisher")||!uuid(id)||config.enabled!==true||config.emergencyOff!==false)return null;
  async function authorize(){
   const state:{scope?:QueryScope}={};
   const projection=await projectionFactory(config,{...providers,readSnapshot:async scope=>{state.scope=scope;return providers.readSnapshot(scope);}})(path,device,handle);
   const selected=projection.pieces.filter(x=>x.creativeId===id);
   if(!state.scope||selected.length!==1||!selected[0]||!projection.validUntil)return null;
   const proof=parseProof(await providers.readProof(state.scope,id),id);
   if(!proof||proof.campaignId!==selected[0].campaignId)return null;
   const deadline=Date.parse(projection.validUntil),now=Date.parse(providers.now());
   if(!Number.isFinite(deadline)||!Number.isFinite(now)||now>=deadline)return null;
   return {proof,deadline,selection:selected[0]};
  }
  try{
   const before=await authorize();if(!before)return null;
   const downloaded=await providers.downloadPrivate(before.proof);
   if(!(downloaded instanceof Uint8Array)||downloaded.byteLength!==before.proof.bytes)return null;
   const bytes=new Uint8Array(downloaded);
   const digest=await crypto.subtle.digest("SHA-256",bytes.buffer);
   const hash=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,"0")).join("");
   if(hash!==before.proof.sha256)return null;
   const after=await authorize();if(!after||JSON.stringify(after.proof)!==JSON.stringify(before.proof)||JSON.stringify(after.selection)!==JSON.stringify(before.selection))return null;
   const now=Date.parse(providers.now());
   if(!Number.isFinite(now)||now>=Math.min(before.deadline,after.deadline)||config.enabled!==true||config.emergencyOff!==false)return null;
   return {bytes,mime:after.proof.mime,cacheControl:"private, no-store, max-age=0",nosniff:"nosniff"};
  }catch{return null;}
 };
}
