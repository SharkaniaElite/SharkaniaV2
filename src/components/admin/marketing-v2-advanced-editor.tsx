import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { bannerExitDecision, allowBannerExit, type BannerExitGuard } from "../../lib/marketing-v2/banner-exit-guard";
import { PLACEMENT_LABELS, chileLocal, chileInstants } from "../../lib/marketing-v2/admin-ux";
import { supabase } from "../../lib/supabase";
import { CREATIVE_SIZES, draftIssues, newDraft } from "../../lib/marketing-v2/admin-model";
import { PLACEMENTS } from "../../lib/marketing-v2/core";
import type { Device, Format, PlacementKey } from "../../lib/marketing-v2/core";
import { CAN_SELECT_DRAFT_IMAGES, CAN_USE_RELEASE_IMAGES, readCreativeSelections, selectDraftCreative, EditorError, readPartners, readEditorDrafts, saveAdvanced, stopAdvanced, readPieces, makeUpload, uploadPiece, previewPiece, reconcileDraft, readPartnerCatalog, savePartner } from "../../lib/marketing-v2/advanced-editor";
import type { CreativeSelection, EditorDraft, Partner, PartnerAdmin, Piece, Upload } from "../../lib/marketing-v2/advanced-editor";
import { CAN_USE_EDITORIAL_DRAFTS } from "../../lib/marketing-v2/editorial-persistence";
import type {EditorialPreviewPiece} from "../../lib/marketing-v2/editorial-persistence";
import { MarketingV2EditorialWorkspace } from "./marketing-v2-editorial-workspace";
import { MarketingV2HomeInventory } from "./marketing-v2-home-inventory";
import { MarketingV2Publication } from "./marketing-v2-publication";
import { MarketingV2MeasurementReport } from "./marketing-v2-measurement-report";

const field="w-full min-w-0 rounded-lg border border-sk-border-2 bg-sk-bg-1 p-2 text-sk-text-1";
const action="rounded-lg border border-sk-border-2 px-3 py-2 text-sm text-sk-accent disabled:opacity-40";
const fresh=():EditorDraft=>newDraft(crypto.randomUUID());
const fields=[["title","Título"],["summary","Resumen factual"],["sourceUrl","Fuente oficial HTTPS"],["destinationUrl","Destino HTTPS"]] as const;
const dateFields=[["startsAt","Inicio oficial"],["endsAt","Fin oficial"],["reviewDueAt","Próxima revisión"]] as const;
type DateKey=typeof dateFields[number][0];
const stateLabels={draft:"Borrador",paused:"Pausada",archived:"Archivada"};
const formatLabels:Record<Format,string>={billboard:"Editorial horizontal",compact:"Compacto",rectangle:"Rectángulo lateral",card:"Tarjeta"};
const deviceLabels:Record<Device,string>={desktop:"Escritorio",mobile:"Móvil"};
const placementSizeLabel=(p:PlacementKey)=>{
 const rule=PLACEMENTS[p],sizes=CREATIVE_SIZES[rule.format];
 return `PC: ${sizes.desktop.join(" × ")}${rule.desktopOnly?" · Celular: no disponible":` · Celular: ${sizes.mobile.join(" × ")}`}`;
};
export function MarketingV2AdvancedEditor({metadataOnly=false,exitGuard}:{metadataOnly?:boolean;exitGuard?:BannerExitGuard}={}){
 const imagesEnabled=!metadataOnly||CAN_USE_RELEASE_IMAGES;
 const [draft,setDraft]=useState<EditorDraft>(fresh),[catalog,setCatalog]=useState<EditorDraft[]>([]),[partners,setPartners]=useState<Partner[]>([]);
 const [partnerCatalog,setPartnerCatalog]=useState<PartnerAdmin[]>([]),[partnerForm,setPartnerForm]=useState<{id?:string;revision?:number;slug:string;name:string}>({slug:"",name:""});
 const [selections,setSelections]=useState<CreativeSelection[]>([]);
 const [editorialEpoch,setEditorialEpoch]=useState(0),[editorialDirty,setEditorialDirty]=useState(false);
 const [dateEdits,setDateEdits]=useState<Partial<Record<DateKey,string>>>({});
 const [pieces,setPieces]=useState<Piece[]>([]),[dirty,setDirty]=useState(false),[busy,setBusy]=useState(false),[conflict,setConflict]=useState(false);
 const [message,setMessage]=useState(""),[reason,setReason]=useState(""),[alt,setAlt]=useState(""),[file,setFile]=useState<File|null>(null);
 const [device,setDevice]=useState<Device>("desktop"),[format,setFormat]=useState<Format>("billboard");
 const [preview,setPreview]=useState<{url:string;piece:EditorialPreviewPiece}|null>(null),[pending,setPending]=useState<Upload|null>(null);
 const mounted=useRef(true),locked=useRef(false),epoch=useRef(0),fileInput=useRef<HTMLInputElement>(null);
 useEffect(()=>{
  mounted.current=true;
  const {data}=supabase.auth.onAuthStateChange((event)=>{
   if(event==="SIGNED_OUT"){epoch.current++;setEditorialDirty(false);setDateEdits({});setPreview(null);setPending(null);setFile(null);setDraft(fresh());setPieces([]);setSelections([]);setCatalog([]);setPartners([]);setPartnerCatalog([]);setPartnerForm({slug:"",name:""});setReason("");setAlt("");if(fileInput.current)fileInput.current.value="";setDirty(false);setConflict(false);setMessage("Sesión cerrada.");}
  });
  return ()=>{mounted.current=false;epoch.current++;data.subscription.unsubscribe();};
 },[]);
 const partnerBaseline=partnerCatalog.find(p=>p.id===partnerForm.id);
 const partnerDirty=partnerForm.id?(!partnerBaseline||partnerForm.slug!==partnerBaseline.slug||partnerForm.name!==partnerBaseline.name):!!(partnerForm.slug||partnerForm.name);
 const hasLocalChanges=dirty||editorialDirty||partnerDirty||!!file||!!alt||!!reason||catalog.some(c=>!c.persistedId);
 const exitDecision=bannerExitDecision({busy,pending:!!pending,dirty:hasLocalChanges});
 // Parent tabs query the current decision, not a stale render of the parent.
 useLayoutEffect(()=>{
  if(!exitGuard)return;
  const guard=()=>allowBannerExit(locked.current?"blocked":exitDecision,()=>window.confirm("Hay cambios privados sin guardar. ¿Salir y descartarlos? Para guardar, cancela y utiliza los controles del editor."),()=>window.alert("Hay una operación o reintento pendiente. Finalízalo o abandona el reintento explícitamente antes de cambiar de pestaña."));
  exitGuard.current=guard;
  return()=>{if(exitGuard.current===guard)exitGuard.current=null;};
 },[exitGuard,exitDecision]);
 useLayoutEffect(()=>{
  if(exitDecision==="allow")return;
  const warn=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue="";};
  window.addEventListener("beforeunload",warn);
  return()=>window.removeEventListener("beforeunload",warn);
 },[exitDecision]);
 useEffect(()=>()=>{if(preview)URL.revokeObjectURL(preview.url);},[preview]);
 const run=useCallback(async(fn:(current:()=>boolean)=>Promise<void>)=>{
  if(locked.current||!mounted.current)return;locked.current=true;setBusy(true);setMessage("");
  const e=epoch.current,current=()=>mounted.current&&epoch.current===e;
  try{await fn(current);}catch(err){if(current()){setMessage(err instanceof Error?err.message:"Error local.");if(err instanceof EditorError&&err.conflict)setConflict(true);}}
  finally{locked.current=false;if(mounted.current)setBusy(false);}
 },[]);
 function edit(patch:Partial<EditorDraft>){if(!busy&&!pending&&!editorialDirty&&draft.status==="draft"){setDraft(d=>({...d,...patch}));setDirty(true);}}
 function reset(next:EditorDraft){setEditorialDirty(false);setEditorialEpoch(e=>e+1);setDateEdits({});setDraft(next);setDirty(false);setConflict(false);setPreview(null);setPieces([]);setSelections([]);setFile(null);if(fileInput.current)fileInput.current.value="";setPending(null);setAlt("");setReason("");}
 function duplicate(){const next={...fresh(),title:draft.title+" (copia)",partner:draft.partner,summary:draft.summary,sourceUrl:draft.sourceUrl,destinationUrl:draft.destinationUrl};reset(next);setDirty(true);setMessage("Copia local sin imágenes, vigencia, ubicaciones ni aprobaciones.");}
 const refresh=useCallback(async()=>{await run(async current=>{const [p,c,pc]=await Promise.all([readPartners(),readEditorDrafts(),metadataOnly?readPartnerCatalog():Promise.resolve([])]);if(current()){setPartners(p);setPartnerCatalog(pc);setCatalog(old=>[...c,...old.filter(x=>!x.persistedId)]);setMessage("Catálogo consultado; cambios abiertos conservados.");}});},[run,metadataOnly]);
 useEffect(()=>{
  // Defer until the mounted/auth effect is installed. Cancel StrictMode's discarded setup.
  let active=true;const startedAt=epoch.current;
  queueMicrotask(()=>{if(active&&mounted.current&&epoch.current===startedAt)void refresh();});
  return()=>{active=false;};
 },[refresh]);
 async function persistPartner(){await run(async current=>{
  const result=await savePartner(partnerForm);if(!current())return;
  setPartnerForm(result);setPartnerCatalog(old=>[result,...old.filter(p=>p.id!==result.id)]);
  setPartners(old=>[result,...old.filter(p=>p.slug!==result.slug)]);
  setMessage("Partner guardado sin activación ni autorización de destino.");
 });}
 async function open(id:string,keepCopy=false){await run(async current=>{
  const c=await readEditorDrafts(),next=c.find(x=>x.persistedId===id);if(!next)throw new Error("Campaña no encontrada en el catálogo local.");
  const [list,selected]=await Promise.all([readPieces(id),CAN_SELECT_DRAFT_IMAGES?readCreativeSelections(id):Promise.resolve([])]);if(!current())return;
  if(keepCopy){const copy={...fresh(),title:draft.title+" (copia de conflicto)",partner:draft.partner,summary:draft.summary,sourceUrl:draft.sourceUrl,destinationUrl:draft.destinationUrl,startsAt:draft.startsAt,endsAt:draft.endsAt,reviewDueAt:draft.reviewDueAt,placements:[...draft.placements]};
   setCatalog(old=>[...c,...old.filter(x=>!x.persistedId),copy]);}else setCatalog(old=>[...c,...old.filter(x=>!x.persistedId)]);
  reset(next);setPieces(list);setSelections(selected);setMessage(keepCopy?"Versión guardada abierta; tu edición quedó como copia local en el selector.":"Versión guardada consultada.");
 });}
 async function save(){await run(async current=>{const r=await saveAdvanced(draft);if(!current())return;const next={...draft,...r,id:r.persistedId};setDraft(next);setDirty(false);setConflict(false);setCatalog(c=>[next,...c.filter(x=>x.id!==next.id&&x.id!==draft.id)]);if(CAN_SELECT_DRAFT_IMAGES){setSelections([]);const selected=await readCreativeSelections(r.persistedId);if(current())setSelections(selected);}
 setMessage("Borrador guardado. No se publicó.");});}
 async function choose(placement:PlacementKey,device:Device,id:string|null){await run(async current=>{
  const revision=await selectDraftCreative(draft,placement,device,id);if(!current())return;
  setDraft(d=>({...d,revision}));setCatalog(c=>c.map(d=>d.id===draft.id?{...d,revision}:d));
  setSelections(old=>old.map(s=>s.placement===placement?{...s,[device]:id,explicitDeviceSelection:true}:s));
  setMessage("Imagen seleccionada para "+PLACEMENT_LABELS[placement]+" · "+deviceLabels[device]+". No se publicó.");
 });}
 async function upload(){await run(async current=>{
  const input=pending??(file?await makeUpload(draft,file,device,format,alt):null);if(!input)throw new Error("Selecciona un archivo.");if(!current())return;
  setPending(input);const r=await uploadPiece(input);if(!current())return;
  // Receipt is durable; clear pending before any independent listing error.
  setDraft(d=>({...d,revision:r.campaignRevision}));setPending(null);setFile(null);if(fileInput.current)fileInput.current.value="";setAlt("");setConflict(false);
  const list=await readPieces(input.campaignId);if(current()){setPieces(list);setMessage("Creatividad privada guardada. Revisión "+r.campaignRevision+".");}
 });}
 async function show(piece:EditorialPreviewPiece){await run(async current=>{const blob=await previewPiece(piece.id);if(current()){setPreview({url:URL.createObjectURL(blob),piece});setMessage("Vista previa privada, sin enlace comercial.");}});}
 async function stop(state:"paused"|"archived"){await run(async current=>{const r=await stopAdvanced(draft,state,reason);if(current()){const next={...draft,...r};setDraft(next);setCatalog(c=>[next,...c.filter(x=>x.id!==next.id)]);setPreview(null);setReason("");setMessage("Estado actualizado sin eliminar archivos.");}});}
 const [width,height]=CREATIVE_SIZES[format][device];
 const editorialEditable=!busy&&!pending&&draft.status==="draft",editable=editorialEditable&&!editorialDirty,saved=!!draft.persistedId&&!dirty&&!conflict;
 const dateInvalid=dateFields.some(([key])=>{const raw=dateEdits[key];return !!raw&&!chileInstants(raw).includes(draft[key]);});
 const datesOutOfOrder=!!draft.startsAt&&!!draft.endsAt&&draft.startsAt>=draft.endsAt;
 function changeDate(key:DateKey,raw:string){
  if(!editable)return;
  setDateEdits(old=>({...old,[key]:raw}));
  const options=chileInstants(raw);
  edit({[key]:options.length===1?options[0]:""});
 }
 return <section className="min-w-0 space-y-5 rounded-xl border border-sk-border-2 bg-sk-bg-2 p-4 sm:p-6 ph-no-capture ph-no-recording" data-clarity-mask="true" aria-label="Editor avanzado V2">
  <header><h2 className="text-xl font-bold text-sk-text-1">Centro de promociones V2 · Editor persistente</h2><p className="text-sm text-sk-text-2">{metadataOnly?(imagesEnabled?"Administrador privado · autorización de publicación según configuración general.":"Metadatos de borradores · publicación y subidas desactivadas."):"Entorno local aislado · publicación desactivada · solo datos de prueba."}</p></header>
  <div className="flex flex-wrap items-center gap-2">
   <button className={action} disabled={busy||!!pending} onClick={()=>void refresh()}>Consultar catálogo</button>
   {busy&&<span role="status" className="text-sm text-sk-text-2">Procesando…</span>}
   <button className={action} disabled={busy||!!pending||dirty||editorialDirty} onClick={()=>reset(fresh())}>Nuevo borrador</button>
   <button className={action} disabled={busy||!!pending||editorialDirty} onClick={duplicate}>Duplicar sin aprobación</button>
  </div>
  <label className="block text-sm text-sk-text-1">Campañas guardadas y copias locales
   <select className={field} value={catalog.some(x=>x.id===draft.id)?draft.id:""} disabled={busy||!!pending||dirty||editorialDirty} onChange={e=>{const d=catalog.find(x=>x.id===e.target.value);if(d){if(d.persistedId)void open(d.persistedId);else{reset(d);setDirty(true);}}}}>
    <option value="">Selecciona una campaña</option>{catalog.map(c=><option key={c.id} value={c.id}>{c.title||"Sin título"} · {stateLabels[c.status]} {c.revision?"v"+c.revision:"local"}</option>)}
   </select>
  </label>
  <p className="text-sm font-semibold text-sk-text-1">Estado: {stateLabels[draft.status]} · {draft.revision?"Revisión "+draft.revision:"Sin guardar"}{dirty?" · cambios sin guardar":""}{editorialDirty?" · cambios editoriales sin guardar":""}</p>
  <fieldset disabled={!editable} className="grid min-w-0 gap-3 sm:grid-cols-2"><legend className="font-bold text-sk-text-1">1. Información de la campaña</legend>
   <label className="block text-sm text-sk-text-1">Sala<select className={field} value={draft.partner} disabled={pieces.length>0} onChange={e=>edit({partner:e.target.value})}><option value="">Selecciona sala</option>{partners.map(p=><option value={p.slug} key={p.slug}>{p.name}</option>)}</select></label>
   {fields.map(([key,label])=><label className="block min-w-0 text-sm text-sk-text-1" key={key}>{label}<input className={field} value={draft[key]} onChange={e=>edit({[key]:e.target.value})}/></label>)}
  </fieldset>
  <fieldset disabled={!editable} className="grid min-w-0 gap-3 sm:grid-cols-2">
   <legend className="font-bold text-sk-text-1">2. Vigencia · horario de Chile continental</legend>
   <p className="text-sm text-sk-text-2 sm:col-span-2">America/Santiago · no programa la publicación. Los campos pueden quedar vacíos.</p>
   {dateFields.map(([key,label])=>{
    const raw=dateEdits[key]??chileLocal(draft[key]),options=dateEdits[key]?chileInstants(raw):[];
    return <div key={key} className="min-w-0">
     <label className="block text-sm text-sk-text-1">{label}<input type="datetime-local" step={60} className={field} value={raw} onChange={ev=>changeDate(key,ev.target.value)}/></label>
     {dateEdits[key]&&options.length===0&&<p role="alert" className="text-sm text-red-400">Hora inexistente o inválida en Chile. Elige otra hora.</p>}
     {options.length>1&&<label className="block text-sm text-sk-text-1">Hora repetida por cambio de horario<select className={field} value={draft[key]} onChange={ev=>edit({[key]:ev.target.value})}><option value="">Elige una de las dos horas</option>{options.map((iso,i)=><option key={iso} value={iso}>{i===0?"Primera":"Segunda"} · {iso.slice(11,16)} UTC</option>)}</select></label>}
    </div>;
   })}
   {datesOutOfOrder&&<p role="alert" className="text-sm text-red-400 sm:col-span-2">El fin debe ser posterior al inicio.</p>}
  </fieldset>
  <fieldset disabled={!editable} className="grid min-w-0 gap-2 sm:grid-cols-2"><legend className="font-bold text-sk-text-1">3. Ubicaciones propuestas · deshabilitadas</legend>{(Object.keys(PLACEMENTS) as PlacementKey[]).map(p=><label key={p} className="flex gap-2 text-sm text-sk-text-1"><input type="checkbox" checked={draft.placements.includes(p)} onChange={e=>edit({placements:e.target.checked?[...draft.placements,p]:draft.placements.filter(x=>x!==p)})}/><span className="min-w-0">{PLACEMENT_LABELS[p]} <span className="text-sk-text-2">({placementSizeLabel(p)})</span></span></label>)}</fieldset>
  <div className="flex flex-wrap gap-2"><button className={action} disabled={!editable||conflict||dateInvalid||datesOutOfOrder||!draft.title.trim()||!draft.partner} onClick={()=>void save()}>Guardar borrador</button>
   {dirty&&!conflict&&<button className={action} disabled={busy||!!pending||editorialDirty} onClick={()=>{if(draft.persistedId)void open(draft.persistedId);else reset(fresh());}}>Descartar cambios</button>}
   {conflict&&draft.persistedId&&<button className={action} disabled={busy||!!pending||editorialDirty} onClick={()=>void open(draft.persistedId!,true)}>Conservar copia y recargar revisión</button>}
  </div>
  {imagesEnabled && <div className="border-t border-sk-border-2 pt-4 space-y-3">
   <h3 className="font-bold text-sk-text-1">4. Biblioteca privada · {pieces.length} {pieces.length===1?"versión":"versiones"}</h3>
   {draft.status!=="draft"&&<p className="text-sm text-sk-text-2">Historial privado · solo lectura. Puedes previsualizar las imágenes sin reactivar la campaña.</p>}
   {!saved&&draft.status==="draft"&&<p className="text-sm text-sk-text-2">Guarda los cambios del borrador antes de subir o seleccionar imágenes.</p>}
   <div className="grid gap-2 sm:grid-cols-2"><label className="text-sm text-sk-text-1">Dispositivo<select className={field} value={device} disabled={!editable} onChange={e=>setDevice(e.target.value as Device)}><option value="desktop">Escritorio</option><option value="mobile">Móvil</option></select></label>
   <label className="text-sm text-sk-text-1">Formato<select className={field} disabled={!editable} value={format} onChange={e=>setFormat(e.target.value as Format)}>{(Object.keys(CREATIVE_SIZES) as Format[]).map(f=><option key={f} value={f}>{formatLabels[f]}</option>)}</select></label></div>
   <label className="block text-sm text-sk-text-1">Archivo · {width} × {height}<input ref={fileInput} className={field} type="file" accept={metadataOnly?"image/png,image/webp":"image/png,image/jpeg,image/webp"} disabled={!editable||!saved} onChange={e=>setFile(e.target.files?.[0]??null)}/></label>
   <label className="block text-sm text-sk-text-1">Texto alternativo<input className={field} disabled={!editable||!saved} maxLength={300} value={alt} onChange={e=>setAlt(e.target.value)}/></label>
   <div className="flex flex-wrap gap-2"><button className={action} disabled={busy||(!pending&&(!saved||!editable||!file||!alt.trim()))} onClick={()=>void upload()}>{pending?"Reintentar la misma subida":"Guardar creatividad privada"}</button>
    {pending&&<button className={action} disabled={busy} onClick={()=>{setPending(null);setFile(null);if(fileInput.current)fileInput.current.value="";setConflict(true);setMessage("Operación abandonada localmente; puede quedar un archivo privado sin registro. Consulta la versión y conciliación.");}}>Abandonar reintento</button>}
   </div>
   <details><summary className="cursor-pointer text-sm text-sk-text-2">Herramientas de archivos</summary><button className={action} disabled={busy||!draft.persistedId||draft.status!=="draft"} onClick={()=>void run(async current=>{const r=await reconcileDraft(draft.persistedId!);if(current())setMessage("Conciliación: "+r.registered+" registradas, "+r.unregistered+" sin registro, "+r.missing.length+" faltantes. No se eliminó nada.");})}>Conciliar archivos</button></details>
   <ul className="space-y-2">{pieces.map(p=><li key={p.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-sk-border-2 p-2 text-sm text-sk-text-1"><span className="min-w-0 break-words">v{p.version} · {deviceLabels[p.device]} · {formatLabels[p.format]} · {p.width}×{p.height} · {p.alt}</span><button className={action} disabled={busy||!!pending||!draft.persistedId||!(["draft","paused","archived"] as const).includes(draft.status)} onClick={()=>void show(p)}>Previsualizar v{p.version}</button></li>)}</ul>
   {CAN_SELECT_DRAFT_IMAGES && saved && <fieldset disabled={!editable||!saved} className="grid min-w-0 gap-3"><legend className="font-bold text-sk-text-1">Imágenes por ubicación · borrador</legend>
   {selections.filter(s=>draft.placements.includes(s.placement)).map(s=><div key={s.placement} className="grid min-w-0 gap-2 rounded-lg border border-sk-border-2 p-3 sm:grid-cols-2"><p className="font-semibold text-sk-text-1 sm:col-span-2">{PLACEMENT_LABELS[s.placement]}</p>{(["desktop","mobile"] as const).filter(d=>d==="desktop"||!PLACEMENTS[s.placement].desktopOnly).map(d=><label key={d} className="min-w-0 text-sm text-sk-text-1">{PLACEMENT_LABELS[s.placement]} · {deviceLabels[d]}<select className={field} value={s[d]??""} onChange={e=>void choose(s.placement,d,e.target.value||null)}><option value="">Sin imagen</option>{pieces.filter(p=>p.device===d&&p.format===PLACEMENTS[s.placement].format).map(p=><option key={p.id} value={p.id}>v{p.version} · {p.alt}</option>)}</select></label>)}</div>)}
   <p className="text-sm text-sk-text-2">Cada cambio se guarda en el borrador. No activa la ubicación ni concede permiso de publicación.</p></fieldset>}
   {CAN_USE_EDITORIAL_DRAFTS&&CAN_SELECT_DRAFT_IMAGES&&<MarketingV2HomeInventory catalog={catalog} draft={draft} pieces={pieces} selections={selections} saved={saved} navigationBlocked={busy||!!pending||dirty||editorialDirty||conflict} onOpen={id=>void open(id)}/>}
   {CAN_USE_EDITORIAL_DRAFTS&&draft.persistedId&&<MarketingV2EditorialWorkspace key={draft.id+":"+editorialEpoch} draft={draft} pieces={pieces} busy={busy||!!pending} editable={editorialEditable&&saved} onDirtyChange={setEditorialDirty} run={run} onRevision={revision=>{setDraft(d=>({...d,revision}));setCatalog(c=>c.map(d=>d.id===draft.id?{...d,revision}:d));}} onMessage={setMessage} onPreview={piece=>void show(piece)}/>}
   {preview&&<div className="mx-auto overflow-hidden rounded-lg border border-sk-border-2" style={{maxWidth:preview.piece.device==="mobile"?360:preview.piece.width}}><img className="block w-full h-auto" src={preview.url} width={preview.piece.width} height={preview.piece.height} alt={preview.piece.alt}/><p className="p-2 text-sm text-sk-text-1">SIMULACIÓN · sin enlace activo</p></div>}
  </div>}
  {!imagesEnabled && <p className="text-sm text-sk-text-2">Biblioteca: {pieces.length} versiones registradas. Subida, preview y conciliación deshabilitadas.</p>}
  <div className="border-t border-sk-border-2 pt-4 space-y-2"><h3 className="font-bold text-sk-text-1">5. Revisión y estado</h3>
   <ul className="text-sm text-sk-text-2">{draftIssues({...draft,status:"draft"}).map(i=><li key={i}>{i}</li>)}</ul>
   <label className="block text-sm text-sk-text-1">Motivo de pausa o archivo<input className={field} maxLength={500} value={reason} disabled={busy||!!pending||editorialDirty||!saved||draft.status==="archived"} onChange={e=>setReason(e.target.value)}/></label>
   <div className="flex flex-wrap gap-2"><button className={action} disabled={busy||!!pending||editorialDirty||!saved||!reason.trim()||draft.status!=="draft"} onClick={()=>void stop("paused")}>Pausar</button><button className={action} disabled={busy||!!pending||editorialDirty||!saved||!reason.trim()||draft.status==="archived"} onClick={()=>void stop("archived")}>Archivar</button></div>
  </div>
  {metadataOnly&&<details className="rounded-lg border border-sk-border-2 p-3"><summary className="cursor-pointer font-semibold text-sk-text-1">Partners · catálogo privado</summary><fieldset disabled={busy||!!pending} className="grid min-w-0 gap-3 rounded-lg border border-sk-border-2 p-3 sm:grid-cols-2">
   <legend className="text-sm text-sk-text-2">Gestionar salas</legend>
   <label className="block text-sm text-sk-text-1 sm:col-span-2">Partner existente
    <select className={field} value={partnerForm.id??""} onChange={e=>{const p=partnerCatalog.find(x=>x.id===e.target.value&&!x.active);setPartnerForm(p??{slug:"",name:""});}}>
     <option value="">Crear nuevo partner</option>{partnerCatalog.map(p=><option key={p.id} value={p.id} disabled={p.active}>{p.name}{p.active?" · activo, no editable aquí":""}</option>)}
    </select>
   </label>
   <label className="block text-sm text-sk-text-1">Identificador<input className={field} maxLength={64} disabled={!!partnerForm.id} value={partnerForm.slug} onChange={e=>setPartnerForm(p=>({...p,slug:e.target.value.toLowerCase()}))}/></label>
   <label className="block text-sm text-sk-text-1">Nombre<input className={field} maxLength={120} value={partnerForm.name} onChange={e=>setPartnerForm(p=>({...p,name:e.target.value}))}/></label>
   <div className="flex flex-wrap gap-2 sm:col-span-2"><button className={action} disabled={!/^[a-z0-9][a-z0-9-]{0,63}$/.test(partnerForm.slug)||!partnerForm.name.trim()} onClick={()=>void persistPartner()}>{partnerForm.id?"Actualizar partner":"Crear partner"}</button>
   <button className={action} onClick={()=>setPartnerForm({slug:"",name:""})}>Nuevo partner</button></div>
   <p className="text-sm text-sk-text-2 sm:col-span-2">Solo identidad. No activa partners, dominios, permisos ni campañas.</p>
  </fieldset></details>}
  {metadataOnly&&import.meta.env.VITE_MARKETING_V2_PUBLIC_TRANSPORT==="true"&&<MarketingV2Publication blocked={busy||!!pending||hasLocalChanges||conflict} run={run} onChanged={async(id,current)=>{const c=await readEditorDrafts();if(current()){if(draft.persistedId===id)reset(fresh());setCatalog(c);setMessage("Estado de publicación guardado. Sujeto al interruptor general y permisos vigentes.");}}}/>}
  {metadataOnly&&import.meta.env.VITE_MARKETING_V2_PUBLIC_TRANSPORT==="true"&&<MarketingV2MeasurementReport campaigns={catalog}/>}
  <p role="status" className="sticky bottom-0 bg-sk-bg-2 p-2 break-words text-sm text-sk-text-1" aria-live="polite">{message}</p>
  <p className="text-sm font-semibold text-sk-text-1">Los borradores no se publican automáticamente. La entrega exige autorización específica y controles generales habilitados.</p>
 </section>;
}
