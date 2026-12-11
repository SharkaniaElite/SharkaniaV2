import {resolveMarketingPage} from "./core";
import type {Input,Context,Device,Family,PlacementKey} from "./core";
import {classifyMarketingPath} from "./page-routes";

/** Not an HTTP handler. All providers must be implemented by trusted SERVER code.
 * This candidate is exclusively for isolated fixtures. No browser credentials or claims,
 * no real eligibility verifier, no production runtime, no cache and no legacy fallback.
 */
export type Audience={countryCode:string;verifiedAgeThreshold:number|null;declaredAgeThreshold?:18;networkRisk?:"clear"|"unknown";validUntil:string;consentGeneration?:string};
export type Sponsorship={kind:"none"}|{kind:"exclusive";partnerId:string;partnerSlug:string};
export type ContentContext={path:string;family:Family;contentId:string;category?:string;sponsorship:Sponsorship;validUntil:string;articleLength?:"short"|"long";editoriallyRelevant?:boolean};
export type QueryScope={locationOnly?:true;countryCode:string;verifiedAgeThreshold:number|null;declaredAgeThreshold?:18;networkRisk?:"clear"|"unknown";device:Device;placements:readonly PlacementKey[];contentId?:string;category?:string;exclusivePartnerId?:string;exclusivePartnerSlug?:string};
type PublisherEditorial={title:string;sourceUrl:string;destinationUrl:string;description:string;customText:string;customCode:string;reviewUntil:string};
export type Snapshot=Pick<Input,"permissions"|"assignments"|"enabledPlacements">&{partners:readonly (Input["partners"][number]&{slug?:string})[];campaigns:readonly (Input["campaigns"][number]&{revision?:number})[];creatives:readonly (Input["creatives"][number]&{revision?:number;publisherEditorial?:PublisherEditorial})[]};
export type PieceTelemetry={partner:string;campaignRevision:number;creativeRevision:number};
export type PublicPiece={placement:PlacementKey;campaignId:string;partnerId:string;creativeId:string;title:string;disclosure:string;sourceUrl:string;destinationUrl:string;image:{src:string;width:number;height:number;alt:string};telemetry?:PieceTelemetry;editorial?:{description:string;customText:string;customCode:string}};
export type PageProjection={pieces:readonly PublicPiece[];validUntil:string|null;cacheControl:"private, no-store, max-age=0";legacyFallback:false};
export type Providers<Handle>={readAudience:(handle:Handle,signal?:AbortSignal)=>Promise<Audience|null>;readContent:(path:string,signal?:AbortSignal)=>Promise<ContentContext|null>;readSnapshot:(scope:QueryScope,signal?:AbortSignal)=>Promise<Snapshot|null>;now:()=>string};
export type IsolatedConfig={mode:"isolated"|"publisher";enabled?:boolean;emergencyOff:boolean;approvedAssetHosts:readonly string[]};
const empty=():PageProjection=>({pieces:[],validUntil:null,cacheControl:"private, no-store, max-age=0",legacyFallback:false});
function instant(s:unknown):number|null{
 if(typeof s!=="string"||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(s))return null;
 const t=Date.parse(s);return Number.isFinite(t)&&new Date(t).toISOString()===(s.length===20?s.replace("Z",".000Z"):s)?t:null;
}
const nonempty=(v:unknown):v is string=>typeof v==="string"&&!!v.trim();
function one<T>(rows:readonly T[],predicate:(r:T)=>boolean):T|null{const matches=rows.filter(predicate);return matches.length===1?(matches[0]??null):null;}
export function createIsolatedPageProjection<Handle>(config:IsolatedConfig,providers:Providers<Handle>){
 return async(path:string,device:Device,handle:Handle):Promise<PageProjection>=>{
  if((typeof document!=="undefined"||(typeof window!=="undefined"&&!(window===globalThis&&typeof (globalThis as {Deno?:{serve?:unknown}}).Deno?.serve==="function")))||(config.mode!=="isolated"&&config.mode!=="publisher")||config.enabled!==true||config.emergencyOff!==false)return empty();
  const route=classifyMarketingPath(path);
  if(!route.placements.length||!["desktop","mobile"].includes(device))return empty();
  try{
   const start=instant(providers.now());if(start===null)return empty();
   const audience=await providers.readAudience(handle);
   const age=audience?.verifiedAgeThreshold,ageEnd=instant(audience?.validUntil);
   const eligibleAge=audience?.declaredAgeThreshold===undefined?Number.isInteger(age)&&(age??0)>=18&&(age??0)<=120:age===null&&audience.declaredAgeThreshold===18;
   if(!audience||!/^[A-Z]{2}$/.test(audience.countryCode)||!eligibleAge||ageEnd===null||ageEnd<=start||
      (audience.networkRisk!==undefined&&audience.networkRisk!=="clear"&&audience.networkRisk!=="unknown")||
      (audience.networkRisk==="unknown"&&audience.declaredAgeThreshold!==18))return empty();
   const content=route.contentRequired?await providers.readContent(path):null;
   const contentEnd=route.contentRequired?instant(content?.validUntil):ageEnd;
   if(route.contentRequired&&(!content||content.path!==path||content.family!==route.family||!nonempty(content.contentId)||contentEnd===null||contentEnd<=start))return empty();
   const sponsor=content?.sponsorship;
   if(content&&(!sponsor||(sponsor.kind!=="none"&&sponsor.kind!=="exclusive")))return empty();
   if(sponsor?.kind==="exclusive"&&(!nonempty(sponsor.partnerId)||!nonempty(sponsor.partnerSlug)))return empty();
   if(route.exclusiveRequired&&sponsor?.kind!=="exclusive")return empty();
   if(route.requiredSponsorSlug&&(sponsor?.kind!=="exclusive"||sponsor.partnerSlug!==route.requiredSponsorSlug))return empty();
   if(route.family==="article"&&content?.articleLength!=="short"&&content?.articleLength!=="long")return empty();
   if(route.family==="education"&&content?.editoriallyRelevant!==true)return empty();
   const exclusive=sponsor?.kind==="exclusive"?sponsor.partnerId:undefined;
   const requested=route.placements.filter(p=>!(config.mode==="publisher"&&p==="article_sidebar")&&!(device==="mobile"&&p==="article_sidebar")&&!(content?.articleLength==="short"&&p!=="article_end"));
   if(!requested.length)return empty();
   const scope:QueryScope={countryCode:audience.countryCode,verifiedAgeThreshold:audience.verifiedAgeThreshold,...(audience.declaredAgeThreshold===18?{declaredAgeThreshold:18 as const}:{}),...(audience.networkRisk!==undefined?{networkRisk:audience.networkRisk}:{}),device,placements:requested,contentId:content?.contentId,category:content?.category,exclusivePartnerId:exclusive,exclusivePartnerSlug:sponsor?.kind==="exclusive"?sponsor.partnerSlug:undefined};
   const snapshot=await providers.readSnapshot(scope);
   const now=providers.now(),t=instant(now);
   if(!snapshot||t===null||t<start||t>=ageEnd||contentEnd===null||t>=contentEnd||config.enabled!==true||config.emergencyOff!==false)return empty();
   const context:Context={family:route.family,device,countryCode:audience.countryCode,verifiedAgeThreshold:audience.verifiedAgeThreshold,...(audience.declaredAgeThreshold===18?{declaredAgeThreshold:18 as const}:{}),...(audience.networkRisk!==undefined?{networkRisk:audience.networkRisk}:{}),now,contentId:content?.contentId,category:content?.category,exclusivePartnerId:exclusive,articleLength:content?.articleLength,editoriallyRelevant:content?.editoriallyRelevant};
   const decisions=resolveMarketingPage({...snapshot,context,enabled:true,emergencyOff:false,requestedPlacements:requested,approvedAssetHosts:config.approvedAssetHosts});
   // Bound every response to evidence and assignment deadlines, and at most 15 seconds.
   // No stored response or stale reuse; future public transport requires revalidation.
   let deadline=Math.min(ageEnd,contentEnd,t+15000);
   const pieces:PublicPiece[]=[];
   for(const {selection:s} of decisions){
    if(!s)continue;
    const campaign=one(snapshot.campaigns,c=>c.id===s.campaignId),creative=one(snapshot.creatives,c=>c.id===s.creativeId);
    const permission=one(snapshot.permissions,p=>p.campaignId===s.campaignId&&p.countryCode===scope.countryCode);
    if(!campaign||!creative||!permission)return empty();
    const bounds=[campaign.reviewDueAt,permission.legalReviewDueAt,...(campaign.endsAt===null?[]:[campaign.endsAt])];
    // Resolver returns no assignment ID. Conservatively use all still-current deadlines
    // for this campaign/placement, not an inferred winning assignment.
    for(const a of snapshot.assignments)if(a.campaignId===s.campaignId&&a.placement===s.placement&&a.enabled&&a.endsAt!==undefined){const end=instant(a.endsAt);if(end!==null&&end>t)bounds.push(a.endsAt);}
    for(const value of bounds){const end=instant(value);if(end===null||end<=t)return empty();deadline=Math.min(deadline,end);}
    const partner=one(snapshot.partners,p=>p.id===s.partnerId);
    const telemetry=partner&&typeof partner.slug==="string"&&/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(partner.slug)&&partner.slug.length<=80&&typeof campaign.revision==="number"&&Number.isSafeInteger(campaign.revision)&&campaign.revision>=1&&typeof creative.revision==="number"&&Number.isSafeInteger(creative.revision)&&creative.revision>=1?{partner:partner.slug,campaignRevision:campaign.revision,creativeRevision:creative.revision}:undefined;
    const e=creative.publisherEditorial;
    if(config.mode==="publisher"){
     const safe=(v:unknown,max:number,required=false):v is string=>typeof v==="string"&&v.length<=max&&(!required||!!v.trim());
     const url=(v:unknown)=>{try{if(typeof v!=="string"||v.length>2000||!/^https:\/\//.test(v)||/[\s\\]/.test(v))return null;const u=new URL(v);return u.protocol==="https:"&&!u.username&&!u.password&&!u.port?u:null;}catch{return null;}};
     const destination=url(e?.destinationUrl),source=url(e?.sourceUrl),review=instant(e?.reviewUntil);
     if(!e||!partner||!telemetry||!safe(e.title,180,true)||!safe(e.description,4000)||!safe(e.customText,500)||!safe(e.customCode,120)||!destination||!source||
       !partner.approvedDestinationHosts.includes(destination.hostname)||review===null||review<=t)continue;
     deadline=Math.min(deadline,review);
    }
    pieces.push({...(telemetry?{telemetry}:{}),placement:s.placement,campaignId:s.campaignId,partnerId:s.partnerId,creativeId:s.creativeId,title:config.mode==="publisher"&&e?e.title:campaign.title,disclosure:campaign.disclosure,sourceUrl:config.mode==="publisher"&&e?e.sourceUrl:campaign.sourceUrl,destinationUrl:config.mode==="publisher"&&e?e.destinationUrl:campaign.destinationUrl,image:{src:creative.src,width:creative.width,height:creative.height,alt:creative.alt},...(config.mode==="publisher"&&e?{editorial:{description:e.description,customText:e.customText,customCode:e.customCode}}:{})});
   }
   const final=instant(providers.now());
   if(!pieces.length||final===null||final<t||final>=deadline||config.enabled!==true||config.emergencyOff!==false)return empty();
   return {pieces,validUntil:new Date(deadline).toISOString(),cacheControl:"private, no-store, max-age=0",legacyFallback:false};
  }catch{return empty();}
 };
}
