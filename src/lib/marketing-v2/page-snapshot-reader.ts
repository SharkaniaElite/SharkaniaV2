import type {QueryScope,Snapshot} from "./page-projection";
type RpcResult={data:unknown;error:unknown};
type ServerRpc=(name:string,args:Record<string,unknown>,signal?:AbortSignal)=>Promise<RpcResult>;
const record=(x:unknown):x is Record<string,unknown>=>typeof x==="object"&&x!==null&&!Array.isArray(x);
const uuid=(s:unknown):s is string=>typeof s==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(s);
/** Isolated adapter only. URLs refer to a synthetic host; no public asset endpoint exists.
 * A future real transport must reauthorize and verify the private bytes, not expose Storage paths.
 */
export function createIsolatedSnapshotReader(rpc:ServerRpc,assetOrigin:"https://assets.example"|"https://sharkania.com"="https://assets.example"){
 return async(scope:QueryScope,signal?:AbortSignal):Promise<Snapshot|null>=>{
  if((typeof document!=="undefined"||(typeof window!=="undefined"&&!(window===globalThis&&typeof (globalThis as {Deno?:{serve?:unknown}}).Deno?.serve==="function"))))return null;
  try{
   const declared=scope.declaredAgeThreshold!==undefined;
   if(declared&&(scope.declaredAgeThreshold!==18||scope.verifiedAgeThreshold!==null)||scope.locationOnly===true&&!declared)return null;
   if(scope.networkRisk!==undefined&&scope.networkRisk!=="clear"&&scope.networkRisk!=="unknown"||scope.networkRisk==="unknown"&&!declared)return null;
   const reviewed=scope.contextPath!==undefined||scope.contextRevision!==undefined;
   if(reviewed&&(!declared||scope.locationOnly!==true||scope.placements.length!==1||
    !["tournament_info","club_info","league_info","education_end","promotion_detail"].includes(scope.placements[0]??"")||
    typeof scope.contextPath!=="string"||scope.contextPath.length>512||!/^\/[a-z0-9]+(?:-[a-z0-9]+)*(?:\/[a-z0-9]+(?:-[a-z0-9]+)*){0,2}$/.test(scope.contextPath)||
    typeof scope.contextRevision!=="number"||!Number.isInteger(scope.contextRevision)||scope.contextRevision<1||scope.contextRevision>2147483647||!uuid(scope.contentId)||scope.category!==undefined))return null;
   const {data,error}=await (reviewed?rpc("marketing_read_reviewed_publisher_snapshot",{p_country:scope.countryCode,p_declared_age:18,p_device:scope.device,p_path:scope.contextPath,p_placement:scope.placements[0],p_context_revision:scope.contextRevision},signal):rpc(scope.locationOnly===true?"marketing_read_publisher_snapshot":declared?"marketing_read_declared_page_snapshot":"marketing_read_page_snapshot",{p_country:scope.countryCode,...(declared?{p_declared_age:18,...(scope.networkRisk==="unknown"&&scope.locationOnly!==true?{p_network_risk:"unknown"}:{})}:{p_age:scope.verifiedAgeThreshold}),p_device:scope.device,p_placements:[...scope.placements],p_content_id:scope.contentId??null,p_category:scope.category??null,p_sponsor_id:scope.exclusivePartnerId??null,p_sponsor_slug:scope.exclusivePartnerSlug??null},signal));
   if(error||!record(data))return null;
   for(const key of ["partners","campaigns","permissions","creatives","assignments","enabledPlacements"]){
    if(!Array.isArray(data[key])||(data[key] as unknown[]).length>200)return null;
   }
   const raw=data.creatives as unknown[];
   if(raw.some(c=>!record(c)||!uuid(c.id)||!uuid(c.campaignId)||"storage_path" in c||"src" in c))return null;
   // Only the explicitly isolated fixture origin; never sign or return private bucket URLs.
   const creatives=raw.map(c=>({...c as Record<string,unknown>,src:assetOrigin+"/creative/"+(c as Record<string,unknown>).id}));
   return {...data,creatives} as unknown as Snapshot;
  }catch{return null;}
 };
}
