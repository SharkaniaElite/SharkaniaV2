// Private admin contract; never import from the public publisher.
import {supabase} from "../supabase";
import {CAN_USE_EDITORIAL_DRAFTS} from "./editorial-persistence";
import {EditorError} from "./advanced-editor";
import {classifyMarketingPath} from "./page-routes";
export type ReviewedFamily="tournament"|"club"|"league"|"education"|"promotion_detail";
export type SurfaceReview={id:string;path:string;family:ReviewedFamily;entityId:string|null;partnerSlug:string|null;editoriallyRelevant:boolean;enabled:boolean;evidenceUrl:string;reviewedAt:string;reviewDueAt:string;revision:number};
const uuid=(v:unknown):v is string=>typeof v==="string"&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v);
const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
export function reviewedFamily(path:string):ReviewedFamily|null{
 const {family}=classifyMarketingPath(path);
 if(family==="promotion_detail"&&(!path.startsWith("/promociones/")||["/promociones/coinpoker","/promociones/ignition-bonus","/promociones/freeroll-diario"].includes(path)))return null;
 return family==="tournament"||family==="club"||family==="league"||family==="education"||family==="promotion_detail"?family:null;
}
function guard(path:string){if(!CAN_USE_EDITORIAL_DRAFTS||!reviewedFamily(path))throw new EditorError("Ruta de contexto no admitida.");}
function parse(v:unknown,path:string):SurfaceReview{
 const f=reviewedFamily(path);
 if(!record(v)||!f||v.path!==path||v.family!==f||!uuid(v.id)||(v.entityId!==null&&!uuid(v.entityId))||
 (v.partnerSlug!==null&&(typeof v.partnerSlug!=="string"||! /^[a-z0-9]+(-[a-z0-9]+)*$/.test(v.partnerSlug)))||
 typeof v.editoriallyRelevant!=="boolean"||typeof v.enabled!=="boolean"||typeof v.evidenceUrl!=="string"||
 typeof v.reviewedAt!=="string"||!Number.isFinite(Date.parse(v.reviewedAt))||typeof v.reviewDueAt!=="string"||!Number.isFinite(Date.parse(v.reviewDueAt))||
 typeof v.revision!=="number"||!Number.isInteger(v.revision)||v.revision<1||v.revision>2147483647||
 (v.entityId===null)!==(f==="education"&&["/sistema-elo","/glosario","/academia"].includes(path)))throw new EditorError("Respuesta de contexto inválida. Consulta de nuevo.");
 return {id:v.id,path,family:f,entityId:v.entityId,partnerSlug:v.partnerSlug,editoriallyRelevant:v.editoriallyRelevant,enabled:v.enabled,evidenceUrl:v.evidenceUrl,reviewedAt:v.reviewedAt,reviewDueAt:v.reviewDueAt,revision:v.revision};
}
function check(e:{code?:string}|null){
 if(e)throw new EditorError(e.code==="40001"?"La revisión cambió. Consulta de nuevo antes de guardar.":e.code==="42501"?"Operación no autorizada o edición privada deshabilitada.":"Contexto rechazado: verifica la ruta, la exclusividad, la vigencia y la evidencia.",e.code==="40001");
}
export async function readSurfaceReview(path:string):Promise<SurfaceReview|null>{
 guard(path);const {data,error}=await supabase.rpc("marketing_read_surface_review",{p_path:path});check(error);
 return data===null?null:parse(data,path);
}
export type ReviewInput={partnerSlug:string|null;editoriallyRelevant:boolean;evidenceUrl:string;reviewDueAt:string};
export async function saveSurfaceReview(path:string,previous:SurfaceReview|null,input:ReviewInput|null,reason:string,confirmed:boolean):Promise<SurfaceReview>{
 guard(path);
 if(previous&&previous.path!==path||!confirmed||!reason.trim()||reason.trim().length>500||!input&&!previous?.enabled)throw new EditorError("Confirma la revisión y su motivo.");
 const {data,error}=await supabase.rpc("marketing_save_surface_review",{
 p_path:path,p_expected_revision:previous?.revision??0,p_family:input?reviewedFamily(path):null,p_partner_slug:input?.partnerSlug??null,
 p_editorial_relevant:input?.editoriallyRelevant??null,p_evidence_url:input?.evidenceUrl??null,p_review_due_at:input?.reviewDueAt??null,
 p_enabled:!!input,p_reason:reason.trim(),p_confirmed:confirmed});check(error);
 const result=parse(data,path);
 if(result.enabled!==!!input||result.revision!==(previous?.revision??0)+1||previous&&result.id!==previous.id||
 previous&&result.entityId!==previous.entityId||input&&(result.partnerSlug!==input.partnerSlug||result.editoriallyRelevant!==input.editoriallyRelevant||
 result.evidenceUrl!==input.evidenceUrl||Date.parse(result.reviewDueAt)!==Date.parse(input.reviewDueAt)))throw new EditorError("Respuesta inesperada. Consulta la versión guardada.");
 return result;
}
