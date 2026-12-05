import {createContext,useContext,useEffect,useState} from "react";
import type {ReactNode} from "react";
import type {Device,PlacementKey} from "../../lib/marketing-v2/core";
import type {PageProjection,PublicPiece} from "../../lib/marketing-v2/page-projection";
import {isolatedSurfacePolicy} from "../../lib/marketing-v2/surface-policy";
import type {PublicationMode} from "../../lib/marketing-v2/surface-policy";
type RenderPiece={piece:PublicPiece;url:string};
type View={key:string;deadline:number;pieces:RenderPiece[]};
type Props={path:string;device:Device;mode:PublicationMode;loadPage:(path:string,device:Device,signal:AbortSignal)=>Promise<PageProjection>;loadAsset:(path:string,device:Device,id:string,signal:AbortSignal)=>Promise<Blob|null>;children:ReactNode};
const Slots=createContext<readonly RenderPiece[]>([]);
const allowedMime=new Set(["image/png","image/jpeg","image/webp"]);
/** Isolated preview only. One shared page request; no active links or direct Storage URLs. */
export function MarketingV2PagePreview({path,device,mode,loadPage,loadAsset,children}:Props){
 const key=path+"|"+device+"|"+mode;
 const [view,setView]=useState<View|null>(null);
 useEffect(()=>{
  const abort=new AbortController(),urls=new Set<string>();
  let timer:ReturnType<typeof setTimeout>|undefined,deadline=0,disposed=false;
  const clear=()=>{if(timer!==undefined)clearTimeout(timer);for(const url of urls)URL.revokeObjectURL(url);urls.clear();if(!disposed)setView(null);};
  const expired=()=>{if(deadline&&Date.now()>=deadline){abort.abort();clear();}};
  setView(null);
  if(!isolatedSurfacePolicy(mode).v2)return ()=>abort.abort();
  document.addEventListener("visibilitychange",expired);
  void (async()=>{
   try{
    const data=await loadPage(path,device,abort.signal);
    if(abort.signal.aborted||data.cacheControl!=="private, no-store, max-age=0"||data.legacyFallback!==false||!data.validUntil||!Array.isArray(data.pieces)||data.pieces.length>2)return;
    deadline=Date.parse(data.validUntil);if(!Number.isFinite(deadline)||deadline<=Date.now())return;
    timer=setTimeout(()=>{abort.abort();clear();},Math.max(0,deadline-Date.now()));
    const loaded=await Promise.all(data.pieces.map(async piece=>{
     try{
      const blob=await loadAsset(path,device,piece.creativeId,abort.signal);
      if(abort.signal.aborted||Date.now()>=deadline||!blob||!allowedMime.has(blob.type)||blob.size<1||blob.size>2097152)return null;
      const url=URL.createObjectURL(blob);urls.add(url);
      return {piece,url};
     }catch{return null;}
    }));
    if(abort.signal.aborted||Date.now()>=deadline){clear();return;}
    setView({key,deadline,pieces:loaded.filter((p):p is RenderPiece=>p!==null)});
   }catch{if(!abort.signal.aborted)clear();}
  })();
  return ()=>{disposed=true;abort.abort();if(timer!==undefined)clearTimeout(timer);for(const url of urls)URL.revokeObjectURL(url);urls.clear();document.removeEventListener("visibilitychange",expired);};
 },[key,path,device,mode,loadPage,loadAsset]);
 const pieces=view?.key===key&&view.deadline>Date.now()&&mode==="v2"?view.pieces:[];
 return <Slots.Provider value={pieces}>{children}</Slots.Provider>;
}
export function MarketingV2PreviewSlot({placement}:{placement:PlacementKey}){
 const selected=useContext(Slots).find(x=>x.piece.placement===placement);
 if(!selected)return null;
 const {piece,url}=selected;
 return <figure data-marketing-v2-slot={placement} className="mx-auto my-4 min-w-0 overflow-hidden rounded-xl border border-sk-border-2 bg-sk-bg-2" style={{maxWidth:piece.image.width}}>
  <p className="px-3 py-1 text-xs text-sk-text-2">Simulación · contenido comercial</p>
  <img src={url} width={piece.image.width} height={piece.image.height} alt={piece.image.alt} className="block h-auto w-full" decoding="async"/>
  <figcaption className="space-y-1 p-3 text-sm text-sk-text-1"><strong>{piece.title}</strong><p className="text-sk-text-2">{piece.disclosure}</p><p className="text-xs text-sk-text-2">Vista previa sin enlaces activos.</p></figcaption>
 </figure>;
}
