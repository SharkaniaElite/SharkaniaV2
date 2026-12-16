import {useState} from "react";
import {readPartnerCatalog} from "../../lib/marketing-v2/advanced-editor";
import type {PartnerAdmin} from "../../lib/marketing-v2/advanced-editor";
import {chileLocal,chileInstants} from "../../lib/marketing-v2/admin-ux";
import {readSurfaceReview,reviewedFamily,saveSurfaceReview} from "../../lib/marketing-v2/surface-review-persistence";
import type {SurfaceReview} from "../../lib/marketing-v2/surface-review-persistence";
const field="w-full min-w-0 rounded-lg border border-sk-border-2 bg-sk-bg-1 p-2 text-sk-text-1";
const action="rounded-lg border border-sk-border-2 px-3 py-2 text-sm text-sk-accent disabled:opacity-40";
const labels={tournament:"Torneo",club:"Club",league:"Liga",education:"Educación",promotion_detail:"Promoción"};
type Props={busy:boolean;run:(fn:(current:()=>boolean)=>Promise<void>)=>Promise<void>;onClose:()=>void};
export function MarketingV2SurfaceReviews({busy,run,onClose}:Props){
 const [path,setPath]=useState(""),[loaded,setLoaded]=useState(false),[review,setReview]=useState<SurfaceReview|null>(null);
 const [partners,setPartners]=useState<PartnerAdmin[]>([]),[partner,setPartner]=useState(""),[evidence,setEvidence]=useState(""),[due,setDue]=useState("");
 const [relevant,setRelevant]=useState(false),[reason,setReason]=useState(""),[confirmed,setConfirmed]=useState(false),[revoke,setRevoke]=useState(false),[message,setMessage]=useState(""),[conflict,setConflict]=useState(false);
 const family=reviewedFamily(path),exclusive=family==="club"||family==="league"||family==="promotion_detail",instants=chileInstants(due);
 function fill(r:SurfaceReview|null){setReview(r);setPartner(r?.partnerSlug??"");setEvidence(r?.evidenceUrl??"");setDue(r?chileLocal(r.reviewDueAt):"");setRelevant(r?.editoriallyRelevant??false);setReason("");setConfirmed(false);setRevoke(false);}
 async function load(){await run(async current=>{
  setMessage("");setLoaded(false);setConflict(false);
  try{const [r,p]=await Promise.all([readSurfaceReview(path),readPartnerCatalog()]);if(current()){fill(r);setPartners(p);setLoaded(true);}}
  catch(e){if(current())setMessage(e instanceof Error?e.message:"No se pudo consultar el contexto.");}
 });}
 async function save(){await run(async current=>{
  setMessage("");
  try{if(!loaded||conflict)return;const r=await saveSurfaceReview(path,review,revoke?null:{partnerSlug:partner||null,editoriallyRelevant:family==="education"&&relevant,evidenceUrl:evidence.trim(),reviewDueAt:instants[0]??""},reason,confirmed);if(current()){fill(r);setMessage(r.enabled?"Revisión guardada. No se publicó ni aprobó una campaña.":"Revisión retirada. Se conserva el historial.");}}
  catch(e){if(current()){setMessage(e instanceof Error?e.message:"No se pudo guardar.");if(e instanceof Error&&"conflict" in e&&e.conflict===true)setConflict(true);setConfirmed(false);}}
 });}
 const canSave=loaded&&!busy&&!conflict&&confirmed&&!!reason.trim()&&(revoke?review?.enabled===true:(!exclusive||!!partner)&&(!partner||partners.some(p=>p.slug===partner&&p.active))&&(family!=="education"||relevant)&&/^https:\/\//.test(evidence.trim())&&instants.length===1&&Date.parse(instants[0]!)>Date.now());
 return <section aria-label="Revisiones privadas de ubicaciones" className="space-y-3 rounded-lg border border-sk-border-2 p-3 min-w-0">
  <h5 className="font-semibold text-sk-text-1">Contextos editoriales · torneos, clubes, ligas, educación y promociones</h5>
  <p className="text-sm text-sk-text-2">La revisión identifica dónde corresponde una pieza. No habilita ubicaciones, mercados ni campañas. Las cinco ubicaciones requieren la integración de publicación antes de utilizarse.</p>
  <label className="block text-sm">Ruta canónica de Sharkania<input className={field} placeholder="/tournament/slug, /clubs/slug, /glosario" maxLength={512} disabled={busy||loaded} value={path} onChange={e=>setPath(e.target.value)}/></label>
  <div className="flex flex-wrap gap-2"><button className={action} disabled={busy||!family||loaded&&!conflict} onClick={()=>void load()}>{conflict?"Recargar revisión y descartar cambios":"Consultar ruta"}</button>
   <button className={action} disabled={busy} onClick={onClose}>Cerrar y descartar cambios locales</button></div>
  {family&&<p className="text-sm">Familia: {labels[family]}</p>}
  {message&&<p role="status" className="text-sm break-words">{message}</p>}
  {loaded&&<><p className="text-sm break-words">{review?"Revisión "+review.revision+" · "+(review.enabled?"Registrada":"Retirada")+" · "+(review.entityId??"Identidad propia de la página estática"):"Sin revisión previa. El servidor comprobará el contenido real de esta ruta."}</p>
   {review?.enabled&&<label className="flex gap-2 text-sm"><input type="checkbox" checked={revoke} disabled={busy||conflict} onChange={e=>{setRevoke(e.target.checked);setConfirmed(false);setReason("");}}/>Retirar revisión existente (conserva historial)</label>}
   <fieldset className="grid gap-2 min-w-0" disabled={busy||conflict}>
    {!revoke&&<>
     <label className="text-sm">Patrocinio {exclusive?"exclusivo obligatorio":"explícito (si corresponde)"}<select className={field} value={partner} onChange={e=>{setPartner(e.target.value);setConfirmed(false);}}><option value="">{exclusive?"Selecciona patrocinador":"Sin patrocinador exclusivo"}</option>
     {partners.filter(p=>p.active||p.slug===partner).map(p=><option key={p.id} value={p.slug} disabled={!p.active}>{p.name}{p.active?"":" · inactivo"}</option>)}</select></label>
     {family==="education"&&<label className="flex gap-2 text-sm"><input type="checkbox" checked={relevant} onChange={e=>{setRelevant(e.target.checked);setConfirmed(false);}}/>Confirmo pertinencia educativa y acceso público.</label>}
     <label className="text-sm">Evidencia editorial HTTPS<input type="url" className={field} maxLength={2000} value={evidence} onChange={e=>{setEvidence(e.target.value);setConfirmed(false);}}/></label>
     <label className="text-sm">Revisar antes de (hora de Chile; máximo 90 días)<input type="datetime-local" className={field} value={due} onChange={e=>{setDue(e.target.value);setConfirmed(false);}}/></label>
     {due&&instants.length!==1&&<p role="alert" className="text-sm text-red-400">Hora inexistente o ambigua. Selecciona otra hora.</p>}
    </>}
    <label className="text-sm">Motivo de {revoke?"retirada":"revisión"}<textarea className={field} maxLength={500} value={reason} onChange={e=>{setReason(e.target.value);setConfirmed(false);}}/></label>
    <label className="flex gap-2 text-sm"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>{revoke?"Confirmo retirar esta revisión.":"Confirmo que comprobé la ruta, evidencia, patrocinio y vigencia reales."}</label>
    <button className={action} disabled={!canSave} onClick={()=>void save()}>{revoke?"Retirar revisión":"Guardar revisión editorial privada"}</button>
   </fieldset></>}
 </section>;
}
