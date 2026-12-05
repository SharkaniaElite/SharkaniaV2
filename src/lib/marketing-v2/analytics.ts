import {PLACEMENTS} from "./core";
import type {Device,Family,PlacementKey} from "./core";
import type {PublicPiece} from "./page-projection";

export type Environment={enabled:boolean;consent:boolean;host:string;protocol:string;preview:boolean;development:boolean;bot:boolean|null;eligible:boolean};
export type SelectionMeta={campaignId:string;creativeId:string;campaignRevision:number;creativeRevision:number;partner:string;placement:PlacementKey;family:Family;device:Device;validUntil:number;destinationUrl:string;termsUrl:string;approvedHosts:readonly string[]};
export type EventName="partner_promotion_impression"|"partner_promotion_click"|"partner_promotion_terms_click";
export type DestinationType="affiliate"|"official_terms";
export type Properties={schema_version:2;campaign_id:string;creative_id:string;campaign_revision:number;creative_revision:number;partner:string;placement:PlacementKey;page_family:Family;device_class:Device;destination_type:DestinationType;destination_host:string;$host:"sharkania.com";$pathname:string;$device_type:"Desktop"|"Mobile";visible_impression:boolean;impression_id:string|null};
export type MarketingEvent={event:EventName;event_id:string;occurred_at:string;properties:Properties};
export type Visibility={ratio:number;documentVisible:boolean;rendered:boolean;imageReady:boolean};
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const routes:Readonly<Partial<Record<Family,string>>>={home:"/",ranking:"/ranking",calendar:"/calendar",tournament:"/tournament/:id",club:"/clubs/:slug",league:"/leagues/:slug",news_index:"/noticias",article:"/:category/:slug",education:"/education/:slug",promotion_directory:"/promociones",promotion_detail:"/promociones/:slug"};
export const allowedEnvironment=(e:Environment)=>e.enabled===true&&e.consent===true&&e.host==="sharkania.com"&&e.protocol==="https:"&&e.preview===false&&e.development===false&&e.bot===false&&e.eligible===true;
function host(value:string,allowed?:readonly string[]):string|null{
 try{const u=new URL(value);return u.protocol==="https:"&&!u.username&&!u.password&&!u.port&&u.hostname.length<=253&&/^([a-z0-9-]+\.)+[a-z]{2,63}$/.test(u.hostname)&&(!allowed||allowed.includes(u.hostname))?u.hostname:null;}catch{return null;}
}
function valid(m:SelectionMeta,now:number){
 const rule=Object.prototype.hasOwnProperty.call(PLACEMENTS,m.placement)?PLACEMENTS[m.placement]:undefined;
 return !!rule&&rule.family===m.family&&!!routes[m.family]&&["desktop","mobile"].includes(m.device)&&!(rule.desktopOnly&&m.device==="mobile")&&UUID.test(m.campaignId)&&UUID.test(m.creativeId)&&/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(m.partner)&&m.partner.length<=80&&Number.isSafeInteger(m.campaignRevision)&&m.campaignRevision>=1&&Number.isSafeInteger(m.creativeRevision)&&m.creativeRevision>=1&&Number.isFinite(now)&&Number.isFinite(m.validUntil)&&now<m.validUntil&&!!host(m.destinationUrl,m.approvedHosts)&&!!host(m.termsUrl);
}
/** Canonical allowlisted payload; authorization remains the caller's responsibility. */
export function buildMarketingEvent(m:SelectionMeta,name:EventName,id:string,impression:string|null,now:number):MarketingEvent|null{
 if(!valid(m,now)||!UUID.test(id)||(impression!==null&&!UUID.test(impression))||!Number.isSafeInteger(now)||Math.abs(now)>8640000000000000||!["partner_promotion_impression","partner_promotion_click","partner_promotion_terms_click"].includes(name))return null;
  const terms=name==="partner_promotion_terms_click",destination=host(terms?m.termsUrl:m.destinationUrl,terms?undefined:m.approvedHosts),template=routes[m.family];
  if(!destination||!template)return null;
  return {event:name,event_id:id,occurred_at:new Date(now).toISOString(),properties:{schema_version:2,campaign_id:m.campaignId,creative_id:m.creativeId,campaign_revision:m.campaignRevision,creative_revision:m.creativeRevision,partner:m.partner,placement:m.placement,page_family:m.family,device_class:m.device,destination_type:terms?"official_terms":"affiliate",destination_host:destination,$host:"sharkania.com",$pathname:template,$device_type:m.device==="desktop"?"Desktop":"Mobile",visible_impression:impression!==null,impression_id:impression}};
}
type State={since:number|null;last:number;variant:string;recorded:boolean;impression:string|null;clicked:boolean;terms:boolean};
type Dependencies={environment:()=>Environment;wallNow:()=>number;monotonicNow:()=>number;newId:()=>string;emit:(event:MarketingEvent)=>void};
/** In-memory contract only. No SDK, network, account ID, cookies or storage. Shared per page navigation. */
export function createPageTelemetry(d:Dependencies){
 const states=new Map<string,State>();let disposed=false;
 function state(m:SelectionMeta):State|null{
  const key=m.placement+"|"+m.campaignId;let s=states.get(key);
  if(!s){if(states.size>=32)return null;s={since:null,last:-Infinity,variant:"",recorded:false,impression:null,clicked:false,terms:false};states.set(key,s);}return s;
 }
 const permitted=(m:SelectionMeta)=>!disposed&&allowedEnvironment(d.environment())&&valid(m,d.wallNow());
 function emit(m:SelectionMeta,name:EventName,id:string,impression:string|null){
  if(!permitted(m)||!UUID.test(id))return;
  const e=buildMarketingEvent(m,name,id,impression,d.wallNow());if(!e)return;
  try{d.emit(e);}catch{/* No retry, no UI interruption. */}
 }
 function resetVisibility(){for(const s of states.values()){s.since=null;s.last=-Infinity;}}
 function withdrawConsent(){resetVisibility();for(const s of states.values())s.impression=null;}
 return {
  sample(m:SelectionMeta,v:Visibility){
   if(!allowedEnvironment(d.environment())){withdrawConsent();return;}
   if(!permitted(m)){resetVisibility();return;}
   const s=state(m);if(!s||s.recorded)return;
   const now=d.monotonicNow(),variant=m.creativeId+"|"+m.creativeRevision+"|"+m.campaignRevision+"|"+m.device;
   const visible=Number.isFinite(v.ratio)&&v.ratio>=0.5&&v.ratio<=1&&v.documentVisible===true&&v.rendered===true&&v.imageReady===true;
   if(!Number.isFinite(now)||now<s.last||!visible){s.since=null;s.last=Number.isFinite(now)?now:-Infinity;return;}
   if(s.since===null||now-s.last>250||s.variant!==variant)s.since=now;
   s.last=now;s.variant=variant;
   if(now-s.since>=1000){const id=d.newId();if(!UUID.test(id))return;s.recorded=true;s.impression=id;emit(m,"partner_promotion_impression",id,id);}
  },
  click(m:SelectionMeta,type:DestinationType,interaction:{trusted:boolean;visible:boolean}){
   if(!allowedEnvironment(d.environment())){withdrawConsent();return;}
   if(!permitted(m)||interaction.trusted!==true||interaction.visible!==true||(type!=="affiliate"&&type!=="official_terms"))return;
   const s=state(m);if(!s||(type==="affiliate"?s.clicked:s.terms))return;
   const id=d.newId();if(!UUID.test(id))return;
   if(type==="affiliate")s.clicked=true;else s.terms=true;
   emit(m,type==="affiliate"?"partner_promotion_click":"partner_promotion_terms_click",id,s.impression);
  },
  resetVisibility,
  withdrawConsent,
  dispose(){disposed=true;states.clear();}
 };
}

/** Isolated selected-piece adapter. The trusted server is responsible for the projection;
 * this is not a proof of authorization for a production ingestion endpoint. */
export function selectionMetaFromProjection(piece:PublicPiece,family:Family,device:Device,validUntil:string,now:number):SelectionMeta|null{
 const t=piece.telemetry,destination=host(piece.destinationUrl);
 if(!t||!destination)return null;
 const m:SelectionMeta={campaignId:piece.campaignId,creativeId:piece.creativeId,campaignRevision:t.campaignRevision,creativeRevision:t.creativeRevision,partner:t.partner,placement:piece.placement,family,device,validUntil:Date.parse(validUntil),destinationUrl:piece.destinationUrl,termsUrl:piece.sourceUrl,approvedHosts:[destination]};
 return valid(m,now)?m:null;
}
