import {useEffect,useRef,useState} from "react";
import {supabase} from "../../lib/supabase";
import {PLACEMENT_LABELS} from "../../lib/marketing-v2/admin-ux";
import {CAN_USE_RELEASE_METADATA} from "../../lib/marketing-v2/advanced-editor";
import type {PlacementKey} from "../../lib/marketing-v2/core";
type Row={campaign_id:string;placement:PlacementKey;impressions:number;qualified_clicks:number;other_clicks:number;terms_clicks:number;ctr:number|null};
const integer=(x:unknown):x is number=>typeof x==="number"&&Number.isSafeInteger(x)&&x>=0;
const uuid=(x:unknown):x is string=>typeof x==="string"&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(x);
function parse(value:unknown,days:7|30):Row[]{
 if(!value||typeof value!=="object"||Array.isArray(value))throw Error("report");
 const r=value as Record<string,unknown>;
 if(r.days!==days||!Array.isArray(r.rows)||r.rows.length>500)throw Error("report");
 return r.rows.map((item:unknown)=>{
  if(!item||typeof item!=="object"||Array.isArray(item))throw Error("row");
  const x=item as Record<string,unknown>;
  if(Object.keys(x).length!==7||!uuid(x.campaign_id)||typeof x.placement!=="string"||!Object.hasOwnProperty.call(PLACEMENT_LABELS,x.placement)||!integer(x.impressions)||!integer(x.qualified_clicks)||!integer(x.other_clicks)||!integer(x.terms_clicks)||x.qualified_clicks>x.impressions||
    (x.impressions===0?x.ctr!==null:typeof x.ctr!=="number"||!Number.isFinite(x.ctr)||x.ctr<0||x.ctr>1))throw Error("row");
  return x as Row;
 });
}
export function MarketingV2MeasurementReport({campaigns}:{campaigns:readonly {id:string;title:string}[]}){
 const [days,setDays]=useState<7|30>(7),[rows,setRows]=useState<Row[]|null>(null),[message,setMessage]=useState(""),[busy,setBusy]=useState(false),[signedIn,setSignedIn]=useState(false);
 const pending=useRef<AbortController|null>(null);
 useEffect(()=>{
  let active=true;
  const {data:{subscription}}=supabase.auth.onAuthStateChange((_event,session)=>{
   if(!active)return;
   pending.current?.abort();pending.current=null;setRows(null);setMessage("");setBusy(false);
   setSignedIn(!!session?.user&&!session.user.is_anonymous);
  });
  return()=>{active=false;pending.current?.abort();pending.current=null;subscription.unsubscribe();};
 },[]);
 const load=async()=>{
  if(!CAN_USE_RELEASE_METADATA||!signedIn||pending.current)return;
  const ctl=new AbortController();pending.current=ctl;setBusy(true);setRows(null);setMessage("");
  const timer=setTimeout(()=>ctl.abort(),8000);
  try{
   const {data,error}=await supabase.rpc("marketing_admin_measurement_report",{p_days:days}).abortSignal(ctl.signal);
   if(pending.current!==ctl)return;
   if(ctl.signal.aborted||error)throw Error("report");
   const result=parse(data,days);setRows(result);setMessage(result.length?"Reporte consultado.":"No hay eventos conservados en este período.");
  }catch{if(pending.current===ctl)setMessage("Reporte no disponible o acceso rechazado. No se han mostrado cifras estimadas.");}
  finally{clearTimeout(timer);if(pending.current===ctl){pending.current=null;setBusy(false);}}
 };
 return <details className="rounded-lg border border-sk-border-2 p-3"><summary className="cursor-pointer font-semibold text-sk-text-1">Estadísticas V2 · acceso privado</summary>
 <p className="my-2 text-sm text-sk-text-2">Solo eventos de V2 conservados y admitidos bajo las autorizaciones aplicables. Las visitas contextuales sin cuenta sólo se incluyen si la medición opcional está habilitada y se autoriza explícitamente en el anuncio. Las cifras no representan el alcance total. El CTR usa clics de afiliación vinculados a impresiones; otros clics y condiciones se muestran por separado. No mide conversiones.</p>
 <div className="flex flex-wrap items-center gap-2"><select aria-label="Período del reporte" value={days} disabled={busy} onChange={e=>{setDays(e.target.value==="30"?30:7);setRows(null);setMessage("");}}><option value="7">Últimos 7 días</option><option value="30">Últimos 30 días</option></select><button type="button" className="rounded border px-3 py-2" disabled={busy||!signedIn} onClick={()=>void load()}>{busy?"Consultando…":"Consultar estadísticas"}</button></div>
 <p role="status" className="my-2 text-sm">{message}</p>
 {rows&&rows.length>0&&<div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr>{["Campaña","Ubicación","Impresiones","Clics vinculados","Otros clics","Condiciones","CTR"].map(h=><th className="p-2" key={h}>{h}</th>)}</tr></thead><tbody>{rows.map(r=><tr key={r.campaign_id+":"+r.placement}>{[campaigns.find(c=>c.id===r.campaign_id)?.title||r.campaign_id,PLACEMENT_LABELS[r.placement],r.impressions,r.qualified_clicks,r.other_clicks,r.terms_clicks,r.ctr===null?"—":(100*r.ctr).toFixed(2)+"%"].map((x,i)=><td key={i} className="p-2">{x}</td>)}</tr>)}</tbody></table></div>}
 </details>;
}
