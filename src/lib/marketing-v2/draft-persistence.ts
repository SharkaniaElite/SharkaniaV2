import { supabase } from "../supabase";
import { PLACEMENTS } from "./core";
import type { PlacementKey } from "./core";
import type { LocalDraft } from "./admin-model";

export function localDraftPersistenceEnabled(dev: boolean, flag: unknown, url: unknown): boolean {
  if (!dev || flag !== "true" || typeof url !== "string") return false;
  try {
    const u = new URL(url);
    return u.protocol === "http:" && ["localhost","127.0.0.1"].includes(u.hostname) &&
      u.port === "54321" && !u.username && !u.password && u.pathname === "/" && !u.search && !u.hash;
  } catch { return false; }
}
export const CAN_PERSIST_LOCAL_DRAFTS = localDraftPersistenceEnabled(import.meta.env.DEV,import.meta.env.VITE_MARKETING_V2_DRAFTS,import.meta.env.VITE_SUPABASE_URL);
function guard() { if (!CAN_PERSIST_LOCAL_DRAFTS) throw new Error("Persistencia disponible únicamente en Supabase local aislado."); }
function record(x: unknown): x is Record<string,unknown> { return typeof x==="object" && x!==null && !Array.isArray(x); }
function str(x: unknown): string { return typeof x==="string"?x:""; }
function utc(x: unknown): string {
  if (typeof x!=="string") return "";
  const d = new Date(x);
  return Number.isFinite(d.getTime())?d.toISOString():"";
}
function revision(x: unknown): x is number { return typeof x==="number" && Number.isInteger(x) && x>0; }
export function draftPayload(d: LocalDraft) {
  return {title:d.title,partner:d.partner,summary:d.summary,sourceUrl:d.sourceUrl,destinationUrl:d.destinationUrl,
    startsAt:d.startsAt,endsAt:d.endsAt,reviewDueAt:d.reviewDueAt,placements:d.placements};
}
export async function persistDraft(d: LocalDraft): Promise<{persistedId:string;revision:number}> {
  guard();
  const {data,error}=await supabase.rpc("marketing_save_draft",{p_id:d.persistedId??null,p_expected_revision:d.revision??null,p_payload:draftPayload(d)});
  if(error) throw new Error(error.code==="40001"?"Conflicto de versión: consulta el borrador guardado antes de modificarlo.":error.message);
  if(!record(data)||typeof data.id!=="string"||!revision(data.revision)) throw new Error("Respuesta de guardado inválida.");
  return {persistedId:data.id,revision:data.revision};
}
export async function readLocalDrafts(): Promise<LocalDraft[]> {
  guard();
  const {data,error}=await supabase.from("marketing_campaigns").select("id,title,summary,source_url,destination_url,starts_at,ends_at,review_due_at,revision,marketing_partners(slug),marketing_assignments(placement_key)").eq("status","draft").order("created_at",{ascending:false}).limit(100);
  if(error) throw new Error(error.message);
  const rows: unknown[]=Array.isArray(data)?data:[];
  return rows.flatMap((r):LocalDraft[]=>{
    if(!record(r)||typeof r.id!=="string"||!revision(r.revision)||!record(r.marketing_partners))return [];
    const placements: PlacementKey[]=(Array.isArray(r.marketing_assignments)?r.marketing_assignments:[]).flatMap((a:unknown)=>{
      if(!record(a)||typeof a.placement_key!=="string"||!Object.prototype.hasOwnProperty.call(PLACEMENTS,a.placement_key))return [];
      return [a.placement_key as PlacementKey];
    });
    return [{id:"db-"+r.id,persistedId:r.id,revision:r.revision,title:str(r.title),partner:str(r.marketing_partners.slug),
      summary:str(r.summary),sourceUrl:str(r.source_url),destinationUrl:str(r.destination_url),startsAt:utc(r.starts_at),
      endsAt:utc(r.ends_at),reviewDueAt:utc(r.review_due_at),placements,status:"draft",marketPermission:"pending"}];
  });
}
