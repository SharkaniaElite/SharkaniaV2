import { useEffect, useMemo, useState } from "react";
import { supabase } from "../../lib/supabase";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { Mail, Filter, RefreshCw, Send, CheckCircle2, Circle, AlertCircle, Download } from "lucide-react";
import { IGNITION_FECHA1, fecha1AccessInstructions } from "../../lib/ignition-liga-fecha1";

interface Player {
  id:string; display_name:string|null; email:string|null;
  ignition_nickname:string|null; ignition_email:string|null;
  created_at:string; ignition_linked_at:string|null;
  ignition_status:string|null;
}
type Status = "not_queued"|"pending"|"sent"|"failed"|"ineligible";
type Filter = Status | "all";
type Delivery = { eligible:boolean; queue_status:Status };
const DATE_OPTIONS = [
  {key:"ignition-2026-11-welcome",label:"Bienvenida: cuatro fechas",date:"",num:0},
  {key:"ignition-2026-11-05",label:"Fecha 1 - 5 noviembre",date:"5",num:1},
  {key:"ignition-2026-11-12",label:"Fecha 2 - 12 noviembre",date:"12",num:2},
  {key:"ignition-2026-11-19",label:"Fecha 3 - 19 noviembre",date:"19",num:3},
  {key:"ignition-2026-11-26",label:"Fecha 4 - 26 noviembre",date:"26",num:4},
  {key:"ignition-2026-11-30",label:"Fecha 4 - 30 noviembre (reprogramada)",date:"30",num:4},
];
const DATE_STATUSES: Record<Status,string> = {
  not_queued:"Sin preparar",pending:"En cola",sent:"Aceptado por Resend",
  failed:"Fallido",ineligible:"No elegible",
};
function defaultSubject(key:string):string {
  const choice=DATE_OPTIONS.find(item=>item.key===key);
  if(!choice)return "";
  return choice.num===0 ? "Liga SHARKANIA | Información de las cuatro fechas" :
    "Liga SHARKANIA | Información fecha " + choice.num + " (" + choice.date + "/11)";
}
function defaultMessage(key:string):string {
  const choice=DATE_OPTIONS.find(item=>item.key===key);
  if(!choice)return "";
  if(key==="ignition-2026-11-30")return [
    "Hola {{nickname}},", "",
    "La fecha final de la Liga SHARKANIA, prevista para el jueves 26 de noviembre, fue suspendida y reprogramada para hoy lunes 30 de noviembre.",
    "Hora: 21:00, horario de Chile.",
    "Contraseña: [COMPLETAR CLAVE]", "",
    "Recuerda que esta última fecha otorga puntos dobles.", "",
    "Todos los detalles del torneo en https://sharkania.com/noticias/liga-sharkania-fecha-4-final-noviembre-2026-puntos-dobles", "",
    "¡Nos vemos en las mesas!",
    "SHARKANIA",
  ].join("\n");
  if(choice.num===0)return [
    "Hola {{nickname}},","","Bienvenido a la Liga SHARKANIA de noviembre.",
    "Jueves 5: [COMPLETAR CLAVE 1]",
    "Jueves 12: [COMPLETAR CLAVE 2]",
    "Jueves 19: [COMPLETAR CLAVE 3]",
    "Jueves 26: [COMPLETAR CLAVE 4]","",
    fecha1AccessInstructions(), "",
    "Los torneos comienzan a las 21:00, hora de Chile.",
    "Consulta las bases oficiales en sharkania.com.",
    "SHARKANIA",
  ].join("\n");
  return [
    "Hola {{nickname}},",
    "",
    "Hoy jueves " + choice.date + " de noviembre jugamos la fecha " + choice.num + " de la Liga SHARKANIA.",
    "Hora: 21:00, horario de Chile.",
    "Contraseña: [COMPLETAR CLAVE]",
    "",
    ...(choice.num === 1 ? [fecha1AccessInstructions(),""] : []),
    "Consulta las bases oficiales y los requisitos de participación.",
    "SHARKANIA",
  ].join("\n");
}
// Escape CSV fields (including Excel formula prefixes) so user-entered nicknames
// cannot be interpreted as spreadsheet formulas.
function csvCell(value:string|null):string {
  const trimmed=(value??"").trim();
  const safe=/^[=+\-@\t\r\n]/.test(trimmed)?"'"+trimmed:trimmed;
  return '"'+safe.replace(/"/g,'""')+'"';
}
function formatDate(value:string|null,withTime=false):string {
  if(!value)return "—";
  const d=new Date(value);
  if(Number.isNaN(d.getTime()))return "—";
  return new Intl.DateTimeFormat("es-CL",{timeZone:"America/Santiago",day:"2-digit",month:"2-digit",year:"numeric",
    ...(withTime ? {hour:"2-digit",minute:"2-digit"} : {})}).format(d);
}

export function IgnitionClaimsTab(){
  const [campaignKey,setCampaignKey]=useState("ignition-2026-11-welcome");
  const [subject,setSubject]=useState(defaultSubject("ignition-2026-11-welcome"));
  const [content,setContent]=useState(defaultMessage("ignition-2026-11-welcome"));
  const [players,setPlayers]=useState<Player[]>([]);
  const [delivery,setDelivery]=useState<Map<string,Delivery>>(new Map());
  const [ready,setReady]=useState(false);
  const [loading,setLoading]=useState(true);
  const [sending,setSending]=useState(false);
  const [filter,setFilter]=useState<Filter>("not_queued");
  const [selectedIds,setSelectedIds]=useState<Set<string>>(new Set());
  const [message,setMessage]=useState("");
  const [csvMessage,setCsvMessage]=useState("");
  const [autoEnabled,setAutoEnabled]=useState(false);
  const [autoSavedSubject,setAutoSavedSubject]=useState("");
  const [autoSavedBody,setAutoSavedBody]=useState("");
  const [autoReady,setAutoReady]=useState(false);
  const [autoSaving,setAutoSaving]=useState(false);
  const [autoMessage,setAutoMessage]=useState("");
  const [validatingId,setValidatingId]=useState<string|null>(null);

  async function refresh(key:string){
    setLoading(true);setReady(false);
    try {
      const [p,d]=await Promise.all([
        supabase.from("profiles")
          .select("id,display_name,email,ignition_nickname,ignition_email,created_at,ignition_linked_at,ignition_status")
          .eq("ignition_league_player",true).order("ignition_linked_at",{ascending:false}),
        supabase.rpc("ignition_campaign_recipients",{p_campaign_key:key}),
      ]);
      if(p.error)throw p.error;
      if(d.error)throw d.error;
      const map=new Map<string,Delivery>();
      for(const row of (d.data??[]) as Array<{player_id:string;eligible:boolean;queue_status:Status}>){
        map.set(row.player_id,{eligible:row.eligible,queue_status:row.queue_status});
      }
      setDelivery(map);
      setPlayers((p.data??[]) as Player[]);
      setReady(true);
    } catch(err){
      setDelivery(new Map());setPlayers([]);setReady(false);
      setMessage("❌ No se pudo leer el estado de los envíos. El botón de envío queda inhabilitado: " +
        (err instanceof Error?err.message:"error de conexión"));
    } finally{setLoading(false)}
  }
  useEffect(()=>{void refresh(campaignKey)},[campaignKey]);

  useEffect(()=>{
    let active=true;
    const readSettings=async()=>{
      const {data,error}=await supabase.rpc("get_ignition_auto_welcome_settings");
      if(!active)return;
      if(error){
        setAutoReady(false);
        setAutoMessage("No se pudo leer la configuración automática. No se activará ninguna automatización.");
        return;
      }
      const saved=data as {enabled?:boolean;subject?:string;body_text?:string}|null;
      const savedSubject=saved?.subject||defaultSubject("ignition-2026-11-welcome");
      const savedBody=saved?.body_text||defaultMessage("ignition-2026-11-welcome");
      setAutoEnabled(saved?.enabled===true);
      setAutoSavedSubject(savedSubject);
      setAutoSavedBody(savedBody);
      setAutoReady(true);
      // Only replace defaults if the welcome editor was not changed by the admin.
      setSubject(current=>current===defaultSubject("ignition-2026-11-welcome")?savedSubject:current);
      setContent(current=>current===defaultMessage("ignition-2026-11-welcome")?savedBody:current);
    };
    void readSettings();
    return()=>{active=false};
  },[]);
  const statusOf=(id:string):Status=>ready?(delivery.get(id)?.queue_status??"ineligible"):"ineligible";
  const selectable=(id:string)=>ready && delivery.get(id)?.eligible===true &&
    (statusOf(id)==="not_queued" || statusOf(id)==="failed");
  const counts=useMemo(()=>{
    const res:Record<Filter,number>={all:players.length,not_queued:0,pending:0,sent:0,failed:0,ineligible:0};
    for(const p of players)res[ready?(delivery.get(p.id)?.queue_status??"ineligible"):"ineligible"]++;
    return res;
  },[players,ready,delivery]);
  const filtered=useMemo(()=>filter==="all"?players:players.filter(p=>statusOf(p.id)===filter),
    [players,filter,delivery,ready]);
  function downloadLinkedPlayersCsv(){
    // Export the same complete linked-player dataset as "Todos", independently
    // of the visible filter, email campaign, selections or mailing eligibility.
    if(!ready||loading||players.length===0)return;
    const rows:(string|null)[][]=[
      ["email_ignition","email_sharkania","nickname_ignition"],
      ...players.map(p=>[p.ignition_email,p.email,p.ignition_nickname]),
    ];
    const content="\uFEFF"+rows.map(row=>row.map(csvCell).join(",")).join("\r\n")+"\r\n";
    const file=new Blob([content],{type:"text/csv;charset=utf-8"});
    const url=URL.createObjectURL(file);
    const anchor=document.createElement("a");
    const date=new Intl.DateTimeFormat("sv-SE",{
      timeZone:"America/Santiago",year:"numeric",month:"2-digit",day:"2-digit",
    }).format(new Date());
    anchor.href=url;
    anchor.download="sharkania-ignition-vinculados-"+date+".csv";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(()=>URL.revokeObjectURL(url),1000);
    const missing=players.filter(p=>!p.ignition_email?.trim()).length;
    setCsvMessage("CSV de "+players.length+" vinculados generado."+
      (missing?" "+missing+" registro(s) sin correo de Ignition; revisa la columna email_sharkania.":"")+
      " Incluye también vinculaciones pendientes, no solo las elegibles para correos.");
  }
  function selectAll(){
    const ids=filtered.filter(p=>selectable(p.id)).map(p=>p.id);
    const already=ids.length>0&&ids.every(id=>selectedIds.has(id));
    setSelectedIds(already?new Set():new Set(ids));
  }
  function toggle(id:string){
    if(!selectable(id))return;
    setSelectedIds(prev=>{
      const next=new Set(prev);
      if(next.has(id))next.delete(id);else next.add(id);
      return next;
    });
  }
  async function saveAutoWelcome(){
    if(campaignKey!=="ignition-2026-11-welcome" || !autoReady || autoSaving)return;
    if(autoEnabled && /\[(COMPLETAR|CLAVE|CONTRASEÑA)[^\]]*\]/i.test(content)){
      setAutoMessage("❌ Reemplaza las cuatro contraseñas de ejemplo antes de activar.");
      return;
    }
    if(autoEnabled && !window.confirm("¿Activar el envío automático de esta bienvenida SOLO para nuevas vinculaciones verificadas desde ahora? Los jugadores actuales no recibirán un correo nuevo por activar la opción."))return;
    if(!autoEnabled && !window.confirm("¿Guardar con el envío automático desactivado?"))return;
    setAutoSaving(true);setAutoMessage("");
    try {
      const {error}=await supabase.rpc("save_ignition_auto_welcome_settings",{
        p_enabled:autoEnabled,p_subject:subject,p_body_text:content,
      });
      if(error)throw error;
      setAutoSavedSubject(subject);setAutoSavedBody(content);
      setAutoMessage(autoEnabled?"✅ Bienvenida automática activada para nuevos jugadores confirmados y validados.":"✅ Automatización desactivada. El panel manual permanece disponible.");
    }catch(err){
      setAutoMessage("❌ No se guardó la automatización: "+(err instanceof Error?err.message:"Error desconocido"));
    }finally{setAutoSaving(false)}
  }
  async function verifyPlayer(player:Player){
    if(player.ignition_status!=="pending")return;
    if(!window.confirm("¿Has comprobado externamente que el nickname '"+(player.ignition_nickname||"")+"' pertenece al jugador y que cumple la elegibilidad? Se validará su vinculación, y recibirá la bienvenida automática si está activada."))return;
    setValidatingId(player.id);setMessage("");
    try {
      const {error}=await supabase.rpc("verify_ignition_pending_player",{p_player_id:player.id});
      if(error)throw error;
      setMessage("✅ Vinculación validada. La bienvenida se preparará automáticamente solo si el correo está confirmado y la configuración está activa.");
      await refresh(campaignKey);
    }catch(err){
      setMessage("❌ No se pudo validar: "+(err instanceof Error?err.message:"Error desconocido"));
    }finally{setValidatingId(null)}
  }
  function changeCampaign(key:string){
    if(!DATE_OPTIONS.some(o=>o.key===key))return;
    setCampaignKey(key);
    setSubject(key==="ignition-2026-11-welcome"&&autoReady?autoSavedSubject:defaultSubject(key));
    setContent(key==="ignition-2026-11-welcome"&&autoReady?autoSavedBody:defaultMessage(key));
    setFilter("not_queued");setSelectedIds(new Set());setMessage("");
  }
  async function queueSelected(){
    const ids=[...selectedIds];
    if(!ids.length||!ready)return;
    if(ids.some(id=>statusOf(id)!=="not_queued")){
      setMessage("❌ Para preparar selecciona solamente jugadores Sin preparar.");return;
    }
    if(!subject.trim()||!content.trim()){setMessage("❌ Escribe asunto y mensaje.");return;}
    if(/\[(COMPLETAR|CLAVE|CONTRASEÑA)[^\]]*\]/i.test(content)){
      setMessage("❌ Reemplaza las contraseñas de ejemplo antes de preparar la cola.");return;
    }
    const date=DATE_OPTIONS.find(x=>x.key===campaignKey)?.label||campaignKey;
    if(!window.confirm("¿Preparar " + ids.length + " mensajes para " + date +
      "? El Worker enviará los correos posteriormente. Esta acción NO es una prueba."))return;
    setSending(true);setMessage("");
    try {
      const {data,error}=await supabase.rpc("queue_ignition_selected_campaign",{
        p_campaign_key:campaignKey,p_user_ids:ids,p_subject:subject.trim(),p_body_text:content.trim(),
      });
      if(error)throw error;
      const report=data as {queued:number;already_prepared:number;excluded:number}|null;
      setMessage("✅ En cola: " + (report?.queued??0) + ". Ya preparados: " +
        (report?.already_prepared??0) + ". No elegibles: " + (report?.excluded??0) +
        ". La aceptación no equivale a entrega.");
      setSelectedIds(new Set());await refresh(campaignKey);
    } catch(err){
      setMessage("❌ No se pudieron preparar los correos: " +
        (err instanceof Error?err.message:"Error desconocido"));
    } finally{setSending(false)}
  }
  async function retrySelected(){
    const ids=[...selectedIds];
    if(!ids.length||ids.some(id=>statusOf(id)!=="failed")){setMessage("❌ Selecciona solamente correos fallidos.");return;}
    if(!window.confirm("¿Reintentar " + ids.length + " mensajes fallidos de esta fecha?"))return;
    setSending(true);
    try {
      const {data,error}=await supabase.rpc("retry_ignition_failed_campaign",{
        p_campaign_key:campaignKey,p_user_ids:ids,
      });
      if(error)throw error;
      setMessage("✅ " + (data??0) + " mensaje(s) volvieron a la cola.");
      setSelectedIds(new Set());await refresh(campaignKey);
    } catch(err){
      setMessage("❌ No se pudieron reintentar: " +(err instanceof Error?err.message:"Error desconocido"));
    }finally{setSending(false)}
  }
  const onlyFailed=selectedIds.size>0&&[...selectedIds].every(id=>statusOf(id)==="failed");
  if(loading&&players.length===0)return <div className="flex justify-center p-12"><Spinner size="lg"/></div>;
  return <div className="space-y-6">
    <section className="rounded-xl border border-sk-border-2 bg-sk-bg-2 p-6">
      <h3 className="mb-2 flex items-center gap-2 text-sk-lg font-bold text-sk-text-1"><Mail size={20} className="text-sk-accent"/>Correos Ignition · envío manual</h3>
      <p className="mb-5 text-sm text-sk-text-3">Selecciona la fecha, escribe el texto y elige destinatarios. El panel solo prepara la cola cuando lo confirmas; no envía mensajes al abrirse.</p>
      <div className="grid gap-5 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <div><label htmlFor="ignition-campaign" className="mb-2 block text-xs font-semibold text-sk-text-2">Fecha o bienvenida</label>
            <select id="ignition-campaign" value={campaignKey} onChange={e=>changeCampaign(e.target.value)}
              className="w-full rounded-md border border-sk-border-2 bg-sk-bg-0 p-3 text-sm text-sk-text-1">
              {DATE_OPTIONS.map(o=><option key={o.key} value={o.key}>{o.label}</option>)}
            </select></div>
          <div><label htmlFor="ignition-subject" className="mb-2 block text-xs font-semibold text-sk-text-2">Asunto</label>
            <input id="ignition-subject" value={subject} maxLength={180} onChange={e=>setSubject(e.target.value)}
              className="w-full rounded-md border border-sk-border-2 bg-sk-bg-0 p-3 text-sm text-sk-text-1"/></div>
          <div><label htmlFor="ignition-content" className="mb-2 block text-xs font-semibold text-sk-text-2">Texto del correo (usa {"{{nickname}}"} para personalizar)</label>
            <textarea id="ignition-content" rows={10} maxLength={7000} value={content} onChange={e=>setContent(e.target.value)}
              className="w-full rounded-md border border-sk-border-2 bg-sk-bg-0 p-3 text-sm text-sk-text-1"/>
            <p className="mt-1 text-xs text-sk-text-3">Reemplaza todas las contraseñas de ejemplo. Los destinatarios usan el correo confirmado de Sharkania.</p>
            {(campaignKey==="ignition-2026-11-welcome" || campaignKey==="ignition-2026-11-05") && (
              <div className="mt-3 rounded-lg border border-cyan-400/20 bg-sk-bg-3 p-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <span className="text-xs font-semibold text-cyan-200">Guía de acceso · Fecha 1 · ID #82905364</span>
                  <button type="button" onClick={() => setContent(prev =>
                    prev.includes(IGNITION_FECHA1.id) ? prev : prev.trimEnd()+"\n\n"+fecha1AccessInstructions()
                  )} className="rounded-md border border-cyan-500/40 px-3 py-1.5 text-xs font-semibold text-cyan-200 hover:bg-cyan-400/10">
                    Añadir instrucciones y enlace a este correo
                  </button>
                </div>
                <a href={IGNITION_FECHA1.guideUrl} target="_blank" rel="noopener noreferrer" className="mt-3 block">
                  <img src={IGNITION_FECHA1.guidePath} alt="Guía visual de búsqueda del torneo Liga Privada - Fecha 1 en Ignition" loading="lazy" className="h-auto w-full rounded-md border border-sk-border-2" />
                </a>
                <p className="mt-2 text-[11px] text-sk-text-3">El enlace será clicable en el email. El dibujo del lobby es orientativo; ID de fechas 2 a 4 pendientes.</p>
              </div>
            )}
          </div>
        </div>
        <div className="flex flex-col justify-center gap-4 rounded-lg border border-sk-border-2 bg-sk-bg-3 p-5">
          <p className="text-center text-sm text-sk-text-2">Seleccionados: <strong className="text-sk-text-1">{selectedIds.size}</strong></p>
          <p className="text-xs text-sk-text-3">Solo cuentas confirmadas y vinculaciones verificadas. «En cola» no significa «entregado».</p>
          <Button variant="accent" onClick={onlyFailed?retrySelected:queueSelected}
            disabled={sending||!ready||selectedIds.size===0}>
            {sending?<Spinner size="sm"/>:<Send size={16}/>}
            {onlyFailed?"Reintentar fallidos":"Preparar correos en cola"}
          </Button>
        </div>
      </div>
      {message&&<div role="status" aria-live="polite" className="mt-4 rounded-lg border border-sk-border-2 bg-sk-bg-0 p-3 text-sm text-sk-text-1">{message}</div>}
    </section>
    {campaignKey==="ignition-2026-11-welcome" && (
      <section className="rounded-xl border border-cyan-500/25 bg-sk-bg-2 p-5" aria-label="Bienvenida automática para nuevas vinculaciones">
        <h4 className="mb-2 text-base font-bold text-sk-text-1">Bienvenida automática para nuevos jugadores</h4>
        <p className="mb-4 text-sm leading-relaxed text-sk-text-3">
          Una vez que confirmes su correo y valides su vinculación Ignition, el sistema preparará automáticamente esta misma bienvenida.
          Solo afecta a quienes se vinculen DESPUÉS de activar la función. Reutiliza el mismo estado por jugador para evitar duplicados.
        </p>
        <label className="mb-3 flex items-center gap-3 text-sm font-semibold text-sk-text-1">
          <input type="checkbox" checked={autoEnabled} disabled={!autoReady || autoSaving}
            onChange={e=>setAutoEnabled(e.target.checked)} className="h-4 w-4 accent-cyan-400"/>
          Activar bienvenida automática a nuevos jugadores verificados
        </label>
        {autoReady && (subject!==autoSavedSubject || content!==autoSavedBody) && (
          <p className="mb-3 text-xs text-amber-300">Has editado el asunto o mensaje: guarda para actualizar el texto que utilizará la automatización.</p>
        )}
        <Button variant="accent" disabled={!autoReady || autoSaving} onClick={saveAutoWelcome}>
          {autoSaving?<Spinner size="sm"/>:"Guardar configuración automática"}
        </Button>
        {autoMessage && <p role="status" className="mt-3 text-sm text-sk-text-2">{autoMessage}</p>}
      </section>
    )}
    <div className="rounded-lg border border-sk-border-2 bg-sk-bg-1 p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <span className="flex items-center gap-2 text-xs text-sk-text-3"><Filter size={15}/> Estado de esta fecha</span>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" onClick={downloadLinkedPlayersCsv}
            disabled={!ready||loading||players.length===0}>
            <Download size={14}/>Generar CSV con todos los vinculados ({counts.all})
          </Button>
          <Button size="sm" variant="secondary" onClick={()=>{setSelectedIds(new Set());setCsvMessage("");void refresh(campaignKey);}} disabled={loading||sending}><RefreshCw size={14}/>Actualizar estados</Button>
        </div>
      </div>
      <p className="mb-3 text-xs text-sk-text-3">CSV para cotejar resultados con Ignition: correo Ignition, correo Sharkania y nickname. Exporta «Todos» sin importar el filtro o estado de correos. Contiene datos personales; compártelo solo por un canal autorizado.</p>
      {csvMessage&&<p role="status" aria-live="polite" className="mb-3 text-xs text-sk-text-2">{csvMessage}</p>}
      <div className="flex flex-wrap gap-2">
        {(["not_queued","pending","sent","failed","ineligible","all"] as Filter[]).map(value=>
          <Button key={value} size="sm" variant={filter===value?"accent":"secondary"}
            onClick={()=>{setFilter(value);setSelectedIds(new Set());}}>
            {value==="all"?"Todos":DATE_STATUSES[value]} ({counts[value]})
          </Button>)}
      </div>
    </div>
    <div className="overflow-x-auto rounded-xl border border-sk-border-2 bg-sk-bg-2">
      <table className="w-full text-left text-sm">
        <thead className="bg-sk-bg-3 text-[10px] uppercase tracking-wider text-sk-text-3">
          <tr><th className="p-4"><button type="button" onClick={selectAll} disabled={!ready} aria-label="Seleccionar jugadores aptos del filtro"><CheckCircle2 size={20}/></button></th>
            <th className="p-4">Jugador / correo</th><th className="p-4">Ignition</th>
            <th className="p-4">Estado de esta fecha</th><th className="p-4">Cuenta / vinculación</th></tr>
        </thead>
        <tbody>
          {filtered.map(player=>{
            const state=statusOf(player.id),canChoose=selectable(player.id),chosen=selectedIds.has(player.id);
            return <tr key={player.id} onClick={()=>canChoose&&toggle(player.id)}
              className={"border-t border-sk-border-2/60 "+(canChoose?"cursor-pointer hover:bg-sk-bg-3/40":"opacity-75")}>
              <td className="p-4">{canChoose?(chosen?<CheckCircle2 size={20} className="text-sk-accent"/>:<Circle size={20}/>):<AlertCircle size={18}/>}</td>
              <td className="p-4"><strong className="block text-sk-text-1">{player.display_name||player.ignition_nickname||"Jugador"}</strong>
                <span className="text-xs text-sk-text-3">{player.email}</span>
                {player.ignition_email&&player.email&&player.ignition_email.toLowerCase()!==player.email.toLowerCase()&&
                  <span className="block text-[10px] text-amber-400">Email Ignition distinto; se usará el correo confirmado Sharkania.</span>}
              </td>
              <td className="p-4 font-semibold text-orange-400">
                {player.ignition_nickname||"—"}
                {player.ignition_status==="pending" && (
                  <button type="button" disabled={validatingId===player.id}
                    className="mt-2 block rounded border border-orange-500/40 px-2 py-1 text-xs text-orange-300 hover:bg-orange-500/10 disabled:opacity-50"
                    onClick={e=>{e.stopPropagation();void verifyPlayer(player);}}>
                    {validatingId===player.id?"Verificando...":"Validar vinculación"}
                  </button>
                )}
              </td>
              <td className="p-4"><span className={"rounded border px-2 py-1 text-xs "+(state==="sent"?"border-green-500/40 text-green-400":state==="failed"?"border-red-500/40 text-red-400":"border-sk-border-2 text-sk-text-3")}>{DATE_STATUSES[state]}</span></td>
              <td className="p-4 text-xs text-sk-text-3">{formatDate(player.created_at)}<br/>{formatDate(player.ignition_linked_at,true)}</td>
            </tr>;
          })}
          {filtered.length===0&&<tr><td colSpan={5} className="p-10 text-center text-sk-text-3">No hay jugadores en este filtro.</td></tr>}
        </tbody>
      </table>
    </div>
  </div>;
}
