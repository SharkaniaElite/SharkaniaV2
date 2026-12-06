import { useRef, useState } from "react";
import { CAN_USE_ADVANCED_EDITOR } from "../../lib/marketing-v2/advanced-editor";
import { MarketingV2AdvancedEditor } from "./marketing-v2-advanced-editor";
import { MarketingLegacyDryRun } from "./marketing-v2-legacy-dry-run";
import type { BannersConfig } from "../../lib/api/site-settings";
import { PLACEMENTS } from "../../lib/marketing-v2/core";
import type { Device, Format, PlacementKey } from "../../lib/marketing-v2/core";
import { CREATIVE_SIZES, draftIssues, inspectLegacy, newDraft } from "../../lib/marketing-v2/admin-model";
import type { LocalDraft } from "../../lib/marketing-v2/admin-model";
import { CAN_PERSIST_LOCAL_DRAFTS, persistDraft, readLocalDrafts } from "../../lib/marketing-v2/draft-persistence";

type LocalCreative = { id: string; draftId: string; device: Device; format: Format; src: string; name: string; width: number; height: number };
const field = "w-full rounded-lg border border-sk-border-2 bg-sk-bg-1 p-2 text-sk-text-1";
const action = "rounded-lg border border-sk-border-2 px-3 py-2 text-sm text-sk-accent";
const labels: Record<PlacementKey,string> = {
  home_featured:"Inicio · Destacado",home_directory:"Inicio · Directorio",ranking_info:"Ranking",calendar_info:"Calendario",
  tournament_info:"Torneo",club_info:"Club",league_info:"Liga",news_directory:"Noticias",article_mid:"Artículo · Intermedio",
  article_end:"Artículo · Final",article_sidebar:"Artículo · Lateral",education_end:"Educación",promotion_directory:"Directorio",
  promotion_detail:"Ficha de promoción",
};
const allowedFormats: Format[] = ["billboard","compact","rectangle","card"];
/** Development-only local editor. No network writes, no persistent browser storage, no public rendering. */
export function MarketingV2AdminPreview({legacy}:{legacy:BannersConfig}) {
  return CAN_USE_ADVANCED_EDITOR?<><MarketingV2AdvancedEditor/><MarketingLegacyDryRun/></>:<MarketingV2AdminPrototype legacy={legacy}/>;
}
function MarketingV2AdminPrototype({ legacy }: { legacy: BannersConfig }) {
  const serial = useRef(1);
  const [drafts,setDrafts] = useState<LocalDraft[]>([newDraft("draft-1")]);
  const [selected,setSelected] = useState("draft-1");
  const [creatives,setCreatives] = useState<LocalCreative[]>([]);
  const [device,setDevice] = useState<Device>("desktop");
  const [format,setFormat] = useState<Format>("billboard");
  const [message,setMessage] = useState("");
  const [showLegacy,setShowLegacy] = useState(false);
  const [busy,setBusy] = useState(false);
  const draft = drafts.find(d=>d.id===selected) ?? drafts[0];
  if (!draft) return <p role="alert" className="text-sm text-sk-text-3">No hay un borrador disponible. Recarga la vista de desarrollo.</p>;
  const rows = inspectLegacy(legacy,new Intl.DateTimeFormat("en-CA",{timeZone:"America/Santiago",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date()));
  const [width,height] = CREATIVE_SIZES[format][device];
  const preview = creatives.find(c=>c.draftId===draft.id && c.device===device && c.format===format);
  const update = (patch: Partial<LocalDraft>) => !busy && setDrafts(all=>all.map(d=>d.id===draft.id?{...d,...patch,status:"draft",marketPermission:"pending"}:d));
  function create(copy: boolean) {
    if (!draft) return;
    const id = "draft-"+ ++serial.current;
    const next = copy ? {...draft,id,persistedId:undefined,revision:undefined,title:draft.title+" (copia)",startsAt:"",endsAt:"",reviewDueAt:"",placements:[],status:"draft" as const,marketPermission:"pending" as const} : newDraft(id);
    setDrafts(all=>[...all,next]);setSelected(id);setMessage("");
  }
  async function saveLocal() {
    if (!draft || busy || !CAN_PERSIST_LOCAL_DRAFTS) return;
    setBusy(true);setMessage("");
    try {
      const saved=await persistDraft(draft);
      setDrafts(all=>all.map(d=>d.id===draft.id?{...d,...saved}:d));
      setMessage("Metadatos guardados en Supabase local. No se publicaron ni subieron imágenes.");
    } catch(e) {setMessage(e instanceof Error?e.message:"Error de guardado local.");} finally {setBusy(false);}
  }
  async function loadLocal() {
    if (busy || !CAN_PERSIST_LOCAL_DRAFTS) return;
    setBusy(true);setMessage("");
    try {
      const saved=await readLocalDrafts();
      setDrafts(all=>[...all,...saved.filter(d=>!all.some(x=>x.persistedId===d.persistedId))]);
      setMessage("Borradores guardados consultados. No se reemplazaron los cambios abiertos.");
    } catch(e) {setMessage(e instanceof Error?e.message:"Error de lectura local.");} finally {setBusy(false);}
  }
  async function addFile(file: File | undefined) {
    if (!draft || !file || busy) return;
    setMessage("");
    if (!["image/png","image/jpeg","image/webp"].includes(file.type) || file.size > 2*1024*1024) {
      setMessage("Usa PNG, JPEG o WebP de hasta 2 MB.");return;
    }
    setBusy(true);
    try {
      const bitmap = await createImageBitmap(file);
      const actualWidth=bitmap.width,actualHeight=bitmap.height;bitmap.close();
      if (actualWidth!==width || actualHeight!==height) {
        setMessage("Dimensiones reales "+actualWidth+" × "+actualHeight+". Se requieren "+width+" × "+height+".");return;
      }
      const src = await new Promise<string>((resolve,reject)=>{
        const reader=new FileReader();reader.onload=()=>typeof reader.result==="string"?resolve(reader.result):reject(new Error("Archivo inválido"));
        reader.onerror=()=>reject(new Error("No se pudo leer"));reader.readAsDataURL(file);
      });
      const id="creative-"+ ++serial.current;
      setCreatives(all=>[...all.filter(c=>!(c.draftId===draft.id && c.device===device && c.format===format)),
        {id,draftId:draft.id,device,format,src,name:file.name,width,height}]);
      setMessage("Creatividad comprobada localmente. No subida ni aprobada.");
    } catch {setMessage("No se pudo decodificar la imagen.");} finally {setBusy(false);}
  }
  return <section className="space-y-5 rounded-xl border border-sk-border-2 bg-sk-bg-2 p-4 sm:p-6">
    <header>
      <h2 className="text-xl font-bold text-sk-text-1">Centro de promociones V2</h2>
      <p className="text-sm text-sk-text-3">Vista de desarrollo · publicación desactivada. Los cambios no guardados y las imágenes locales se pierden al recargar.</p>
    </header>
    <div className="flex flex-wrap gap-2">
      <button type="button" className={action} onClick={()=>create(false)} disabled={busy}>Nuevo borrador</button>
      <button type="button" className={action} onClick={()=>create(true)} disabled={busy}>Duplicar sin aprobación</button>
      {CAN_PERSIST_LOCAL_DRAFTS && <>
        <button type="button" className={action} onClick={()=>void saveLocal()} disabled={busy}>Guardar metadatos localmente</button>
        <button type="button" className={action} onClick={()=>void loadLocal()} disabled={busy}>Consultar borradores guardados</button>
      </>}
      <button type="button" className={action} onClick={()=>setShowLegacy(v=>!v)}>{showLegacy?"Ocultar":"Ver"} diagnóstico legacy</button>
    </div>
    {showLegacy && <div className="overflow-x-auto">
      <p className="text-sm text-sk-text-3 mb-2">Simulación de {rows.length} variantes. No importa ni modifica registros; ninguna variante recibe permiso automático.</p>
      <table className="w-full text-left text-xs text-sk-text-1"><thead><tr>{["Espacio","Dispositivo","Sala","Formato","Diagnóstico"].map(t=><th key={t} className="p-2">{t}</th>)}</tr></thead>
        <tbody>{rows.map(r=><tr key={r.slot+":"+r.device} className="border-t border-sk-border-2">
          <td className="p-2">{r.slot}{r.exclusive?" · exclusivo":""}</td><td className="p-2">{r.device}</td>
          <td className="p-2">{r.partner??"—"}</td><td className="p-2">{r.dimensions}</td>
          <td className="p-2">{r.disposition==="draft"?"Borrador":"Vacío"} · {r.issues.join("; ")}</td>
        </tr>)}</tbody></table>
    </div>}
    <label className="block text-sm text-sk-text-1">Borradores
      <select className={field} value={draft.id} onChange={e=>setSelected(e.target.value)} disabled={busy}>
        {drafts.map(d=><option key={d.id} value={d.id}>{d.title||"Sin título"} · {d.persistedId?"Guardado v"+d.revision:d.id}</option>)}
      </select>
    </label>
    <div className="grid gap-3 sm:grid-cols-2">
      {([{key:"title",label:"Título"},{key:"partner",label:"Sala (identificador provisional)"},{key:"sourceUrl",label:"Fuente oficial HTTPS"},{key:"destinationUrl",label:"Destino HTTPS"},{key:"summary",label:"Resumen factual"},{key:"startsAt",label:"Inicio oficial UTC (ISO)"},{key:"endsAt",label:"Fin oficial UTC (ISO)"},{key:"reviewDueAt",label:"Próxima revisión UTC (ISO)"}] as const).map(f=>
        <label key={f.key} className="block text-sm text-sk-text-1">{f.label}
          <input className={field} value={draft[f.key]} onChange={e=>update({[f.key]:e.target.value})}/>
        </label>)}
    </div>
    <fieldset className="space-y-2"><legend className="font-bold text-sk-text-1">Ubicaciones propuestas</legend>
      <div className="grid gap-2 sm:grid-cols-2">{(Object.keys(PLACEMENTS) as PlacementKey[]).map(p=>
        <label key={p} className="flex gap-2 text-sm text-sk-text-1"><input type="checkbox" checked={draft.placements.includes(p)}
          onChange={e=>update({placements:e.target.checked?[...draft.placements,p]:draft.placements.filter(x=>x!==p)})}/>{labels[p]}</label>)}</div>
    </fieldset>
    <div className="space-y-3 border-t border-sk-border-2 pt-4">
      <h3 className="font-bold text-sk-text-1">Biblioteca temporal y previsualización</h3>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="text-sm text-sk-text-1">Dispositivo<select className={field} value={device} disabled={busy} onChange={e=>setDevice(e.target.value as Device)}><option value="desktop">Escritorio</option><option value="mobile">Móvil</option></select></label>
        <label className="text-sm text-sk-text-1">Formato<select className={field} value={format} disabled={busy} onChange={e=>setFormat(e.target.value as Format)}>{allowedFormats.map(f=><option key={f}>{f}</option>)}</select></label>
      </div>
      <label className="block text-sm text-sk-text-1">Imagen local · {width} × {height}
        <input type="file" accept="image/png,image/jpeg,image/webp" className={field} disabled={busy} onChange={e=>{const file=e.currentTarget.files?.[0];e.currentTarget.value="";void addFile(file);}}/>
      </label>
      <p role="status" className="text-sm text-sk-text-3">{message}</p>
      <div className="mx-auto overflow-hidden rounded-lg border border-sk-border-2 bg-sk-bg-1" style={{maxWidth:device==="mobile"?360:width}}>
        {preview?<img src={preview.src} width={preview.width} height={preview.height} alt={"Vista previa de "+preview.name} className="block h-auto w-full"/>:<div className="grid place-items-center p-4 text-sm text-sk-text-3" style={{aspectRatio:width/height}}>Sin creatividad local</div>}
        <div className="p-3 text-sm text-sk-text-1"><p className="text-xs text-sk-text-3">SIMULACIÓN · contenido comercial</p><strong>{draft.title||"Título pendiente"}</strong><p>{draft.summary||"Resumen pendiente"}</p></div>
      </div>
      <ul className="space-y-1 text-sm text-sk-text-3">{draftIssues(draft).map(i=><li key={i}>{i}</li>)}</ul>
      <p className="font-semibold text-sm text-sk-text-1">Estado: borrador no publicable. No hay enlaces activos en esta previsualización.</p>
    </div>
  </section>;
}
