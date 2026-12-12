import {useEffect,useRef,useState} from "react";
import {supabase} from "../../lib/supabase";
import {EditorError} from "../../lib/marketing-v2/advanced-editor";
import {PLACEMENT_LABELS} from "../../lib/marketing-v2/admin-ux";
import type {PlacementKey} from "../../lib/marketing-v2/core";

type Campaign={id:string;title:string;revision:number;status:"draft"|"paused"|"approved";source_url:string|null;destination_url:string|null;starts_at:string|null;ends_at:string|null;review_due_at:string|null;disclosure:string|null;marketing_partners:{slug:string}|null};
type Assignment={id:string;placement_key:PlacementKey;content_id:string|null;desktop_creative_id:string|null;mobile_creative_id:string|null;explicit_device_selection:boolean};
type Piece={id:string;alt:string;editorial_title:string|null;editorial_source_url:string|null;editorial_destination_url:string|null;editorial_review_by:string|null;editorial_verified_on:string|null};
type Market={country_code:string;advertising:string;evidence_url:string|null};
type ContextApproval={assignmentId:string;path:string|null;contextRevision:number|null;boundRevision:number|null;eligible:boolean};
type Review={campaign:Campaign;assignments:Assignment[];pieces:Piece[];markets:Market[];contexts:ContextApproval[]};
const field="w-full min-w-0 rounded-lg border border-sk-border-2 bg-sk-bg-1 p-2";
const button="rounded-lg border border-sk-border-2 px-3 py-2 text-sk-accent disabled:opacity-40";
const labels={draft:"Borrador",paused:"Pausada",approved:"Aprobada"};
// Mirrors the current hosted admin_publication pilot; informational only, never grants permission.
const reviewedSlots=new Set<PlacementKey>(["tournament_info","club_info","league_info","education_end","promotion_detail"]);
const currentPublisherSlots=new Set<PlacementKey>(["home_featured","home_directory","promotion_directory","article_mid","article_end","article_sidebar","ranking_info","calendar_info","news_directory",...reviewedSlots]);
function parseContexts(value:unknown,assignments:Assignment[]):ContextApproval[]{
 const expected=assignments.filter(a=>reviewedSlots.has(a.placement_key));
 if(!Array.isArray(value)||value.length!==expected.length)throw new EditorError("Contextos de publicación incompletos.");
 const seen=new Set<string>();const rev=(v:unknown)=>v===null||typeof v==="number"&&Number.isInteger(v)&&v>=1&&v<=2147483647;
 for(const c of value){
  if(!c||typeof c!=="object"||!expected.some(a=>a.id===c.assignmentId)||seen.has(c.assignmentId)||!(c.path===null||typeof c.path==="string"&&c.path.length<=512&&/^\/[a-z0-9]+(-[a-z0-9]+)*(\/[a-z0-9]+(-[a-z0-9]+)*){0,2}$/.test(c.path))||!rev(c.contextRevision)||!rev(c.boundRevision)||typeof c.eligible!=="boolean"||c.eligible&&(c.path===null||c.contextRevision===null||c.contextRevision!==c.boundRevision))throw new EditorError("Contexto de publicación inválido.");
  seen.add(c.assignmentId);
 }
 return value as ContextApproval[];
}
function checked<T>(r:{data:T;error:{message?:string;code?:string}|null}):NonNullable<T>{
 if(r.error||r.data==null)throw new EditorError(r.error?.code==="40001"?"Conflicto de revisión. Recarga la campaña.":r.error?.message??"Operación no disponible.",r.error?.code==="40001");
 return r.data as NonNullable<T>;
}
function host(s:string|null){try{const u=new URL(s??"");return u.protocol==="https:"&&!u.username&&!u.password&&!u.port?u.hostname:null;}catch{return null;}}
export function MarketingV2Publication({blocked,run,onChanged}:{blocked:boolean;run:(f:(current:()=>boolean)=>Promise<void>)=>Promise<void>;onChanged:(id:string,current:()=>boolean)=>Promise<void>}){
 const [rows,setRows]=useState<Campaign[]>([]),[review,setReview]=useState<Review|null>(null);
 const [countries,setCountries]=useState(""),[evidence,setEvidence]=useState(""),[disclosure,setDisclosure]=useState(""),[reason,setReason]=useState(""),[confirmed,setConfirmed]=useState(false);
 const local=useRef(0);
 useEffect(()=>{const {data}=supabase.auth.onAuthStateChange(e=>{if(e==="SIGNED_OUT"){local.current++;setRows([]);setReview(null);setCountries("");setEvidence("");setDisclosure("");setReason("");setConfirmed(false);}});return()=>{local.current++;data.subscription.unsubscribe();};},[]);
 const reset=()=>{setReview(null);setConfirmed(false);setReason("");setCountries("");setEvidence("");setDisclosure("");};
 async function catalog(){
  const result=await supabase.from("marketing_campaigns").select("id,title,revision,status,source_url,destination_url,starts_at,ends_at,review_due_at,disclosure,marketing_partners(slug)").in("status",["draft","paused","approved"]).order("updated_at",{ascending:false}).limit(101);
  const value=checked(result) as unknown as Campaign[];
  if(!Array.isArray(value)||value.length>100)throw new EditorError("Catálogo fuera del límite.");
  return value;
 }
 async function load(){await run(async current=>{const epoch=local.current;const result=await catalog();if(current()&&epoch===local.current){setRows(result);reset();}});}
 async function open(id:string){await run(async current=>{const epoch=local.current;const list=await catalog(),c=list.find(x=>x.id===id);if(!c)throw new EditorError("Campaña no disponible.");
  const [a,k,m]=await Promise.all([
   supabase.from("marketing_assignments").select("id,placement_key,content_id,desktop_creative_id,mobile_creative_id,explicit_device_selection").eq("campaign_id",id).limit(201),
   supabase.from("marketing_creatives").select("id,alt,editorial_title,editorial_source_url,editorial_destination_url,editorial_review_by,editorial_verified_on").eq("campaign_id",id).limit(101),
   supabase.from("marketing_market_permissions").select("country_code,advertising,evidence_url").eq("campaign_id",id).limit(101)
  ]);const assignments=checked(a) as unknown as Assignment[],pieces=checked(k) as unknown as Piece[],markets=checked(m) as unknown as Market[];
  const contexts=assignments.some(a=>reviewedSlots.has(a.placement_key))?parseContexts(checked(await supabase.rpc("marketing_read_surface_publication_contexts",{p_campaign:id,p_expected_revision:c.revision})),assignments):[];
  const latest=checked(await supabase.from("marketing_campaigns").select("revision,status").eq("id",id).single());
  if(latest.revision!==c.revision||latest.status!==c.status||assignments.length>200||pieces.length>100||markets.length>100)throw new EditorError("Recarga: la campaña cambió o supera el límite.",true);
  if(current()&&epoch===local.current){setRows(list);setReview({campaign:c,assignments,pieces,markets,contexts});setCountries(markets.filter(x=>x.advertising==="allowed").map(x=>x.country_code).join(", "));setEvidence("");setDisclosure(c.disclosure??"");setReason("");setConfirmed(false);}
 });}
 const selected=review?review.pieces.filter(k=>review.assignments.some(a=>a.desktop_creative_id===k.id||a.mobile_creative_id===k.id)):[];
 const unsupported=review?[...new Set(review.assignments.filter(a=>!currentPublisherSlots.has(a.placement_key)).map(a=>a.placement_key))]:[];
 const invalidContexts=review?.contexts.filter(c=>!c.eligible)??[];
 const missingMetadata=selected.filter(k=>!k.editorial_title?.trim()||!host(k.editorial_source_url)||!host(k.editorial_destination_url)||!k.editorial_review_by||!k.editorial_verified_on);
 const hosts=Array.from(new Set([host(review?.campaign.destination_url??null),...selected.map(k=>host(k.editorial_destination_url))].filter((h):h is string=>!!h))).sort();
 const codes=countries.split(",").map(s=>s.trim().toUpperCase()).filter(Boolean);
 const canApprove=!!review&&review.campaign.status!=="approved"&&review.campaign.marketing_partners?.slug==="wptglobal"&&unsupported.length===0&&invalidContexts.length===0&&selected.length>0&&codes.length>0&&codes.length<=30&&codes.every(c=>/^[A-Z]{2}$/.test(c))&&new Set(codes).size===codes.length&&!!host(evidence)&&!!disclosure.trim()&&hosts.length>0;
 async function transition(action:"approve"|"pause"|"archive"){if(!review||!confirmed||blocked||!reason.trim()||(action==="approve"&&!canApprove))return;
  const c=review.campaign;if(!window.confirm(action==="approve"?"¿Confirmas la autorización de las piezas, destinos, países y método de control indicados? La entrega depende del interruptor general.":action==="pause"?"¿Pausar esta campaña?":"¿Archivar definitivamente esta campaña?"))return;
  await run(async current=>{const result=checked(await supabase.rpc("marketing_admin_publication",{p_id:c.id,p_expected_revision:c.revision,p_action:action,p_countries:action==="approve"?codes:[],p_evidence:action==="approve"?evidence:"",p_hosts:action==="approve"?hosts:[],p_disclosure:action==="approve"?disclosure:"",p_reason:reason,p_confirmed:true}));
   if(result.id!==c.id||result.revision!==c.revision+1||result.status!==(action==="approve"?"approved":action==="pause"?"paused":"archived"))throw new EditorError("Respuesta inesperada. Recarga antes de repetir.",true);
   if(!current())return;reset();setRows([]);await onChanged(c.id,current);const list=await catalog();if(current())setRows(list);
  });
 }
 return <details className="rounded-lg border border-sk-border-2 p-3 space-y-3"><summary className="cursor-pointer font-semibold">Publicación V2 · autorización y estado</summary>
 <p className="text-sm text-sk-text-2">La autorización no modifica el interruptor general, los consentimientos ni la medición. Piloto de publicación WPT Global; otras salas mantienen la denegación. Guarda primero los cambios del editor.</p>
 <button type="button" className={button} disabled={blocked} onClick={()=>void load()}>Consultar campañas</button>
 <label className="block text-sm">Campaña guardada<select className={field} disabled={blocked} value={review?.campaign.id??""} onChange={e=>e.target.value?void open(e.target.value):reset()}><option value="">Seleccionar</option>{rows.map(c=><option key={c.id} value={c.id}>{c.title} · {labels[c.status]} v{c.revision}</option>)}</select></label>
 {review&&<fieldset disabled={blocked} className="space-y-3 text-sm"><legend className="font-semibold">{labels[review.campaign.status]} · revisión {review.campaign.revision}</legend>
 <p>Fuente: {review.campaign.source_url??"Pendiente"}</p><p className="break-all">Destino: {review.campaign.destination_url??"Pendiente"}</p>
 <p>Inicio: {review.campaign.starts_at??"Pendiente"} · Fin: {review.campaign.ends_at??"Pendiente"} · Revisión: {review.campaign.review_due_at??"Pendiente"} (UTC)</p>
 <p className="font-semibold">Asignaciones y piezas exactas</p>
 {review.campaign.status!=="approved"&&unsupported.length>0&&<p role="alert" className="text-amber-400">Todavía sin soporte de publicación: {unsupported.map(p=>PLACEMENT_LABELS[p]??p).join(", ")}. La aprobación actual rechaza estas propuestas; conserva el borrador hasta habilitar las superficies.</p>}
 {invalidContexts.length>0&&<p role="alert" className="text-amber-400">{invalidContexts.length} asignaciones sin vínculo editorial vigente. Retira las propuestas generales y revisa/guarda las específicas en el borrador. Si la campaña está pausada y cambió su revisión contextual, prepara un nuevo borrador; no se renueva automáticamente la autorización.</p>}
 {review.campaign.status!=="approved"&&missingMetadata.length>0&&<p className="text-amber-400">{missingMetadata.length} imágenes seleccionadas con metadatos incompletos. Usa «Completar metadatos comunes de imágenes» en el editor y vuelve a consultar la campaña.</p>}
 {review.assignments.map(a=><div className="border rounded p-2" key={a.id}><p>{PLACEMENT_LABELS[a.placement_key]??a.placement_key} · {review.contexts.find(c=>c.assignmentId===a.id)?.path??a.content_id??"General"}</p>{reviewedSlots.has(a.placement_key)&&<p className="break-all text-xs">{(()=>{const c=review.contexts.find(x=>x.assignmentId===a.id);return c?.eligible?"Contexto revisado v"+c.contextRevision:"Sin vínculo vigente · asignación v"+(c?.boundRevision??"—")+" / contexto v"+(c?.contextRevision??"—");})()}</p>}{(["desktop","mobile"] as const).map(d=>{const k=review.pieces.find(p=>p.id===(d==="desktop"?a.desktop_creative_id:a.mobile_creative_id));return <div key={d} className="break-all"><strong>{d==="desktop"?"PC":"Móvil"}:</strong> {k?<>{k.alt} · {k.editorial_title??"Título pendiente"} · {k.editorial_destination_url??"Destino pendiente"} · fuente {k.editorial_source_url??"Pendiente"} · revisión {k.editorial_review_by??"Pendiente"}</>:"Sin imagen"}</div>;})}</div>)}
 <p>Permisos registrados: {review.markets.map(m=>m.country_code+" "+m.advertising).join(", ")||"Ninguno"}</p>
 {review.campaign.status!=="approved"?<><label className="block">Países expresamente autorizados (ISO de dos letras, separados por coma)<input className={field} value={countries} onChange={e=>{setCountries(e.target.value);setConfirmed(false);}} placeholder="CL"/></label>
 <label className="block">Fuente HTTPS que acredita la autorización de todos los países seleccionados<input className={field} value={evidence} onChange={e=>{setEvidence(e.target.value);setConfirmed(false);}}/></label>
 <label className="block">Aviso de afiliación<input className={field} maxLength={500} value={disclosure} onChange={e=>{setDisclosure(e.target.value);setConfirmed(false);}}/></label>
 <p>Dominios a autorizar: {hosts.join(", ")||"Pendientes"}. Vigencia de permisos hasta la fecha de revisión de la campaña. Al reaprobar una pausada se deniegan los países omitidos.</p>
 <p>Control: declaración de 18 años, ubicación de IP (no residencia), riesgo desconocido únicamente para WPT cuando se permite expresamente.</p></>:<p>Para cambiar permisos, pausa y vuelve a autorizar la campaña con la lista exacta. No se eliminan registros históricos.</p>}
 <label className="block">Motivo y referencia de aprobación o cambio<input className={field} maxLength={500} value={reason} onChange={e=>{setReason(e.target.value);setConfirmed(false);}}/></label>
 <label className="flex gap-2"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>{review.campaign.status==="approved"?"Confirmo el cambio de estado.":"Confirmo que he revisado y autorizado expresamente las piezas, destinos, países, vigencia y requisitos de audiencia aplicables; la declaración de edad y el método territorial son admisibles para estos mercados."}</label>
 <div className="flex flex-wrap gap-2">{review.campaign.status!=="approved"?<button type="button" className={button} disabled={!canApprove||!confirmed||!reason.trim()} onClick={()=>void transition("approve")}>Aprobar para publicación</button>:<button type="button" className={button} disabled={!confirmed||!reason.trim()} onClick={()=>void transition("pause")}>Pausar</button>}
 <button type="button" className={button} disabled={!confirmed||!reason.trim()} onClick={()=>void transition("archive")}>Archivar</button></div>
 </fieldset>}</details>;
}
