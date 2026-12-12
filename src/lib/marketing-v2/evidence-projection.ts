import {createIsolatedPageProjection} from "./page-projection";
import type {Audience,ContentContext,IsolatedConfig,PageProjection,Providers} from "./page-projection";
import type {Device} from "./core";
const empty=():PageProjection=>({pieces:[],validUntil:null,cacheControl:"private, no-store, max-age=0",legacyFallback:false});
const key=(c:ContentContext)=>JSON.stringify([c.path,c.family,c.contentId,c.contextRevision??null,c.category??null,c.articleLength??null,c.editoriallyRelevant??null,c.sponsorship.kind,c.sponsorship.kind==="exclusive"?c.sponsorship.partnerId:null,c.sponsorship.kind==="exclusive"?c.sponsorship.partnerSlug:null]);
/** Isolated adapter: fresh context and evidence recheck before returning a projection.
 * No production transport. Trusted content/source readers must bound their own I/O.
 */
export function createEvidenceBoundProjection<H>(config:IsolatedConfig,providers:Providers<H>){
 return async(path:string,device:Device,handle:H):Promise<PageProjection>=>{
  let firstAudience:Audience|null=null,firstContent:ContentContext|null=null;
  try{
   const started=Date.parse(providers.now());
   const projection=await createIsolatedPageProjection(config,{
    ...providers,
    readAudience:async(h:H)=>{const a=await providers.readAudience(h);firstAudience=a?{...a}:null;return a;},
    readContent:async(p:string)=>{const c=await providers.readContent(p);firstContent=c?{...c,sponsorship:{...c.sponsorship}}:null;return c;}
   })(path,device,handle);
   if(!projection.pieces.length||!projection.validUntil)return empty();
   // Capture through an explicit helper to preserve TypeScript narrowing across callbacks.
   const initial=()=>({audience:firstAudience,content:firstContent});
   const {audience:a,content:c}=initial();
   if(!a)return empty();
   let contentExpiry=Infinity;
   if(c){const fresh=await providers.readContent(path);if(!fresh||key(fresh)!==key(c))return empty();contentExpiry=Date.parse(fresh.validUntil);}
   const fresh=await providers.readAudience(handle),now=Date.parse(providers.now());
   if(!fresh||fresh.countryCode!==a.countryCode||fresh.verifiedAgeThreshold!==a.verifiedAgeThreshold||fresh.declaredAgeThreshold!==a.declaredAgeThreshold||fresh.networkRisk!==a.networkRisk||fresh.consentGeneration!==a.consentGeneration||config.enabled!==true||config.emergencyOff!==false)return empty();
   const end=Math.min(started+15000,Date.parse(projection.validUntil),Date.parse(a.validUntil),Date.parse(fresh.validUntil),contentExpiry);
   if(!Number.isFinite(now)||!Number.isFinite(started)||now<started||!Number.isFinite(end)||end<=now)return empty();
   return {...projection,validUntil:new Date(end).toISOString()};
  }catch{return empty();}
 };
}
