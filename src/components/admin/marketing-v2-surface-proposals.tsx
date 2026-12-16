import {useState} from "react";
import type {EditorDraft,Piece} from "../../lib/marketing-v2/advanced-editor";
import {EditorError} from "../../lib/marketing-v2/advanced-editor";
import {reviewedFamily} from "../../lib/marketing-v2/surface-review-persistence";
import {readSurfaceProposal,saveSurfaceProposal} from "../../lib/marketing-v2/surface-proposal-persistence";
import type {SurfaceProposal,SurfaceProposalInput} from "../../lib/marketing-v2/surface-proposal-persistence";
import {PLACEMENT_LABELS} from "../../lib/marketing-v2/admin-ux";
const field="w-full min-w-0 rounded-lg border border-sk-border-2 bg-sk-bg-1 p-2 text-sk-text-1";
const action="rounded-lg border border-sk-border-2 px-3 py-2 text-sm text-sk-accent disabled:opacity-40";
const empty=():SurfaceProposalInput=>({priority:0,desktop:null,mobile:null});
type Props={draft:EditorDraft;pieces:Piece[];busy:boolean;run:(fn:(current:()=>boolean)=>Promise<void>)=>Promise<void>;onClose:()=>void;onRevision:(r:number)=>void;onMessage:(s:string)=>void;};
export function MarketingV2SurfaceProposals({draft,pieces,busy,run,onClose,onRevision,onMessage}:Props){
 const [path,setPath]=useState(""),[scope,setScope]=useState<SurfaceProposal|null>(null),[input,setInput]=useState<SurfaceProposalInput>(empty),[reason,setReason]=useState(""),[confirmed,setConfirmed]=useState(false),[loaded,setLoaded]=useState(false);
 const ready=!!scope&&scope.path===path&&scope.campaignRevision===draft.revision;
 const valid=Number.isInteger(input.priority)&&input.priority>=0&&input.priority<=100;
 function clear(){setScope(null);setLoaded(false);setInput(empty());setReason("");setConfirmed(false);}
 async function load(){await run(async current=>{const r=await readSurfaceProposal(draft,path);if(!current())return;setScope(r);setInput(r?.proposal?{priority:r.proposal.priority,desktop:r.proposal.desktop,mobile:r.proposal.mobile}:empty());setLoaded(true);setReason("");setConfirmed(false);onMessage(r?"Contexto y propuesta consultados.":"No existe una revisión para esta ruta.");});}
 async function save(remove:boolean){await run(async current=>{
  if(!ready||!scope||!valid)throw new EditorError("Consulta de nuevo la propuesta.");
  const revision=await saveSurfaceProposal(draft,scope,input,remove,reason,confirmed);if(!current())return;
  onRevision(revision);clear();const r=await readSurfaceProposal({...draft,revision},path);if(!current())return;
  setScope(r);setLoaded(true);setInput(r?.proposal?{priority:r.proposal.priority,desktop:r.proposal.desktop,mobile:r.proposal.mobile}:empty());
  onMessage(remove?"Propuesta retirada. Las imágenes se conservan.":"Propuesta contextual guardada, deshabilitada y sin publicación.");
 });}
 return <section aria-label="Propuestas específicas por contexto" className="space-y-3 rounded-lg border border-sk-border-2 p-3">
  <h5 className="font-semibold">Asignar imágenes a un contenido revisado</h5>
  <p className="text-sm text-sk-text-2">Torneo, club, liga, educación o promoción. Solo ruta exacta revisada; no crea una asignación general. Primero guarda la revisión editorial y sube imágenes compactas.</p>
  <label className="block text-sm">Ruta exacta<input className={field} maxLength={512} value={path} disabled={busy} placeholder="/tournament/slug" onChange={e=>{setPath(e.target.value);clear();}}/></label>
  <div className="flex flex-wrap gap-2"><button type="button" className={action} disabled={busy||!reviewedFamily(path)} onClick={()=>void load()}>Consultar propuesta</button><button type="button" className={action} disabled={busy} onClick={onClose}>Cerrar propuestas</button></div>
  {loaded&&!scope&&<p role="status" className="text-sm">No existe revisión para esta ruta.</p>}
  {scope&&!ready&&<p role="alert" className="text-sm">La revisión de campaña cambió; consulta de nuevo.</p>}
  {ready&&scope&&<>
   <p className="text-sm">{PLACEMENT_LABELS[scope.placement]} · Contexto v{scope.contextRevision} · {scope.partnerSlug??"Sin exclusividad comercial"}</p>
   {!scope.eligible&&<p role="alert" className="text-sm text-amber-400">Contexto no vigente o incompatible con esta campaña. No puede guardarse una nueva propuesta; puedes retirar una existente.</p>}
   {scope.proposal&&scope.proposal.contextRevision!==scope.contextRevision&&<p role="alert" className="text-sm text-amber-400">La revisión editorial cambió desde la asignación. Revisa y vuelve a guardar expresamente.</p>}
   <fieldset disabled={busy||!scope.eligible} className="grid gap-2 sm:grid-cols-2">
    <legend className="text-sm">Selección privada independiente</legend>
    <label className="text-sm">Prioridad<input className={field} type="number" min={0} max={100} step={1} value={input.priority} onChange={e=>{setInput(p=>({...p,priority:Number(e.target.value)}));setConfirmed(false);}}/></label>
    {(["desktop","mobile"] as const).map(d=><label key={d} className="text-sm">{d==="desktop"?"PC (728 × 90)":"Móvil (320 × 100)"}<select className={field} value={input[d]??""} onChange={e=>{setInput(p=>({...p,[d]:e.target.value||null}));setConfirmed(false);}}>
     <option value="">Sin imagen (no hereda)</option>{pieces.filter(p=>p.device===d&&p.format==="compact").map(p=><option key={p.id} value={p.id}>v{p.version} · {p.alt}</option>)}</select></label>)}
   </fieldset>
   <label className="block text-sm">Motivo y evidencia de la asignación<textarea className={field} maxLength={500} value={reason} disabled={busy} onChange={e=>{setReason(e.target.value);setConfirmed(false);}}/></label>
   <label className="flex gap-2 text-sm"><input type="checkbox" checked={confirmed} disabled={busy} onChange={e=>setConfirmed(e.target.checked)}/>Confirmo el contenido exacto y la selección o retirada indicada. No autoriza publicación.</label>
   <div className="flex flex-wrap gap-2"><button type="button" className={action} disabled={busy||!scope.eligible||!valid||!confirmed||!reason.trim()} onClick={()=>void save(false)}>Guardar propuesta específica</button>
    {scope.proposal&&<button type="button" className={action} disabled={busy||!valid||!confirmed||!reason.trim()} onClick={()=>{if(window.confirm("¿Retirar la propuesta guardada de este contenido?"))void save(true);}}>Retirar propuesta</button>}</div>
  </>}
 </section>;
}
