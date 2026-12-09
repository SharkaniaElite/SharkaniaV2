import {createContext,useContext,useEffect,useRef,useState} from "react";
import type {ReactNode,MouseEvent} from "react";
import {MARKETING_V2_DIRECTORY_CARD_LIMIT} from "../../lib/marketing-v2/core";
import type {EventName} from "../../lib/marketing-v2/analytics";
import {observePromotionVisibility} from "../../lib/marketing-v2/analytics-visibility";
import type {Device,PlacementKey} from "../../lib/marketing-v2/core";
import type {PreviewProjection,PreviewPiece} from "../../lib/marketing-v2/protected-preview-client";
import {isolatedSurfacePolicy} from "../../lib/marketing-v2/surface-policy";
import type {PublicationMode} from "../../lib/marketing-v2/surface-policy";
type RenderPiece={piece:PreviewPiece;url:string;emit?:(event:EventName)=>void};
type View={key:string;deadline:number;pieces:RenderPiece[]};
type Props={path:string;device:Device;mode:PublicationMode;scopeKey?:string;loadPage:(path:string,device:Device,signal:AbortSignal)=>Promise<PreviewProjection>;renewPage?:(path:string,device:Device,signal:AbortSignal)=>Promise<PreviewProjection>;loadAsset:(path:string,device:Device,id:string,signal:AbortSignal)=>Promise<Blob|null>;recordEvent?:(path:string,device:Device,id:string,capability:string,event:EventName,signal:AbortSignal)=>Promise<boolean>;children:ReactNode};
const Slots=createContext<(placement:PlacementKey)=>ReactNode>(()=>null);
const allowedMime=new Set(["image/png","image/jpeg","image/webp"]);
/** Isolated preview only. One shared page request; no active links or direct Storage URLs. */
export function MarketingV2PagePreview({path,device,mode,scopeKey="",loadPage,renewPage,loadAsset,recordEvent,children}:Props){
 const key=path+"|"+device+"|"+mode+"|"+scopeKey;
 const [view,setView]=useState<View|null>(null);
 useEffect(()=>{
  const abort=new AbortController(),urls=new Set<string>();
  let timer:ReturnType<typeof setTimeout>|undefined,renewTimer:ReturnType<typeof setTimeout>|undefined,deadline=0,disposed=false,busy=false,nextRenewAt=0;
  const clearTimers=()=>{if(timer!==undefined)clearTimeout(timer);if(renewTimer!==undefined)clearTimeout(renewTimer);};
  const clear=()=>{clearTimers();for(const url of urls)URL.revokeObjectURL(url);urls.clear();deadline=0;if(!disposed)setView(null);};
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
      const blob=await loadAsset(path,device,piece.creativeId,abort.signal);
      if(abort.signal.aborted||Date.now()>=nextDeadline||!blob||!allowedMime.has(blob.type)||blob.size<1||blob.size>2097152)return null;
      const url=URL.createObjectURL(blob);nextUrls.add(url);
      const m=piece.measurement,seen=new Set<EventName>();
      const emit=m&&recordEvent? (event:EventName)=>{
       if(abort.signal.aborted||disposed||Date.now()>=Math.min(nextDeadline,Date.parse(m.expiresAt))||seen.has(event)||document.visibilityState!=="visible"||navigator.webdriver||/bot|crawl|spider|headless|phantomjs/i.test(navigator.userAgent))return;
       seen.add(event);void recordEvent(path,device,piece.creativeId,m.capability,event,abort.signal).catch(()=>{});
      }:undefined;
      return {piece,url,...(emit?{emit}:{})};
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
    clearTimers();for(const url of urls)URL.revokeObjectURL(url);urls.clear();for(const url of nextUrls)urls.add(url);
    adopted=true;deadline=nextDeadline;
    setView({key,deadline,pieces:selected});
    timer=setTimeout(()=>{if(!renewPage)abort.abort();clear();},Math.max(0,deadline-Date.now()));
    // One renewal at a time, only while the document is visible, with a lower bound on request frequency.
    // Never keep stale content beyond the existing server-issued authorization deadline.
    if(renewPage)renewTimer=setTimeout(()=>void load(true),Math.max(3000,deadline-Date.now()-5000));
   }catch{/* failed revalidation must not retain stale display */}
   finally{busy=false;if(!adopted){for(const url of nextUrls)URL.revokeObjectURL(url);if(!disposed&&!abort.signal.aborted)clear();}}
  }
  void load();
  return ()=>{disposed=true;abort.abort();clearTimers();for(const url of urls)URL.revokeObjectURL(url);urls.clear();document.removeEventListener("visibilitychange",visibility);};
 },[key,path,device,mode,loadPage,renewPage,loadAsset,recordEvent]);
 const pieces=view?.key===key&&view.deadline>Date.now()&&mode==="v2"?view.pieces:[];
 return <Slots.Provider value={placement=>renderPreviewSlot(pieces,placement)}>{children}</Slots.Provider>;
}
// Public pages only consume the empty-by-default context. The preview renderer is
// reachable exclusively through the opt-in provider, so it can be removed from OFF builds.
export function MarketingV2PreviewSlot({placement}:{placement:PlacementKey}){
 const render=useContext(Slots);
 return <>{render(placement)}</>;
}
function renderPreviewSlot(pieces:readonly RenderPiece[],placement:PlacementKey){
 const selected=pieces.filter(x=>x.piece.placement===placement);
 if(!selected.length)return null;
 if(placement==="promotion_directory")return <section aria-label={selected.every(x=>x.piece.commercial)?"Directorio de promociones":"Directorio comercial simulado"} data-marketing-v2-directory className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">{selected.map(x=><PreviewFigure key={x.piece.creativeId} selected={x}/>)}</section>;
 const first=selected[0];return first?<PreviewFigure selected={first}/>:null;
}
function PreviewFigure({selected}:{selected:RenderPiece}){
 const {piece,url,emit}=selected,placement=piece.placement;
 const image=useRef<HTMLImageElement>(null);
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
 return <figure data-marketing-v2-slot={placement} className="mx-auto my-4 min-w-0 overflow-hidden rounded-xl border border-sk-border-2 bg-sk-bg-2" style={{maxWidth:piece.image.width}}>
  <p className="px-3 py-1 text-xs text-sk-text-2">{piece.commercial?"Publicidad · enlace de afiliado":"Simulación · contenido comercial"}</p>
  <img ref={image} src={url} width={piece.image.width} height={piece.image.height} alt={piece.image.alt} className="block h-auto w-full" decoding="async"/>
  <figcaption className="space-y-1 p-3 text-sm text-sk-text-1"><strong>{piece.title}</strong><p className="text-sk-text-2">{piece.disclosure}</p>{piece.commercial?<CommercialDetails commercial={piece.commercial} emit={emit}/>:<p className="text-xs text-sk-text-2">Vista previa sin enlaces activos.</p>}</figcaption>
 </figure>;
}

function CommercialDetails({commercial,emit}:{commercial:NonNullable<PreviewPiece["commercial"]>;emit?:(event:EventName)=>void}){
 const click=(e:MouseEvent<HTMLAnchorElement>,event:EventName)=>{
  if(!emit||!e.nativeEvent.isTrusted||document.visibilityState!=="visible")return;
  if(typeof e.currentTarget.checkVisibility!=="function"||!e.currentTarget.checkVisibility({checkOpacity:true,checkVisibilityCSS:true}))return;
  const r=e.currentTarget.getBoundingClientRect();if(r.width>0&&r.height>0&&r.bottom>0&&r.right>0&&r.top<innerHeight&&r.left<innerWidth)emit(event);
 };
 return <>
  {commercial.description&&<p>{commercial.description}</p>}
  {commercial.customText&&<p>{commercial.customText}</p>}
  {commercial.customCode&&<p>Código: <strong>{commercial.customCode}</strong></p>}
  <div className="flex flex-wrap gap-3">
   <a onClick={e=>click(e,"partner_promotion_click")} href={commercial.destinationUrl} target="_blank" rel="sponsored noopener noreferrer" className="font-semibold underline">Ver promoción</a>
   <a onClick={e=>click(e,"partner_promotion_terms_click")} href={commercial.sourceUrl} target="_blank" rel="noopener noreferrer" className="text-xs underline">Consultar condiciones</a>
  </div>
 </>;
}
