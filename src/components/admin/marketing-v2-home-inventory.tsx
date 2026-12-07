import { HOME_PLACEMENTS, homeGroups, homeFormat, homeCompatible, homeSelection } from "../../lib/marketing-v2/home-inventory";
import { PLACEMENT_LABELS } from "../../lib/marketing-v2/admin-ux";
import type { CreativeSelection, EditorDraft, Piece } from "../../lib/marketing-v2/advanced-editor";

const devices=["desktop","mobile"] as const;
const deviceLabel={desktop:"Escritorio",mobile:"Móvil"};
const stateLabel={draft:"Borrador",paused:"Pausada",archived:"Archivada"};
const selectionLabel={no_proposal:"Sin propuesta guardada",implicit:"Sin selección explícita",empty:"Sin imagen (selección explícita)",unavailable:"Selección no disponible; revisar sin sustituir"};

export function MarketingV2HomeInventory({catalog,draft,pieces,selections,saved,navigationBlocked,onOpen}:{
 catalog:readonly EditorDraft[];draft:EditorDraft;pieces:readonly Piece[];selections:readonly CreativeSelection[];
 saved:boolean;navigationBlocked:boolean;onOpen:(id:string)=>void;
}){
 const groups=homeGroups(catalog);
 return <details className="min-w-0 rounded-lg border border-sk-border-2 p-3 space-y-3" aria-label="Inventario privado de inicio">
  <summary className="cursor-pointer font-semibold text-sk-text-1">Inventario privado de inicio</summary>
  <p className="text-sm text-sk-text-2">Dos ubicaciones canónicas. El límite público de inicio sigue siendo dos bloques, uno por ubicación, sin repetir sala. Las campañas de este inventario son alternativas privadas, no espacios adicionales ni una previsión de publicación.</p>
  <p className="text-sm text-sk-text-2">Usa una campaña por par de piezas que necesite una selección independiente. Conserva las versiones y sus metadatos en la biblioteca privada. Un formato incompatible se conserva sin asignarlo; nunca se recorta ni se convierte automáticamente. Las tarjetas del destacado antiguo no equivalen al destacado compacto.</p>
  <p className="text-sm text-sk-text-2">Catálogo consultado (hasta 100 campañas guardadas); no es un total global ni incluye propuestas sin guardar. Para actualizarlo, usa Consultar catálogo.</p>
  <div className="grid min-w-0 gap-3 sm:grid-cols-2">{groups.map(({placement,campaigns})=><div key={placement} className="min-w-0 rounded-lg border border-sk-border-2 p-3">
   <h4 className="font-semibold text-sk-text-1">{PLACEMENT_LABELS[placement]} · {campaigns.length} propuestas guardadas</h4>
   <p className="text-sm text-sk-text-2">{devices.map(d=>{const f=homeFormat(placement,d);return deviceLabel[d]+" "+f.width+"×"+f.height;}).join(" · ")}</p>
   <ul className="space-y-2">{campaigns.map(c=><li key={c.id} className="break-words text-sm text-sk-text-1">
    <button type="button" className="max-w-full break-words text-left text-sk-accent disabled:opacity-40" disabled={navigationBlocked||c.id===draft.id} onClick={()=>{if(c.persistedId)onOpen(c.persistedId);}}>Abrir {c.title||"Sin título"}</button>
    <p className="text-sk-text-2">{c.partner} · {stateLabel[c.status]}{c.id===draft.id?" · abierta":""}</p>
   </li>)}</ul>
   {campaigns.length===0&&<p className="text-sm text-sk-text-2">Sin propuestas en el catálogo.</p>}
  </div>)}</div>
  {saved&&draft.persistedId?<div className="space-y-2">
   <h4 className="font-semibold text-sk-text-1">Campaña abierta · selección de inicio guardada</h4>
   <p className="text-sm text-sk-text-2">Edita únicamente desde Imágenes por ubicación. Los dispositivos no se sustituyen entre sí. Las piezas sin selección siguen en la biblioteca.</p>
   <div className="grid min-w-0 gap-2 sm:grid-cols-2">{HOME_PLACEMENTS.map(p=><div key={p} className="min-w-0 rounded-lg border border-sk-border-2 p-2"><p className="font-semibold text-sk-text-1">{PLACEMENT_LABELS[p]}</p>{devices.map(d=>{
    const selected=homeSelection(p,d,selections,pieces);
    const count=pieces.filter(k=>homeCompatible(k,p,d)).length;
    return <p key={d} className="break-words text-sm text-sk-text-2">{deviceLabel[d]} · {selected.kind==="selected"?"v"+selected.piece.version+" · "+selected.piece.alt:selectionLabel[selected.kind]} · {count} piezas compatibles en biblioteca</p>;
   })}</div>)}</div>
   <p className="text-sm text-sk-text-2">Los metadatos y destinos por pieza se gestionan en Editorial por pieza y artículo, sin heredar códigos ni abrir destinos.</p>
  </div>:<p className="text-sm text-sk-text-2">Abre una campaña guardada sin cambios pendientes para revisar sus selecciones.</p>}
 </details>;
}
