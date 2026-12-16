import type { PlacementKey } from "./core";

export const PLACEMENT_LABELS: Readonly<Record<PlacementKey,string>> = {
 home_featured:"Inicio · Destacado",home_directory:"Inicio · Directorio",
 ranking_info:"Ranking · Bloque informativo",calendar_info:"Calendario · Bloque informativo",
 tournament_info:"Torneo · Bloque informativo",club_info:"Club · Bloque informativo",league_info:"Liga · Bloque informativo",
 news_directory:"Noticias · Directorio",article_mid:"Artículo · Mitad",article_end:"Artículo · Final",
 article_sidebar:"Artículo · Lateral (solo PC)",education_end:"Contenido educativo · Final",
 promotion_directory:"Promociones · Directorio",promotion_detail:"Promoción · Detalle",
};
const chile = new Intl.DateTimeFormat("en-GB",{timeZone:"America/Santiago",calendar:"gregory",numberingSystem:"latn",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
export function chileLocal(iso:string):string {
 if(!iso||!Number.isFinite(Date.parse(iso)))return "";
 const p=Object.fromEntries(chile.formatToParts(new Date(iso)).map(({type,value})=>[type,value]));
 return p.year+"-"+p.month+"-"+p.day+"T"+p.hour+":"+p.minute;
}
// Discover offsets on both sides of the local date, then round-trip each candidate.
export function chileInstants(local:string):string[] {
 if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local))return [];
 const wall=Date.parse(local+":00Z");
 if(!Number.isFinite(wall)||new Date(wall).toISOString().slice(0,16)!==local)return [];
 const offsets=new Set<number>();
 for(const hours of [-48,-24,0,24,48]){
  const sample=wall+hours*3600000;
  const represented=Date.parse(chileLocal(new Date(sample).toISOString())+":00Z");
  offsets.add(represented-sample);
 }
 return [...offsets].map(offset=>new Date(wall-offset).toISOString()).filter(iso=>chileLocal(iso)===local).sort();
}
