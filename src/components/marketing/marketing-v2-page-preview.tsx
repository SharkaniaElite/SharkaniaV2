import {createContext,useCallback,useContext,useEffect,useRef,useState} from "react";
import {GUEST_MEASUREMENT_NOTICE} from "../../lib/marketing-v2/guest-measurement-notice";
import type {ReactNode,MouseEvent} from "react";
import {MARKETING_V2_DIRECTORY_CARD_LIMIT} from "../../lib/marketing-v2/core";
import type {EventName} from "../../lib/marketing-v2/analytics";
import {observePromotionVisibility} from "../../lib/marketing-v2/analytics-visibility";
import type {Device,PlacementKey} from "../../lib/marketing-v2/core";
import type {PreviewProjection,PreviewPiece,GuestPermission} from "../../lib/marketing-v2/protected-preview-client";
import {isolatedSurfacePolicy} from "../../lib/marketing-v2/surface-policy";
import type {PublicationMode} from "../../lib/marketing-v2/surface-policy";
type RenderPiece={piece:PreviewPiece;url:string;blob:Blob;emit?:(event:EventName)=>void};
type View={key:string;deadline:number;pieces:RenderPiece[]};
type GuestAPI={grantGuest:(path:string,device:Device,id:string,scope:string,version:string,digest:string,signal:AbortSignal)=>Promise<GuestPermission|null>;recordGuest:(path:string,device:Device,id:string,capability:string,event:EventName,signal:AbortSignal)=>Promise<boolean>;withdrawGuest:(path:string,device:Device,id:string,capability:string,signal:AbortSignal)=>Promise<boolean>};
type GuestScope={api:GuestAPI;path:string;device:Device};
type Props={guestMeasurement?:GuestAPI;path:string;device:Device;mode:PublicationMode;scopeKey?:string;loadPage:(path:string,device:Device,signal:AbortSignal)=>Promise<PreviewProjection>;renewPage?:(path:string,device:Device,signal:AbortSignal)=>Promise<PreviewProjection>;loadAsset:(path:string,device:Device,id:string,signal:AbortSignal,prior?:Blob)=>Promise<Blob|null>;recordEvent?:(path:string,device:Device,id:string,capability:string,event:EventName,signal:AbortSignal)=>Promise<boolean>;children:ReactNode};
const Slots=createContext<(placement:PlacementKey)=>ReactNode>(()=>null);
const allowedMime=new Set(["image/png","image/jpeg","image/webp"]);
/** Isolated preview only. One shared page request; no active links or direct Storage URLs. */
export function MarketingV2PagePreview({path,device,mode,scopeKey="",loadPage,renewPage,loadAsset,recordEvent,guestMeasurement,children}:Props){
 const key=path+"|"+device+"|"+mode+"|"+scopeKey;
 const [view,setView]=useState<View|null>(null);
 useEffect(()=>{
  const abort=new AbortController(),urls=new Set<string>();
  let activePieces=new Map<string,RenderPiece>();
  let timer:ReturnType<typeof setTimeout>|undefined,renewTimer:ReturnType<typeof setTimeout>|undefined,deadline=0,disposed=false,busy=false,nextRenewAt=0;
  const clearTimers=()=>{if(timer!==undefined)clearTimeout(timer);if(renewTimer!==undefined)clearTimeout(renewTimer);};
  const clear=()=>{clearTimers();for(const url of urls)URL.revokeObjectURL(url);urls.clear();activePieces.clear();deadline=0;if(!disposed)setView(null);};
  const expired=()=>{if(deadline&&Date.now()>=deadline){if(!renewPage)abort.abort();clear();}};
  const visibility=()=>{expired();if(renewPage&&!disposed&&!busy&&document.visibilityState==="visible"&&(!deadline||deadline-Date.now()<5000))void load(true);};
  setView(null);
  if(!isolatedSurfacePolicy(mode).v2)return ()=>abort.abort();
  document.addEventListener("visibilitychange",visibility);
  async function load(renew=false){
   if(busy||disposed||abort.signal.aborted||renew&&(!renewPage||document.visibilityState!=="visible"))return;
   // Apply the minimum interval to every renewal, including visibility-change bursts.
   // A refused/expired projection is never kept alive while waiting for this interval.
   const started=Date.now();
   if(renew&&started<nextRenewAt){if(renewTimer!==undefined)clearTimeout(renewTimer);renewTimer=setTimeout(()=>void load(true),nextRenewAt-started);return;}
   nextRenewAt=started+3000;
   busy=true;const nextUrls=new Set<string>();let adopted=false;
   try{
    const data=await (renew&&renewPage?renewPage:loadPage)(path,device,abort.signal);
    const directory=path==="/promociones";
    if(abort.signal.aborted||data.cacheControl!=="private, no-store, max-age=0"||data.legacyFallback!==false||!data.validUntil||!Array.isArray(data.pieces)||data.pieces.length>(directory?MARKETING_V2_DIRECTORY_CARD_LIMIT:2))return;
    if(directory&&(data.pieces.some(p=>p.placement!=="promotion_directory")||["partnerId","campaignId","creativeId"].some(k=>new Set(data.pieces.map(p=>p[k as "partnerId"|"campaignId"|"creativeId"])).size!==data.pieces.length)))return;
    const nextDeadline=Date.parse(data.validUntil);if(!Number.isFinite(nextDeadline)||nextDeadline<=Date.now()||renew&&data.pieces.some(p=>p.measurement!==undefined))return;
    if(!data.pieces.length)return;
    const loadOne=async(piece:PreviewPiece)=>{
     try{
      const prior=renew?activePieces.get(piece.creativeId):undefined;
      const blob=await loadAsset(path,device,piece.creativeId,abort.signal,prior?.blob);
      if(abort.signal.aborted||Date.now()>=nextDeadline||!blob||!allowedMime.has(blob.type)||blob.size<1||blob.size>2097152)return null;
      const sameBlob=prior?.blob===blob;
      const url=sameBlob&&prior&&urls.has(prior.url)?prior.url:URL.createObjectURL(blob);nextUrls.add(url);
      const withoutMeasurement=(p:PreviewPiece)=>JSON.stringify({...p,measurement:undefined});
      const retainedEmit=sameBlob&&prior&&withoutMeasurement(prior.piece)===withoutMeasurement(piece)?prior.emit:undefined;
      const m=piece.measurement,seen=new Set<EventName>();
      const emit=m&&recordEvent? (event:EventName)=>{
       if(abort.signal.aborted||disposed||!deadline||Date.now()>=Math.min(deadline,Date.parse(m.expiresAt))||seen.has(event)||document.visibilityState!=="visible"||navigator.webdriver||/bot|crawl|spider|headless|phantomjs/i.test(navigator.userAgent))return;
       seen.add(event);void recordEvent(path,device,piece.creativeId,m.capability,event,abort.signal).catch(()=>{});
      }:undefined;
      return {piece,url,blob,...(emit||retainedEmit?{emit:emit??retainedEmit}:{})};
     }catch{return null;}
    };
    const loaded:(RenderPiece|null)[]=[];
    // Bounded batches keep a dedicated directory from flooding private reads.
    for(let i=0;i<data.pieces.length;i+=3){
     if(abort.signal.aborted||Date.now()>=nextDeadline)break;
     loaded.push(...await Promise.all(data.pieces.slice(i,i+3).map(loadOne)));
    }
    if(abort.signal.aborted||Date.now()>=nextDeadline)return;
    const selected=loaded.filter((p):p is RenderPiece=>p!==null);if(!selected.length)return;
    clearTimers();for(const url of urls)if(!nextUrls.has(url))URL.revokeObjectURL(url);urls.clear();for(const url of nextUrls)urls.add(url);
    activePieces=new Map(selected.map(p=>[p.piece.creativeId,p]));
    adopted=true;deadline=nextDeadline;
    setView({key,deadline,pieces:selected});
    timer=setTimeout(()=>{if(!renewPage)abort.abort();clear();},Math.max(0,deadline-Date.now()));
    // One renewal at a time, only while the document is visible, with a lower bound on request frequency.
    // Never keep stale content beyond the existing server-issued authorization deadline.
    if(renewPage)renewTimer=setTimeout(()=>void load(true),Math.max(3000,deadline-Date.now()-5000));
   }catch{/* failed revalidation must not retain stale display */}
   finally{busy=false;if(!adopted){for(const url of nextUrls)if(!urls.has(url))URL.revokeObjectURL(url);if(!disposed&&!abort.signal.aborted)clear();}}
  }
  void load();
  return ()=>{disposed=true;abort.abort();clearTimers();for(const url of urls)URL.revokeObjectURL(url);urls.clear();activePieces.clear();document.removeEventListener("visibilitychange",visibility);};
 },[key,path,device,mode,loadPage,renewPage,loadAsset,recordEvent]);
 const pieces=view?.key===key&&view.deadline>Date.now()&&mode==="v2"?view.pieces:[];
 return <Slots.Provider value={placement=>renderPreviewSlot(pieces,placement,key,guestMeasurement?{api:guestMeasurement,path,device}:undefined)}>{children}</Slots.Provider>;
}
// Public pages only consume the empty-by-default context. The preview renderer is
// reachable exclusively through the opt-in provider, so it can be removed from OFF builds.
export function MarketingV2PreviewSlot({placement}:{placement:PlacementKey}){
 const render=useContext(Slots);
 return <>{render(placement)}</>;
}
function renderPreviewSlot(pieces:readonly RenderPiece[],placement:PlacementKey,scopeKey:string,guest?:GuestScope){
 const selected=pieces.filter(x=>x.piece.placement===placement);
 if(!selected.length)return null;
 if(placement==="promotion_directory")return <section aria-label={selected.every(x=>x.piece.commercial)?"Directorio de promociones":"Directorio comercial simulado"} data-marketing-v2-directory className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">{selected.map(x=><PreviewFigure key={scopeKey+"|"+x.piece.creativeId} selected={x} guest={guest}/>)}</section>;
 const first=selected[0];return first?<PreviewFigure key={scopeKey+"|"+first.piece.creativeId} selected={first} guest={guest}/>:null;
}
function PreviewFigure({selected,guest}:{selected:RenderPiece;guest?:GuestScope}){
 const {piece,url,emit:authEmit}=selected,placement=piece.placement;
 const image=useRef<HTMLImageElement>(null);
 const [permission,setPermission]=useState<GuestPermission|null>(null);
 const [status,setStatus]=useState<"idle"|"pending"|"active"|"finished"|"unavailable">("idle");
 const active=useRef<GuestPermission|null>(null),scope=useRef<string|null>(null),seen=useRef(new Set<EventName>()),lifetime=useRef<AbortController|null>(null);
 const api=guest?.api,guestPath=guest?.path,guestDevice=guest?.device,creativeId=piece.creativeId;
 useEffect(()=>{const ctl=new AbortController();lifetime.current=ctl;return()=>{ctl.abort();lifetime.current=null;active.current=null;};},[api,guestPath,guestDevice,creativeId]);
 useEffect(()=>{
  if(!permission)return;
  const timer=setTimeout(()=>{active.current=null;setPermission(null);setStatus("finished");},Math.max(0,permission.deadline-performance.now()));
  return()=>clearTimeout(timer);
 },[permission]);
 const grant=async(e:MouseEvent<HTMLButtonElement>)=>{
  if(!e.nativeEvent.isTrusted||status!=="idle"||!api||!guestPath||!guestDevice||!lifetime.current||navigator.webdriver||document.visibilityState!=="visible")return;
  const ctl=lifetime.current;scope.current??=crypto.randomUUID();setStatus("pending");
  const p=await api.grantGuest(guestPath,guestDevice,creativeId,scope.current,GUEST_MEASUREMENT_NOTICE.version,GUEST_MEASUREMENT_NOTICE.sha256,ctl.signal).catch(()=>null);
  if(ctl.signal.aborted)return;
  if(!p||!Number.isFinite(p.deadline)||p.deadline<=performance.now()){setStatus("unavailable");return;}
  active.current=p;setPermission(p);setStatus("active");
 };
 const withdraw=async(e:MouseEvent<HTMLButtonElement>)=>{
  if(!e.nativeEvent.isTrusted||!active.current||!api||!guestPath||!guestDevice||!lifetime.current)return;
  const p=active.current,ctl=lifetime.current;active.current=null;setPermission(null);setStatus("finished");
  // Stop emission synchronously, including before the revocation response arrives.
  await api.withdrawGuest(guestPath,guestDevice,creativeId,p.capability,ctl.signal).catch(()=>false);
 };
 const guestEmit=useCallback((event:EventName)=>{
  const p=active.current,ctl=lifetime.current;
  if(!p||!ctl||ctl.signal.aborted||!api||!guestPath||!guestDevice||!Number.isFinite(performance.now())||performance.now()>=p.deadline||seen.current.has(event)||document.visibilityState!=="visible"||navigator.webdriver||/bot|crawl|spider|headless|phantomjs/i.test(navigator.userAgent))return;
  seen.current.add(event);void api.recordGuest(guestPath,guestDevice,creativeId,p.capability,event,ctl.signal).catch(()=>false);
 },[api,guestPath,guestDevice,creativeId]);
 const emit=authEmit??(permission&&guest?guestEmit:undefined);
 useEffect(()=>{
  const img=image.current;if(!img||!emit)return;
  let since:number|null=null,last=-Infinity,done=false;
  return observePromotionVisibility(img,img,v=>{
   if(done)return;
   const now=performance.now();
   if(!Number.isFinite(now)||v.ratio<0.5||v.ratio>1||!v.documentVisible||!v.rendered||!v.imageReady){since=null;last=-Infinity;return;}
   if(since===null||now<last||now-last>250)since=now;
   last=now;
   if(now-since>=1000){done=true;emit("partner_promotion_impression");}
  });
 },[url,emit]);
 const bannerImage=<img ref={image} src={url} width={piece.image.width} height={piece.image.height} alt={piece.image.alt} className="block h-auto w-full" decoding="async"/>;
 // Only a publisher-authorized projection has a commercial destination. The
 // simulation remains inert, including its image. Disclosure is never folded.
 return <figure data-marketing-v2-slot={placement} className={piece.commercial?"mx-auto my-4 w-full min-w-0":"mx-auto my-4 min-w-0 overflow-hidden rounded-xl border border-sk-border-2 bg-sk-bg-2"} style={{maxWidth:piece.image.width}}>
  <p className={piece.commercial?"px-1 pb-1 text-xs text-sk-text-2":"px-3 py-1 text-xs text-sk-text-2"}>{piece.commercial?"Publicidad · enlace de afiliado":"Simulación · contenido comercial"}</p>
  {piece.commercial?<a data-marketing-v2-banner-link href={piece.commercial.destinationUrl} target="_blank" rel="sponsored noopener noreferrer" aria-label={"Ver promoción: "+piece.title} onClick={e=>{
   const img=image.current;
   if(!img||!img.complete||img.naturalWidth<1||!commercialElementVisible(img))return;
   commercialClick(e,"partner_promotion_click",emit);
  }} className="block rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sk-accent">{bannerImage}</a>:bannerImage}
  <figcaption className={piece.commercial?"space-y-1 px-1 pt-1 text-xs text-sk-text-2":"space-y-1 p-3 text-sm text-sk-text-1"}>
   {!piece.commercial&&<strong>{piece.title}</strong>}
   <p data-marketing-v2-disclosure className="text-sk-text-2 break-words">{piece.disclosure}</p>
   <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
    {piece.commercial?<CommercialDetails title={piece.title} commercial={piece.commercial} emit={emit}/>:<p className="text-xs text-sk-text-2">Vista previa sin enlaces activos.</p>}
    {guest&&piece.commercial&&<details data-marketing-v2-measurement className="text-xs text-sk-text-2 open:w-full"><summary className="cursor-pointer py-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sk-accent">Medición opcional de este anuncio</summary><p className="my-2">{GUEST_MEASUREMENT_NOTICE.text}</p>{status==="idle"&&<span className="flex flex-wrap gap-2"><button type="button" onClick={e=>void grant(e)} className="rounded border px-2 py-1 min-h-8 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sk-accent">Acepto esta medición</button><button type="button" onClick={()=>setStatus("finished")} className="rounded border px-2 py-1 min-h-8 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sk-accent">No autorizo</button></span>}{status==="pending"&&<p role="status">Consultando autorización…</p>}{status==="active"&&<button type="button" onClick={e=>void withdraw(e)} className="rounded border px-2 py-1 min-h-8 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sk-accent">Retirar autorización</button>}{status==="finished"&&<p role="status">Medición detenida para este anuncio.</p>}{status==="unavailable"&&<p role="status">Medición no disponible. Puede seguir navegando.</p>}</details>}
   </div>
  </figcaption>
 </figure>;
}

function commercialElementVisible(element:HTMLElement){
 if(typeof element.checkVisibility!=="function"||!element.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}))return false;
 const r=element.getBoundingClientRect();
 return r.width>0&&r.height>0&&r.bottom>0&&r.right>0&&r.top<innerHeight&&r.left<innerWidth;
}
function commercialClick(e:MouseEvent<HTMLAnchorElement>,event:EventName,emit?:((event:EventName)=>void)){
 if(!emit||!e.nativeEvent.isTrusted||document.visibilityState!=="visible"||!commercialElementVisible(e.currentTarget))return;
 emit(event);
}

function CommercialDetails({title,commercial,emit}:{title:string;commercial:NonNullable<PreviewPiece["commercial"]>;emit?:(event:EventName)=>void}){
 return <>
  <a onClick={e=>commercialClick(e,"partner_promotion_terms_click",emit)} href={commercial.sourceUrl} target="_blank" rel="noopener noreferrer" className="py-1 underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-sk-accent">Consultar condiciones</a>
  <details data-marketing-v2-commercial-details className="text-xs text-sk-text-2 open:w-full">
   <summary className="cursor-pointer py-1 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sk-accent">Información del anuncio</summary>
   <div className="space-y-1 pb-1 break-words">
    <strong className="text-sk-text-1">{title}</strong>
    {commercial.description&&<p>{commercial.description}</p>}
    {commercial.customText&&<p>{commercial.customText}</p>}
    {commercial.customCode&&<p>Código: <strong>{commercial.customCode}</strong></p>}
   </div>
  </details>
 </>;
}
