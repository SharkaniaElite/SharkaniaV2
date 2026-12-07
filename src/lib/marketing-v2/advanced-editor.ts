import { supabase } from "../supabase";
import { CREATIVE_SIZES } from "./admin-model";
import type { LocalDraft } from "./admin-model";
import { PLACEMENTS } from "./core";
import type { Device, Format, PlacementKey } from "./core";
import { CAN_PERSIST_LOCAL_DRAFTS, draftPayload } from "./draft-persistence";

export const CAN_USE_ADVANCED_EDITOR=CAN_PERSIST_LOCAL_DRAFTS && import.meta.env.VITE_MARKETING_V2_ADVANCED==="true" &&
 typeof window!=="undefined" && ["http://127.0.0.1:5173","http://localhost:5173"].includes(window.location.origin);
// Release metadata uses the already role-checked RPCs and the independent DB gate.
// Never enable the local upload gateway in a production build.
export const CAN_USE_RELEASE_METADATA = !import.meta.env.DEV && import.meta.env.VITE_MARKETING_V2_ADMIN_METADATA === "true" &&
 typeof window!=="undefined" && window.location.origin==="https://sharkania.com" &&
 import.meta.env.VITE_SUPABASE_URL?.replace(/\/$/,"")==="https://nhpjzywfzljtlqaigzed.supabase.co";
// Independent opt-in; never enables the DEV gateway on the hosted site.
export const CAN_USE_RELEASE_IMAGES=CAN_USE_RELEASE_METADATA && import.meta.env.VITE_MARKETING_V2_ADMIN_IMAGES==="true";
export const CAN_SELECT_DRAFT_IMAGES=CAN_USE_RELEASE_IMAGES || (CAN_USE_ADVANCED_EDITOR && import.meta.env.VITE_MARKETING_V2_SELECTION==="true");
export type CreativeSelection={placement:PlacementKey;desktop:string|null;mobile:string|null;explicitDeviceSelection:boolean};
export type EditorialState="draft"|"paused"|"archived";
export type EditorDraft=Omit<LocalDraft,"status">&{status:EditorialState};
export type Piece={id:string;device:Device;format:Format;width:number;height:number;alt:string;checksum:string;version:number};
export type Partner={slug:string;name:string};
export type PartnerAdmin=Partner&{id:string;revision:number;active:boolean};
export type Upload={campaignId:string;expectedRevision:number;requestId:string;device:Device;format:Format;alt:string;mime:string;base64:string};
export type Receipt={id:string;campaignRevision:number;creativeRevision:number};
export class EditorError extends Error { constructor(message:string,public readonly conflict=false){super(message);} }
function guard(){if(!CAN_USE_ADVANCED_EDITOR&&!CAN_USE_RELEASE_IMAGES)throw new EditorError("Subidas y vistas privadas deshabilitadas.");}
function guardMetadata(){if(!CAN_USE_ADVANCED_EDITOR&&!CAN_USE_RELEASE_METADATA)throw new EditorError("Editor de metadatos deshabilitado.");}
const uuid=(x:unknown):x is string=>typeof x==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(x);
const rev=(x:unknown):x is number=>typeof x==="number"&&Number.isInteger(x)&&x>0;
const rec=(x:unknown):x is Record<string,unknown>=>typeof x==="object"&&x!==null&&!Array.isArray(x);
const text=(x:unknown)=>typeof x==="string"?x:"";
const utc=(x:unknown)=>{if(typeof x!=="string")return "";const d=new Date(x);return Number.isFinite(d.getTime())?d.toISOString():"";};
function dbError(error:{code?:string}|null){if(error)throw new EditorError(error.code==="40001"?"Conflicto de revisión. Conserva tus cambios y consulta la versión guardada.":"Operación rechazada o servicio local no disponible.",error.code==="40001");}
export async function readPartners():Promise<Partner[]>{
 guardMetadata();const {data,error}=await supabase.from("marketing_partners").select("slug,name").order("name");dbError(error);
 return (data??[]).filter(x=>typeof x.slug==="string"&&typeof x.name==="string");
}
function partnerAdmin(x:unknown):PartnerAdmin{
 if(!rec(x)||!uuid(x.id)||!rev(x.revision)||typeof x.slug!=="string"||typeof x.name!=="string"||typeof x.active!=="boolean")throw new EditorError("Respuesta de partner inválida.");
 return {id:x.id,slug:x.slug,name:x.name,revision:x.revision,active:x.active};
}
export async function readPartnerCatalog():Promise<PartnerAdmin[]>{
 guardMetadata();
 const {data,error}=await supabase.from("marketing_partners").select("id,slug,name,revision,active").order("name").limit(101);dbError(error);
 if(!Array.isArray(data)||data.length>100)throw new EditorError("Catálogo de partners no disponible o supera 100 registros.");
 return data.map(partnerAdmin);
}
export async function savePartner(p:{id?:string;revision?:number;slug:string;name:string}):Promise<PartnerAdmin>{
 guardMetadata();
 const {data,error}=await supabase.rpc("marketing_save_partner",{p_id:p.id??null,p_expected_revision:p.revision??null,p_slug:p.slug,p_name:p.name});
 if(error)throw new EditorError(error.code==="40001"?"El partner cambió. Consulta nuevamente el catálogo.":error.code==="23505"?"El identificador ya existe.":"No se pudo guardar el partner. Comprueba permisos y datos.");
 const r=partnerAdmin(data);if(r.active||r.slug!==p.slug||(p.id&&r.id!==p.id)||r.revision!==(p.revision??0)+1)throw new EditorError("Respuesta de partner inesperada.");
 return r;
}
export async function readEditorDrafts():Promise<EditorDraft[]>{
 guardMetadata();const {data,error}=await supabase.from("marketing_campaigns").select("id,title,summary,source_url,destination_url,starts_at,ends_at,review_due_at,revision,status,marketing_partners(slug),marketing_assignments(placement_key,content_id,category)").in("status",["draft","paused","archived"]).order("updated_at",{ascending:false}).limit(100);dbError(error);
 return ((data??[]) as unknown[]).flatMap((r):EditorDraft[]=>{
  if(!rec(r)||!uuid(r.id)||!rev(r.revision)||!rec(r.marketing_partners)||!["draft","paused","archived"].includes(text(r.status)))return [];
  const placements=(Array.isArray(r.marketing_assignments)?r.marketing_assignments:[]).flatMap((a:unknown):PlacementKey[]=>rec(a)&&a.content_id===null&&a.category===null&&typeof a.placement_key==="string"&&Object.prototype.hasOwnProperty.call(PLACEMENTS,a.placement_key)?[a.placement_key as PlacementKey]:[]);
  return [{id:r.id,persistedId:r.id,revision:r.revision,title:text(r.title),partner:text(r.marketing_partners.slug),summary:text(r.summary),sourceUrl:text(r.source_url),destinationUrl:text(r.destination_url),startsAt:utc(r.starts_at),endsAt:utc(r.ends_at),reviewDueAt:utc(r.review_due_at),placements,status:r.status as EditorialState,marketPermission:"pending"}];
 });
}
export async function saveAdvanced(d:EditorDraft):Promise<{persistedId:string;revision:number}>{
 guardMetadata();if(d.status!=="draft")throw new EditorError("No se puede editar una campaña pausada o archivada.");
 const {data,error}=await supabase.rpc("marketing_save_advanced_draft",{p_id:d.persistedId??null,p_expected_revision:d.revision??null,p_payload:draftPayload({...d,status:"draft"})});dbError(error);
 if(!rec(data)||!uuid(data.id)||!rev(data.revision))throw new EditorError("Respuesta inválida.");
 return {persistedId:data.id,revision:data.revision};
}
export async function stopAdvanced(d:EditorDraft,status:"paused"|"archived",reason:string){
 guardMetadata();if(!d.persistedId||!d.revision)throw new EditorError("Guarda primero el borrador.");
 const {data,error}=await supabase.rpc("marketing_stop_draft",{p_id:d.persistedId,p_expected_revision:d.revision,p_state:status,p_reason:reason});dbError(error);
 if(!rec(data)||data.id!==d.persistedId||!rev(data.revision)||data.status!==status)throw new EditorError("Respuesta inválida.");
 return {revision:data.revision,status};
}
export async function readPieces(campaignId:string):Promise<Piece[]>{
 guardMetadata();if(!uuid(campaignId))throw new EditorError("Campaña inválida.");
 const {data,error}=await supabase.from("marketing_creatives").select("id,device,format,width,height,alt,checksum,registration_expected_revision").eq("campaign_id",campaignId).order("registration_expected_revision",{ascending:false}).limit(101);dbError(error);
 if((data??[]).length>100)throw new EditorError("Biblioteca supera el límite de 100 piezas.");
 return ((data??[]) as unknown[]).flatMap((r):Piece[]=>{
  if(!rec(r)||!uuid(r.id)||!rev(r.registration_expected_revision)||!["desktop","mobile"].includes(text(r.device))||!Object.prototype.hasOwnProperty.call(CREATIVE_SIZES,text(r.format)))return [];
  const device=r.device as Device,format=r.format as Format,[width,height]=CREATIVE_SIZES[format][device];
  if(r.width!==width||r.height!==height)return [];
  return [{id:r.id,device,format,width,height,alt:text(r.alt),checksum:text(r.checksum),version:r.registration_expected_revision+1}];
 });
}
export async function readCreativeSelections(campaignId:string):Promise<CreativeSelection[]>{
 guard();if(!CAN_SELECT_DRAFT_IMAGES||!uuid(campaignId))throw new EditorError("Selección privada deshabilitada.");
 const {data,error}=await supabase.from("marketing_assignments").select("placement_key,desktop_creative_id,mobile_creative_id,explicit_device_selection").eq("campaign_id",campaignId).is("content_id",null).is("category",null).limit(15);dbError(error);
 if(!Array.isArray(data)||data.length>14)throw new EditorError("Ubicaciones inválidas.");
 return (data as unknown[]).map(r=>{
  if(!rec(r)||typeof r.placement_key!=="string"||!Object.prototype.hasOwnProperty.call(PLACEMENTS,r.placement_key)||
   typeof r.explicit_device_selection!=="boolean"||!(r.desktop_creative_id===null||uuid(r.desktop_creative_id))||!(r.mobile_creative_id===null||uuid(r.mobile_creative_id)))throw new EditorError("Selección inválida.");
  return {placement:r.placement_key as PlacementKey,desktop:r.desktop_creative_id,mobile:r.mobile_creative_id,explicitDeviceSelection:r.explicit_device_selection};
 });
}
export async function selectDraftCreative(d:EditorDraft,placement:PlacementKey,device:Device,id:string|null):Promise<number>{
 guard();if(!CAN_SELECT_DRAFT_IMAGES||!d.persistedId||!d.revision||d.status!=="draft"||!d.placements.includes(placement)||!(id===null||uuid(id)))throw new EditorError("Guarda primero el borrador y su ubicación.");
 const {data,error}=await supabase.rpc("marketing_select_draft_creative",{p_campaign:d.persistedId,p_expected_revision:d.revision,p_placement:placement,p_device:device,p_creative:id});dbError(error);
 if(!rec(data)||data.id!==d.persistedId||data.revision!==d.revision+1)throw new EditorError("Respuesta inválida; recarga el borrador.",true);
 return data.revision as number;
}
async function request(path:string,body?:Upload){
 guard();const {data,error}=await supabase.auth.getSession();
 if(error||!data.session?.access_token)throw new EditorError("Inicia sesión nuevamente.");
 const hosted=CAN_USE_RELEASE_IMAGES;
 const endpoint=hosted?"https://nhpjzywfzljtlqaigzed.supabase.co/functions/v1/marketing-v2-creative":"/__marketing-v2";
 const key=import.meta.env.VITE_SUPABASE_ANON_KEY;
 if(hosted&&!key)throw new EditorError("Configuración pública de Supabase no disponible.");
 const r=await fetch(endpoint+path,{method:body?"POST":"GET",headers:{Authorization:"Bearer "+data.session.access_token,...(hosted?{apikey:key}:{}),...(body?{"Content-Type":"application/json"}:{})},body:body?JSON.stringify(body):undefined,credentials:"omit",cache:"no-store",redirect:"error",referrerPolicy:"no-referrer",...(hosted?{signal:AbortSignal.timeout(25000)}:{})});
 if(!r.ok)throw new EditorError(r.status===409?"Conflicto de revisión u operación. Consulta la versión guardada o reintenta exactamente la misma subida.":r.status===422?"Imagen rechazada: comprueba formato, dimensiones y animación.":r.status===403||r.status===401?"Acceso denegado.":"Servicio privado no disponible o solicitud rechazada.",r.status===409);
 return r;
}
export async function makeUpload(d:EditorDraft,file:File,device:Device,format:Format,alt:string):Promise<Upload>{
 guard();if(!d.persistedId||!d.revision||d.status!=="draft")throw new EditorError("Guarda primero el borrador.");
 if(file.size<1||file.size>2097152||!(CAN_USE_RELEASE_IMAGES?["image/png","image/webp"]:["image/png","image/jpeg","image/webp"]).includes(file.type)||!alt.trim()||alt.trim().length>300)throw new EditorError("Archivo o texto alternativo inválido.");
 const bytes=new Uint8Array(await file.arrayBuffer());let binary="";
 for(let i=0;i<bytes.length;i+=16384)binary+=String.fromCharCode(...bytes.subarray(i,i+16384));
 return {campaignId:d.persistedId,expectedRevision:d.revision,requestId:crypto.randomUUID(),device,format,alt:alt.trim(),mime:file.type,base64:btoa(binary)};
}
export async function uploadPiece(input:Upload):Promise<Receipt>{
 const r=await request("/creatives",input),data:unknown=await r.json();
 if(!rec(data)||!uuid(data.id)||!rev(data.campaignRevision)||!rev(data.creativeRevision)||data.campaignRevision!==input.expectedRevision+1)throw new EditorError("Respuesta de subida inválida; reintenta la misma operación.");
 return {id:data.id,campaignRevision:data.campaignRevision,creativeRevision:data.creativeRevision};
}
export async function previewPiece(id:string):Promise<Blob>{
 if(!uuid(id))throw new EditorError("Creatividad inválida.");
 const r=await request("/creatives/"+id);
 if(r.headers.get("content-type")!=="image/png")throw new EditorError("Formato de vista previa inesperado.");
 const blob=await r.blob();if(!blob.size||blob.size>2097152)throw new EditorError("Vista previa inválida.");
 return blob;
}
export async function reconcileDraft(id:string):Promise<{registered:number;unregistered:number;missing:string[]}>{
 if(!uuid(id))throw new EditorError("Campaña inválida.");
 const r=await request("/reconcile/"+id),d:unknown=await r.json();
 if(!rec(d)||typeof d.registered!=="number"||typeof d.unregistered!=="number"||!Array.isArray(d.missing)||!d.missing.every(uuid)||d.deleted!==0)throw new EditorError("Informe inválido.");
 return {registered:d.registered,unregistered:d.unregistered,missing:d.missing};
}
