import {useEffect,useState} from "react";
import {readPartnerCatalog} from "../../lib/marketing-v2/advanced-editor";
import type {PartnerAdmin} from "../../lib/marketing-v2/advanced-editor";
import {readArticleEditorialPreview,saveArticleEditorialRule} from "../../lib/marketing-v2/editorial-persistence";
import type {ArticleEditorialSnapshot,EditorialPreviewPiece} from "../../lib/marketing-v2/editorial-persistence";
import type {EditorialPlacement} from "../../lib/marketing-v2/editorial-draft-contract";
const field="w-full min-w-0 rounded-lg border border-sk-border-2 bg-sk-bg-1 p-2 text-sk-text-1";
const action="rounded-lg border border-sk-border-2 px-3 py-2 text-sm text-sk-accent disabled:opacity-40";
type Props={articleId:string;placement:EditorialPlacement;busy:boolean;editable:boolean;blocked:boolean;onDirtyChange:(dirty:boolean)=>void;run:(fn:(current:()=>boolean)=>Promise<void>)=>Promise<void>;onMessage:(message:string)=>void;onPreview:(piece:EditorialPreviewPiece)=>void};
export function MarketingV2ArticleSimulation({articleId,placement,busy,editable,blocked,onDirtyChange,run,onMessage,onPreview}:Props){
 const [snapshot,setSnapshot]=useState<ArticleEditorialSnapshot|null>(null),[partners,setPartners]=useState<PartnerAdmin[]>([]),[selected,setSelected]=useState("");
 const dirty=!!snapshot&&selected!==(snapshot.rule.partnerId??"");
 useEffect(()=>{onDirtyChange(dirty);},[dirty,onDirtyChange]);
 useEffect(()=>()=>onDirtyChange(false),[onDirtyChange]);
 const label=(id:string|null)=>id?(partners.find(p=>p.id===id)?.name??id):"Sin exclusividad";
 async function load(){
  await run(async current=>{
   setSnapshot(null);
   const [s,p]=await Promise.all([readArticleEditorialPreview(articleId,placement),readPartnerCatalog()]);
   if(current()){setSnapshot(s);setPartners(p);setSelected(s.rule.partnerId??"");onMessage("Simulación editorial entre campañas consultada.");}
  });
 }
 async function save(){
  if(!snapshot||!editable||snapshot.rule.source==="legacy")return;
  await run(async current=>{
   const saved=await saveArticleEditorialRule(snapshot.rule,selected||null);
   if(!current())return;
   setSnapshot(null);
   const s=await readArticleEditorialPreview(articleId,placement);
   if(current()){setSnapshot(s);setSelected(s.rule.partnerId??"");onMessage("Regla editorial privada guardada · revisión "+saved.revision+".");}
  });
 }
 return <section aria-label="Simulación editorial entre campañas" className="min-w-0 rounded-lg border border-sk-border-2 p-3 space-y-2">
  <h6 className="font-semibold text-sk-text-1">Exclusividad y prioridad entre campañas</h6>
  <p className="text-sm text-sk-text-2">Regla del artículo completo. La simulación utiliza propuestas guardadas, no cambios sin guardar ni campañas pausadas o archivadas. No es una autorización comercial.</p>
  <button className={action} disabled={busy||blocked||dirty} onClick={()=>void load()}>Simular propuestas guardadas</button>
  {snapshot&&<>
   <p className="break-words text-sm text-sk-text-1">Regla actual: {snapshot.rule.source==="legacy"?(snapshot.rule.partnerId?label(snapshot.rule.partnerId):"Partner histórico no identificado")+" · histórica protegida":label(snapshot.rule.partnerId)} · revisión {snapshot.rule.revision}</p>
   <fieldset disabled={busy||!editable||snapshot.rule.source==="legacy"} className="space-y-2">
    <label className="block text-sm text-sk-text-1">Partner exclusivo del artículo<select className={field} value={selected} onChange={e=>setSelected(e.target.value)}>
     <option value="">Sin exclusividad</option>{snapshot.rule.partnerId&&!partners.some(p=>p.id===snapshot.rule.partnerId)&&<option value={snapshot.rule.partnerId}>{snapshot.rule.partnerId}</option>}
     {partners.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
    </select></label>
    <button className={action} disabled={selected===(snapshot.rule.partnerId??"")} onClick={()=>void save()}>Guardar exclusividad privada</button>
   </fieldset>
   {dirty&&<button className={action} disabled={busy} onClick={()=>setSelected(snapshot.rule.partnerId??"")}>Descartar cambios de exclusividad</button>}
   {snapshot.rule.source==="legacy"&&<p className="text-sm text-sk-text-2">La regla histórica no se puede reasignar ni retirar aquí.</p>}
   <div className="grid gap-2 sm:grid-cols-2">{(["desktop","mobile"] as const).map(device=>{
    const intent=snapshot.intents[device],proposal=intent.kind==="proposal"?snapshot.proposals.find(x=>x.id===intent.assignmentId):undefined,piece=intent.kind==="proposal"?snapshot.pieces.find(x=>x.id===intent.pieceId):undefined;
    return <div key={device} className="min-w-0 space-y-2 rounded-lg border border-sk-border-2 p-2 text-sm text-sk-text-1">
     <strong>{device==="desktop"?"PC":"Móvil"}</strong>
     {intent.kind==="proposal"&&piece&&proposal?<><p className="break-words">{label(proposal.partnerId)} · {proposal.contentId?"Específica":"General"} · prioridad {proposal.priority}</p><p className="break-words">{intent.editorial.title||piece.alt}</p><p className="break-words">Código: {intent.editorial.customCode||"Sin código"}</p><button className={action} disabled={busy} onClick={()=>onPreview(piece)}>Previsualizar simulación {device==="desktop"?"PC":"Móvil"}</button></>:<p className="break-words">{intent.kind==="proposal"?"Resultado inválido":intent.reason}</p>}
    </div>;
   })}</div>
   <p className="text-sm text-sk-text-2">Resultado de la última consulta; vuelve a simular para comprobar cambios de otras campañas.</p>
  </>}
 </section>;
}
