// UX06B candidate: private administration only, independently opt-in.
import {supabase} from "../supabase";
import {CAN_SELECT_DRAFT_IMAGES,EditorError} from "./advanced-editor";
import type {EditorDraft} from "./advanced-editor";
import {parsePieceEditorial,parseRedactedPieceEditorial,parseEditorialProposal,editorialPreviewIntent} from "./editorial-draft-contract";
import type {PieceEditorial,EditorialProposal,EditorialPlacement,EditorialDevice,EditorialPiece,PreviewIntent} from "./editorial-draft-contract";
export const CAN_USE_EDITORIAL_DRAFTS=CAN_SELECT_DRAFT_IMAGES && import.meta.env.VITE_MARKETING_V2_EDITORIAL==="true";
export const blankEditorial=():PieceEditorial=>({title:"",description:"",sourceUrl:"",destinationUrl:"",verifiedOn:"",reviewBy:"",customText:"",customCode:""});
export type ArticleOption={id:string;title:string;slug:string;published:boolean};
export type PieceRecord={id:string;approved:boolean;editorial:PieceEditorial};
export type EditorialWorkspace={revision:number;pieces:PieceRecord[];proposals:EditorialProposal[];articles:ArticleOption[]};
export type ProposalInput={articleId:string;placement:EditorialPlacement;priority:number;desktop:string|null;mobile:string|null};
const uuid=(v:unknown):v is string=>typeof v==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const record=(v:unknown):v is Record<string,unknown>=>typeof v==="object"&&v!==null&&!Array.isArray(v);
const nullable=(v:unknown)=>{if(v===null)return "";if(typeof v!=="string")throw new EditorError("Metadato guardado inválido.");return v;};
function check(error:{code?:string}|null){if(error)throw new EditorError(error.code==="40001"?"Conflicto de revisión editorial. Consulta la versión guardada.":"Operación editorial rechazada.",error.code==="40001");}
function guard(d?:EditorDraft,write=false){if(!CAN_USE_EDITORIAL_DRAFTS)throw new EditorError("Edición editorial privada deshabilitada.");if(d&&(!uuid(d.persistedId)||!Number.isInteger(d.revision)||!d.revision||(write&&d.status!=="draft")))throw new EditorError("Selecciona un borrador guardado y editable.");}
function article(v:unknown):ArticleOption{if(!record(v)||!uuid(v.id)||typeof v.title!=="string"||typeof v.slug!=="string"||typeof v.published!=="boolean")throw new EditorError("Artículo inválido.");return {id:v.id,title:v.title,slug:v.slug,published:v.published};}
export async function searchEditorialArticles(term:string):Promise<{articles:ArticleOption[];more:boolean}>{
 guard();const q=term.trim();if(q.length>120)throw new EditorError("Búsqueda demasiado extensa.");
 let request=supabase.from("blog_posts").select("id,title,slug,published").order("title").order("id").limit(51);
 if(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(q))request=request.eq("id",q);else if(q)request=request.ilike("title","%"+q.replace(/[\\%_]/g,x=>"\\"+x)+"%");
 const {data,error}=await request;check(error);
 if(!Array.isArray(data))throw new EditorError("Catálogo de artículos no disponible.");
 return {articles:(data as unknown[]).slice(0,50).map(article),more:data.length>50};
}
export async function readEditorialWorkspace(d:EditorDraft):Promise<EditorialWorkspace>{
 guard(d);const id=d.persistedId!;
 const [pieces,assignments]=await Promise.all([
  supabase.from("marketing_creatives").select("id,approved,editorial_title,editorial_description,editorial_source_url,editorial_destination_url,editorial_verified_on,editorial_review_by,editorial_custom_text,editorial_custom_code").eq("campaign_id",id).order("id").limit(101),
  supabase.from("marketing_assignments").select("id,placement_key,content_id,priority,desktop_creative_id,mobile_creative_id,enabled,explicit_device_selection,creative_id,starts_at,ends_at").eq("campaign_id",id).not("content_id","is",null).is("category",null).in("placement_key",["article_mid","article_end","article_sidebar"]).order("id").limit(201)
 ]);
 check(pieces.error);check(assignments.error);
 if(!Array.isArray(pieces.data)||pieces.data.length>100||!Array.isArray(assignments.data)||assignments.data.length>200)throw new EditorError("Biblioteca o asignaciones editoriales fuera del límite.");
 const rows=(pieces.data as unknown[]).map((v):PieceRecord=>{
  if(!record(v)||!uuid(v.id)||typeof v.approved!=="boolean")throw new EditorError("Pieza editorial inválida.");
  return {id:v.id,approved:v.approved,editorial:parsePieceEditorial({title:nullable(v.editorial_title),description:nullable(v.editorial_description),sourceUrl:nullable(v.editorial_source_url),destinationUrl:nullable(v.editorial_destination_url),verifiedOn:nullable(v.editorial_verified_on),reviewBy:nullable(v.editorial_review_by),customText:nullable(v.editorial_custom_text),customCode:nullable(v.editorial_custom_code)})};
 });
 const raw=assignments.data as unknown[];
 const ids=[...new Set(raw.flatMap(v=>record(v)&&uuid(v.content_id)?[v.content_id]:[]))];
 const articles:ArticleOption[]=[];
 for(let i=0;i<ids.length;i+=30){
  const {data,error}=await supabase.from("blog_posts").select("id,title,slug,published").in("id",ids.slice(i,i+30));check(error);
  if(!Array.isArray(data))throw new EditorError("Artículos asignados no disponibles.");
  articles.push(...(data as unknown[]).map(article));
 }
 const {data:campaign,error}=await supabase.from("marketing_campaigns").select("id,partner_id,revision,status").eq("id",id).single();check(error);
 if(!record(campaign)||campaign.id!==id||!uuid(campaign.partner_id)||campaign.revision!==d.revision||campaign.status!==d.status)throw new EditorError("El borrador cambió. Consulta la versión guardada.",true);
 const proposals=raw.map(v=>{
  if(!record(v)||v.explicit_device_selection!==true||v.creative_id!==null||v.starts_at!==null||v.ends_at!==null)throw new EditorError("Asignación editorial fuera del editor privado.");
  return parseEditorialProposal({id:v.id,campaignId:id,partnerId:campaign.partner_id,placement:v.placement_key,contentId:v.content_id,priority:v.priority,desktop:v.desktop_creative_id,mobile:v.mobile_creative_id,enabled:v.enabled});
 });
 return {revision:campaign.revision as number,pieces:rows,proposals,articles};
}
function receipt(data:unknown,d:EditorDraft):number{
 if(!record(data)||data.id!==d.persistedId||data.revision!==(d.revision??0)+1)throw new EditorError("Respuesta editorial inesperada. Recarga el borrador.",true);return data.revision as number;
}
export async function savePieceEditorial(d:EditorDraft,pieceId:string,editorial:PieceEditorial):Promise<number>{
 guard(d,true);if(!uuid(pieceId))throw new EditorError("Selecciona una pieza.");
 const {data,error}=await supabase.rpc("marketing_save_piece_editorial",{p_campaign:d.persistedId,p_expected_revision:d.revision,p_creative:pieceId,p_payload:parsePieceEditorial(editorial)});check(error);
 const revision=receipt(data,d);if(!record(data)||data.creativeId!==pieceId||typeof data.creativeRevision!=="number"||!Number.isInteger(data.creativeRevision)||data.creativeRevision<2)throw new EditorError("Respuesta de pieza inesperada.",true);
 return revision;
}
export async function saveArticleProposal(d:EditorDraft,input:ProposalInput,existingId:string|null,remove=false):Promise<number>{
 guard(d,true);
 if(!uuid(input.articleId)||!["article_mid","article_end","article_sidebar"].includes(input.placement)||!Number.isInteger(input.priority)||input.priority<0||input.priority>100||
 !(input.desktop===null||uuid(input.desktop))||!(input.mobile===null||uuid(input.mobile))||(input.placement==="article_sidebar"&&input.mobile!==null)||!(existingId===null||uuid(existingId))||(remove&&!existingId))throw new EditorError("Propuesta editorial inválida.");
 const {data,error}=await supabase.rpc("marketing_save_article_proposal",{p_campaign:d.persistedId,p_expected_revision:d.revision,p_article:input.articleId,p_placement:input.placement,p_priority:input.priority,p_desktop:remove?null:input.desktop,p_mobile:remove?null:input.mobile,p_remove:remove});check(error);
 const revision=receipt(data,d);if(!record(data)||!uuid(data.assignmentId)||(existingId&&data.assignmentId!==existingId)||data.removed!==remove)throw new EditorError("Respuesta de asignación inesperada.",true);
 return revision;
}

export type ArticleEditorialRule={articleId:string;revision:number;source:"none"|"legacy"|"configured";partnerId:string|null};
export type EditorialPreviewPiece=Pick<EditorialPiece,"id"|"device"|"width"|"height">&{alt:string};
type SnapshotPiece=EditorialPiece&{alt:string};
export type ArticleEditorialSnapshot={rule:ArticleEditorialRule;intents:Record<EditorialDevice,PreviewIntent>;pieces:SnapshotPiece[];proposals:EditorialProposal[]};
function parseRule(value:unknown,articleId:string):ArticleEditorialRule{
 if(!record(value)||value.articleId!==articleId||typeof value.revision!=="number"||!Number.isInteger(value.revision)||value.revision<0||
 !(value.source==="none"||value.source==="legacy"||value.source==="configured")||!(value.partnerId===null||uuid(value.partnerId))||
 (value.source==="none"&&(value.revision!==0||value.partnerId!==null))||(value.source==="configured"&&value.revision===0))throw new EditorError("Regla editorial inválida.");
 return {articleId,revision:value.revision,source:value.source,partnerId:value.partnerId};
}
function snapshotPiece(v:unknown):SnapshotPiece{
 if(!record(v)||!uuid(v.id)||!uuid(v.campaignId)||!(v.device==="desktop"||v.device==="mobile")||typeof v.format!=="string"||
 typeof v.width!=="number"||!Number.isInteger(v.width)||typeof v.height!=="number"||!Number.isInteger(v.height)||typeof v.approved!=="boolean"||
 typeof v.alt!=="string"||v.alt.length>300)throw new EditorError("Pieza de simulación inválida.");
 return {id:v.id,campaignId:v.campaignId,device:v.device,format:v.format,width:v.width,height:v.height,approved:v.approved,alt:v.alt,editorial:parseRedactedPieceEditorial(v.editorial)};
}
export async function readArticleEditorialPreview(articleId:string,placement:EditorialPlacement):Promise<ArticleEditorialSnapshot>{
 guard();if(!uuid(articleId)||!(placement==="article_mid"||placement==="article_end"||placement==="article_sidebar"))throw new EditorError("Contexto editorial inválido.");
 const {data,error}=await supabase.rpc("marketing_read_article_editorial_preview",{p_article:articleId,p_placement:placement});check(error);
 if(!record(data)||!Array.isArray(data.proposals)||data.proposals.length>200||!Array.isArray(data.pieces)||data.pieces.length>400)throw new EditorError("Simulación no disponible.");
 const rule=parseRule(data.rule,articleId),proposals=(data.proposals as unknown[]).map(parseEditorialProposal),pieces=(data.pieces as unknown[]).map(snapshotPiece);
 if(proposals.some(p=>p.placement!==placement||(p.contentId!==null&&p.contentId!==articleId)))throw new EditorError("Contexto de simulación inesperado.");
 const resolve=(device:EditorialDevice):PreviewIntent=>rule.source==="legacy"&&!rule.partnerId?{kind:"blocked",reason:"Partner histórico sin identificar"}:editorialPreviewIntent({contentId:articleId,placement,device,exclusivePartnerId:rule.partnerId,proposals,pieces});
 return {rule,proposals,pieces,intents:{desktop:resolve("desktop"),mobile:resolve("mobile")}};
}
export async function saveArticleEditorialRule(rule:ArticleEditorialRule,partnerId:string|null):Promise<ArticleEditorialRule>{
 guard();if(rule.source==="legacy"||!uuid(rule.articleId)||!Number.isInteger(rule.revision)||rule.revision<0||!(partnerId===null||uuid(partnerId)))throw new EditorError("Regla no editable.");
 const {data,error}=await supabase.rpc("marketing_save_article_editorial_rule",{p_article:rule.articleId,p_expected_revision:rule.revision,p_partner:partnerId});check(error);
 const saved=parseRule(data,rule.articleId);if(saved.source!=="configured"||saved.revision!==rule.revision+1||saved.partnerId!==partnerId)throw new EditorError("Respuesta de exclusividad inesperada.",true);
 return saved;
}
