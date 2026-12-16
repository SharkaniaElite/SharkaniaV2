import type { BannersConfig } from "../api/site-settings";
import type { Device, Format, PlacementKey } from "./core";

export const ADMIN_PREVIEW_ONLY = true;
export type LegacySlot = keyof BannersConfig["slots"];
export const LEGACY_MAP: Readonly<Record<LegacySlot, PlacementKey | null>> = {
  top_global: null, super_left: "home_featured", super_right: "home_featured",
  grid_1: "home_directory", grid_2: "home_directory", grid_3: "home_directory", grid_4: "home_directory",
  mid: "article_mid", final: "article_end", ignition_article_mid: "article_mid",
  ignition_article_final: "article_end", sidebar: "article_sidebar",
};
export const CREATIVE_SIZES: Readonly<Record<Format, Readonly<Record<Device, readonly [number, number]>>>> = {
  billboard: { desktop: [970,250], mobile: [640,200] },
  compact: { desktop: [728,90], mobile: [320,100] },
  rectangle: { desktop: [300,250], mobile: [300,250] },
  card: { desktop: [720,405], mobile: [720,405] },
};
const LEGACY_FORMAT: Readonly<Record<LegacySlot, Format | null>> = {
  top_global:null, super_left:"compact",super_right:"compact",grid_1:"card",grid_2:"card",grid_3:"card",grid_4:"card",
  mid:"billboard",final:"billboard",ignition_article_mid:"billboard",ignition_article_final:"billboard",sidebar:"rectangle",
};
export interface LegacyRow {
  slot: LegacySlot; device: Device; suggestedPlacement: PlacementKey | null; label: string;
  partner: string | null; enabled: boolean; dimensions: string; reviewedOn: string | null;
  reviewBy: string | null; exclusive: boolean; issues: string[]; disposition: "draft" | "empty";
}
export function isHttps(value: string): boolean {
  try { const url = new URL(value); return url.protocol === "https:" && !url.username && !url.password && !url.port; }
  catch { return false; }
}
function validDay(s: string | undefined): boolean {
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const date = new Date(s + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0,10) === s;
}
/** Read-only inventory. No migration, no implicit permissions, no legacy activation. */
export function inspectLegacy(config: BannersConfig, today: string): LegacyRow[] {
  return (Object.keys(LEGACY_MAP) as LegacySlot[]).flatMap(slot => {
    const pair = config.slots[slot];
    return (["desktop","mobile"] as const).map(device => {
      const b = pair?.[device];
      const populated = !!(b?.src || b?.href);
      const issues: string[] = [];
      const format = LEGACY_FORMAT[slot];
      const expected = format ? CREATIVE_SIZES[format][device] : null;
      if (!populated) issues.push("Sin imagen/enlace");
      else {
        if (!b?.src || !b.href) issues.push("Imagen o destino incompleto");
        if (!b?.partner_id) issues.push("Sala sin identificar");
        if (!b?.source_url || !isHttps(b.source_url)) issues.push("Fuente pendiente");
        if (!validDay(b?.verified_on) || !validDay(b?.review_by) || !validDay(today) ||
            (b?.verified_on ?? "") > today || (b?.review_by ?? "") < today ||
            (b?.verified_on ?? "") > (b?.review_by ?? "")) issues.push("Revisión pendiente o vencida");
        if (!expected || b?.width !== expected[0] || b?.height !== expected[1]) issues.push("Formato por revisar");
        if (slot === "sidebar" && device === "mobile") issues.push("No se admite sidebar móvil");
        if (b?.us_src || b?.us_href) issues.push("Variante territorial histórica: no importar automáticamente");
        if (b?.partner_id === "wptglobal" && /ignition/i.test(b.label)) issues.push("Nombre no coincide con sala");
        if (pair?.enabled === false) issues.push("Desactivado en legacy");
        issues.push("Permiso legal y vigencia oficial sin confirmar");
      }
      return {slot, device, suggestedPlacement: LEGACY_MAP[slot], label: b?.label ?? "", partner: b?.partner_id ?? null,
        enabled: pair?.enabled !== false, dimensions: b ? b.width+" × "+b.height : "—", reviewedOn:b?.verified_on??null,
        reviewBy:b?.review_by??null, exclusive:slot.startsWith("ignition_article_"), issues, disposition:populated?"draft":"empty"};
    });
  });
}
export interface LocalDraft {
  id: string; persistedId?: string; revision?: number; title: string; partner: string; summary: string; sourceUrl: string; destinationUrl: string;
  startsAt: string; endsAt: string; reviewDueAt: string; placements: PlacementKey[];
  status: "draft"; marketPermission: "pending";
}
export function newDraft(id: string): LocalDraft {
  return {id,title:"",partner:"",summary:"",sourceUrl:"",destinationUrl:"",startsAt:"",endsAt:"",reviewDueAt:"",
    placements:[],status:"draft",marketPermission:"pending"};
}
export function draftIssues(d: LocalDraft): string[] {
  const issues = ["Permiso territorial y revisión jurídica pendientes"];
  if (!d.title.trim()) issues.push("Falta título");
  if (!d.partner.trim()) issues.push("Falta sala");
  if (!isHttps(d.sourceUrl)) issues.push("Fuente HTTPS pendiente");
  if (!isHttps(d.destinationUrl)) issues.push("Destino HTTPS pendiente");
  if (!d.startsAt || !d.endsAt || d.startsAt >= d.endsAt) issues.push("Vigencia oficial pendiente");
  if (!d.reviewDueAt) issues.push("Fecha de revisión pendiente");
  if (!d.placements.length) issues.push("Sin ubicación propuesta");
  return issues;
}
