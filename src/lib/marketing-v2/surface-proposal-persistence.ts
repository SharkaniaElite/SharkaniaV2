// Admin-only exact reviewed context proposals. No public transport import.
import {supabase} from "../supabase";
import {CAN_USE_EDITORIAL_DRAFTS} from "./editorial-persistence";
import {EditorError} from "./advanced-editor";
import type {EditorDraft} from "./advanced-editor";
import {reviewedFamily} from "./surface-review-persistence";
import type {ReviewedFamily} from "./surface-review-persistence";
const slots={tournament:"tournament_info",club:"club_info",league:"league_info",education:"education_end",promotion_detail:"promotion_detail"} as const;
export type SurfaceProposalInput={priority:number;desktop:string|null;mobile:string|null};
export type SurfaceProposal={path:string;family:ReviewedFamily;placement:typeof slots[ReviewedFamily];contextRevision:number;campaignRevision:number;partnerSlug:string|null;eligible:boolean;proposal:(SurfaceProposalInput&{id:string;contextRevision:number})|null};
const rec=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==="object"&&!Array.isArray(x);
const uuid=(x:unknown):x is string=>typeof x==="string"&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(x);
const rev=(x:unknown):x is number=>typeof x==="number"&&Number.isInteger(x)&&x>=1&&x<=2147483647;
const priority=(x:unknown):x is number=>typeof x==="number"&&Number.isInteger(x)&&x>=0&&x<=100;
function guard(d:EditorDraft,path:string){if(!CAN_USE_EDITORIAL_DRAFTS||!uuid(d.persistedId)||!rev(d.revision)||d.status!=="draft"||!reviewedFamily(path))throw new EditorError("Consulta un borrador guardado y una ruta revisada.");}
function error(e:{code?:string}|null){if(e)throw new EditorError(e.code==="40001"?"Cambió la revisión de campaña o contexto. Vuelve a consultar.":e.code==="42501"?"Propuesta no editable o edición privada deshabilitada.":"Propuesta rechazada: revisa vigencia, partner, ruta y piezas.",e.code==="40001");}
function parse(v:unknown,path:string,d:EditorDraft):SurfaceProposal{
 const family=reviewedFamily(path);
 if(!family||!rec(v)||v.path!==path||v.family!==family||v.placement!==slots[family]||!rev(v.contextRevision)||v.campaignRevision!==d.revision||!rev(v.campaignRevision)||typeof v.eligible!=="boolean"||!(v.partnerSlug===null||typeof v.partnerSlug==="string"&&/^[a-z0-9]+(-[a-z0-9]+)*$/.test(v.partnerSlug)))throw new EditorError("Respuesta de propuesta inválida.");
 const p=v.proposal;
 if(p!==null&&(!rec(p)||!uuid(p.id)||!rev(p.contextRevision)||!priority(p.priority)||!(p.desktop===null||uuid(p.desktop))||!(p.mobile===null||uuid(p.mobile))))throw new EditorError("Respuesta de asignación inválida.");
 return {path,family,placement:slots[family],contextRevision:v.contextRevision,campaignRevision:v.campaignRevision,partnerSlug:v.partnerSlug,eligible:v.eligible,proposal:p===null?null:p as SurfaceProposal["proposal"]};
}
export async function readSurfaceProposal(d:EditorDraft,path:string):Promise<SurfaceProposal|null>{
 guard(d,path);const r=await supabase.rpc("marketing_read_surface_proposal",{p_campaign:d.persistedId,p_expected_revision:d.revision,p_path:path});error(r.error);
 return r.data===null?null:parse(r.data,path,d);
}
export async function saveSurfaceProposal(d:EditorDraft,scope:SurfaceProposal,input:SurfaceProposalInput,remove:boolean,reason:string,confirmed:boolean):Promise<number>{
 guard(d,scope.path);
 if(scope.campaignRevision!==d.revision||!rev(scope.contextRevision)||!priority(input.priority)||!(input.desktop===null||uuid(input.desktop))||!(input.mobile===null||uuid(input.mobile))||!confirmed||!reason.trim()||reason.trim().length>500||(remove?!scope.proposal:!scope.eligible))throw new EditorError("Revisa y confirma la propuesta exacta.");
 const r=await supabase.rpc("marketing_save_surface_proposal",{p_campaign:d.persistedId,p_expected_revision:d.revision,p_path:scope.path,p_context_revision:scope.contextRevision,p_priority:input.priority,p_desktop:remove?null:input.desktop,p_mobile:remove?null:input.mobile,p_remove:remove,p_reason:reason.trim(),p_confirmed:confirmed});error(r.error);
 if(!rec(r.data)||r.data.id!==d.persistedId||r.data.revision!==d.revision!+1||!rev(r.data.revision)||!uuid(r.data.assignmentId)||r.data.removed!==remove||scope.proposal&&r.data.assignmentId!==scope.proposal.id)throw new EditorError("Respuesta inesperada. Consulta la campaña antes de repetir.",true);
 return r.data.revision;
}
