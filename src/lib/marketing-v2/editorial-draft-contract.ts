/**
 * UX06B private editorial draft contract. No publication decisions, network,
 * tracking, database writes, legacy import or public renderer integration.
 * A preview intent is not eligibility or approval.
 */
export type EditorialPlacement = "article_mid" | "article_end" | "article_sidebar";
export type EditorialDevice = "desktop" | "mobile";
export type PieceEditorial = {
 title: string; description: string; sourceUrl: string; destinationUrl: string;
 verifiedOn: string; reviewBy: string; customText: string; customCode: string;
};
export type EditorialProposal = {
 id: string; campaignId: string; partnerId: string;
 placement: EditorialPlacement; contentId: string | null; priority: number;
 desktop: string | null; mobile: string | null; enabled: false;
};
export type EditorialPiece = {id:string; campaignId:string; device:EditorialDevice; format:string; width:number; height:number; approved:boolean; editorial:PieceEditorial};
const fields = {title:180,description:4000,sourceUrl:2000,destinationUrl:2000,verifiedOn:10,reviewBy:10,customText:500,customCode:120} as const;
const record = (value:unknown):value is Record<string,unknown> => typeof value==="object" && value!==null && !Array.isArray(value);
const id = (v:unknown):v is string => typeof v==="string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const day = (v:string) => {if(!/^\d{4}-\d{2}-\d{2}$/.test(v))return false;const d=new Date(v+"T00:00:00Z");return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===v;};
const https = (v:string) => {try{const u=new URL(v);return /^https:\/\//.test(v)&&!/[\s\\]/.test(v)&&u.protocol==="https:"&&!u.username&&!u.password&&!u.port&&!!u.hostname;}catch{return false;}};
export function parsePieceEditorial(value:unknown):PieceEditorial {
 if(!record(value)||Object.keys(value).length!==Object.keys(fields).length||Object.keys(value).some(k=>!Object.prototype.hasOwnProperty.call(fields,k)))throw new Error("Campos editoriales inválidos");
 for(const [key,max] of Object.entries(fields)){
  const v=value[key];if(typeof v!=="string"||v.length>max||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(v))throw new Error("Metadato inválido: "+key);
 }
 const p=value as PieceEditorial;
 if(p.sourceUrl&&!https(p.sourceUrl))throw new Error("Fuente HTTPS inválida");
 if(p.destinationUrl&&!https(p.destinationUrl))throw new Error("Destino privado HTTPS inválido");
 if((p.verifiedOn&&!day(p.verifiedOn))||(p.reviewBy&&!day(p.reviewBy))||(p.verifiedOn&&p.reviewBy&&p.verifiedOn>p.reviewBy))throw new Error("Fechas editoriales inválidas");
 // Empty values remain empty; never synthesize review dates or inherit a code.
 return {...p};
}
/** Explicit private copy of common metadata into EMPTY fields only; never a runtime fallback.
 * Dates require actual operator review; no code or custom text is silently inherited. */
export function fillMissingPieceEditorial(current:PieceEditorial,common:Pick<PieceEditorial,"title"|"sourceUrl"|"destinationUrl"|"verifiedOn"|"reviewBy">,today:string):PieceEditorial {
 const original=parsePieceEditorial(current);
 if(!day(today)||!day(common.verifiedOn)||!day(common.reviewBy)||common.verifiedOn>today||common.reviewBy<=today)throw new Error("Confirma fechas de revisión vigentes.");
 const next=parsePieceEditorial({...original,title:original.title.trim()?original.title:common.title.trim(),sourceUrl:original.sourceUrl||common.sourceUrl,destinationUrl:original.destinationUrl||common.destinationUrl,verifiedOn:original.verifiedOn||common.verifiedOn,reviewBy:original.reviewBy||common.reviewBy});
 if(!next.title.trim()||!next.sourceUrl||!next.destinationUrl||!next.verifiedOn||!next.reviewBy||next.verifiedOn>today||next.reviewBy<=today)throw new Error("Metadatos incompletos o vencidos; revisa la pieza individualmente.");
 return next;
}
export function pieceEditorialMissing(p:PieceEditorial):boolean {
 return !p.title.trim()||!p.sourceUrl||!p.destinationUrl||!p.verifiedOn||!p.reviewBy;
}
// The raw multi-campaign snapshot must never carry a commercial destination.
// Empty is an internal preview sentinel only, not an effective destination.
export function parseRedactedPieceEditorial(value:unknown):PieceEditorial {
 if(!record(value)||Object.prototype.hasOwnProperty.call(value,"destinationUrl"))throw new Error("Destino no permitido en simulación");
 return parsePieceEditorial({...value,destinationUrl:""});
}
export function parseEditorialProposal(value:unknown):EditorialProposal {
 if(!record(value)||Object.keys(value).length!==9||Object.keys(value).some(k=>!["id","campaignId","partnerId","placement","contentId","priority","desktop","mobile","enabled"].includes(k))||
 !id(value.id)||!id(value.campaignId)||!id(value.partnerId)||!(value.contentId===null||id(value.contentId))||
 !(value.placement==="article_mid"||value.placement==="article_end"||value.placement==="article_sidebar")||typeof value.priority!=="number"||!Number.isInteger(value.priority)||value.priority<0||value.priority>100||
 !(value.desktop===null||id(value.desktop))||!(value.mobile===null||id(value.mobile))||(value.placement==="article_sidebar"&&value.mobile!==null)||value.enabled!==false)throw new Error("Propuesta editorial privada inválida");
 return value as EditorialProposal;
}
export type PreviewIntent = {kind:"empty"|"blocked";reason:string}|{kind:"proposal";assignmentId:string;pieceId:string;editorial:PieceEditorial};
export function editorialPreviewIntent(input:{contentId:string;placement:EditorialPlacement;device:EditorialDevice;exclusivePartnerId:string|null;proposals:readonly EditorialProposal[];pieces:readonly EditorialPiece[]}):PreviewIntent {
 const blocked=(reason:string):PreviewIntent=>({kind:"blocked",reason});
 try{
  if(!id(input.contentId)||!(input.exclusivePartnerId===null||id(input.exclusivePartnerId))||!["article_mid","article_end","article_sidebar"].includes(input.placement)||!["desktop","mobile"].includes(input.device))return blocked("contexto no válido");
  if(input.placement==="article_sidebar"&&input.device==="mobile")return {kind:"empty",reason:"ubicación exclusiva de PC"};
  const rows=input.proposals.map(parseEditorialProposal);
  if(new Set(rows.map(r=>r.id)).size!==rows.length)return blocked("asignación duplicada");
  const matching=rows.filter(r=>r.placement===input.placement&&(r.contentId===null||r.contentId===input.contentId));
  // An exclusive article cannot inherit an unrelated partner, or a general
  // piece when its specific intent is missing. Unresolved cases remain empty.
  const exact=matching.filter(r=>r.contentId===input.contentId);
  const pool=input.exclusivePartnerId!==null?exact.filter(r=>r.partnerId===input.exclusivePartnerId):exact.length?exact:matching;
  if(!pool.length)return {kind:"empty",reason:"sin propuesta editorial aplicable"};
  const highest=Math.max(...pool.map(r=>r.priority));
  const best=pool.filter(r=>r.priority===highest);
  const selected=best[0];
  if(best.length!==1||!selected)return blocked("prioridad ambigua");
  const pieceId=selected[input.device];
  if(!pieceId)return {kind:"empty",reason:"sin pieza explícita para dispositivo"};
  const matches=input.pieces.filter(p=>p.id===pieceId);
  const p=matches[0];
  if(matches.length!==1||!p)return blocked("pieza ausente o duplicada");
  const size=input.placement==="article_sidebar"?[300,250]:input.device==="desktop"?[970,250]:[640,200];
  if(p.campaignId!==selected.campaignId||p.device!==input.device||p.format!==(input.placement==="article_sidebar"?"rectangle":"billboard")||p.width!==size[0]||p.height!==size[1]||p.approved!==false)return blocked("pieza incompatible o aprobada");
  return {kind:"proposal",assignmentId:selected.id,pieceId,editorial:parsePieceEditorial(p.editorial)};
 }catch{return blocked("datos editoriales inválidos");}
}
