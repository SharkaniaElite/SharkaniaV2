import {editorialPreviewIntent} from "./editorial-draft-contract";
import type {EditorialDevice,EditorialPiece,EditorialPlacement,EditorialProposal} from "./editorial-draft-contract";
import type {PageProjection} from "./page-projection";
import {buildMarketingEvent} from "./analytics";
import type {SelectionMeta} from "./analytics";

/** Server-only isolated reconciliation. Draft intent is NOT permission to publish.
 * Never mount this in App/Pages or connect it to a real sink. Only reserved
 * synthetic .example hosts are accepted; no browser or real destinations.
 */
type Input={mode:"isolated";now:number;contentId:string;device:EditorialDevice;placement:EditorialPlacement;
 exclusivePartnerId:string|null;proposals:readonly EditorialProposal[];pieces:readonly EditorialPiece[];
 projection:PageProjection;approvedDestinationHosts:readonly string[]};
type Result={preview:{creativeId:string;title:string;description:string;customText:string;customCode:string;destinationConfigured:boolean};privateMeasurement:SelectionMeta|null};
const syntheticHost=(value:string)=>{
 try{const u=new URL(value);return u.protocol==="https:"&&!u.username&&!u.password&&!u.port&&u.hostname.endsWith(".example")?u.hostname:null;}catch{return null;}
};
export function reconcileIsolatedEditorialSelection(input:Input):Result|null{
 if(typeof window!=="undefined"||input.mode!=="isolated"||!Number.isSafeInteger(input.now))return null;
 try{
  const intent=editorialPreviewIntent(input);
  if(intent.kind!=="proposal"||input.projection.legacyFallback!==false||
    input.projection.cacheControl!=="private, no-store, max-age=0")return null;
  const deadline=Date.parse(input.projection.validUntil??"");
  if(!Number.isFinite(deadline)||deadline<=input.now||deadline>input.now+15000)return null;
  const selected=input.projection.pieces.filter(p=>p.placement===input.placement);
  const proposals=input.proposals.filter(p=>p.id===intent.assignmentId);
  const piece=selected[0],proposal=proposals[0];
  if(selected.length!==1||proposals.length!==1||!piece||!proposal||
    piece.creativeId!==intent.pieceId||piece.campaignId!==proposal.campaignId||piece.partnerId!==proposal.partnerId)return null;
  // A projection fallback is not an explicit editorial choice. In particular,
  // an empty selected device, an ambiguous override or an exclusive mismatch
  // must never be repaired with a different campaign or asset.
  const e=intent.editorial;
  if(!syntheticHost(piece.sourceUrl)||!syntheticHost(piece.destinationUrl)||
    (e.sourceUrl&&!syntheticHost(e.sourceUrl)))return null;
  const destination=e.destinationUrl?syntheticHost(e.destinationUrl):null;
  if(e.destinationUrl&&(!destination||!input.approvedDestinationHosts.includes(destination)))return null;
  const preview={creativeId:piece.creativeId,title:e.title,description:e.description,customText:e.customText,customCode:e.customCode,destinationConfigured:destination!==null};
  // Empty per-piece destination or source stays empty. Never inherit the
  // campaign URL, another device, another code, or a self-asserted allowlist.
  const t=piece.telemetry;
  if(!destination||!e.sourceUrl||!t)return {preview,privateMeasurement:null};
  const m:SelectionMeta={campaignId:piece.campaignId,creativeId:piece.creativeId,campaignRevision:t.campaignRevision,creativeRevision:t.creativeRevision,
   partner:t.partner,placement:piece.placement,family:"article",device:input.device,validUntil:deadline,
   destinationUrl:e.destinationUrl,termsUrl:e.sourceUrl,approvedHosts:[...input.approvedDestinationHosts]};
  return {preview,privateMeasurement:buildMarketingEvent(m,"partner_promotion_impression","00000000-0000-4000-8000-000000000000",null,input.now)?m:null};
 }catch{return null;}
}
