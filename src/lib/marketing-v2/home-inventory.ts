import { PLACEMENTS } from "./core";
import { CREATIVE_SIZES } from "./admin-model";
import type { Device } from "./core";
import type { CreativeSelection, EditorDraft, Piece } from "./advanced-editor";

export const HOME_PLACEMENTS = ["home_featured","home_directory"] as const;
export type HomePlacement = typeof HOME_PLACEMENTS[number];
type CatalogEntry=Pick<EditorDraft,"id"|"persistedId"|"title"|"partner"|"status"|"placements">;

// One saved campaign may propose both canonical locations. Never deduplicate by partner:
// separate private campaigns are not simultaneous public placements.
export function homeGroups<T extends CatalogEntry>(catalog:readonly T[]){
 const saved=catalog.filter(c=>!!c.persistedId);
 return HOME_PLACEMENTS.map(placement=>({placement,campaigns:saved.filter(c=>c.placements.includes(placement))}));
}
export function homeFormat(placement:HomePlacement,device:Device){
 const format=PLACEMENTS[placement].format;
 const [width,height]=CREATIVE_SIZES[format][device];
 return {format,width,height};
}
export function homeCompatible(piece:Piece,placement:HomePlacement,device:Device){
 const {format,width,height}=homeFormat(placement,device);
 return piece.device===device&&piece.format===format&&piece.width===width&&piece.height===height;
}
export function homeSelection(placement:HomePlacement,device:Device,selections:readonly CreativeSelection[],pieces:readonly Piece[]){
 const rows=selections.filter(s=>s.placement===placement);
 if(rows.length===0)return {kind:"no_proposal"} as const;
 const row=rows[0];
 if(rows.length!==1||!row)return {kind:"unavailable"} as const;
 if(!row.explicitDeviceSelection)return {kind:"implicit"} as const;
 const id=row[device];
 if(id===null)return {kind:"empty"} as const;
 const matches=pieces.filter(p=>p.id===id);
 const piece=matches[0];
 if(matches.length!==1||!piece||!homeCompatible(piece,placement,device))return {kind:"unavailable"} as const;
 return {kind:"selected",piece} as const;
}
