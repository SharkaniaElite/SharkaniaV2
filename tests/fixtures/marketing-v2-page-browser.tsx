// CI-only fixture, no production route or real age/country verifier.
import {useState} from "react";
import {createRoot} from "react-dom/client";
import {MarketingV2PagePreview,MarketingV2PreviewSlot} from "../../src/components/marketing/marketing-v2-page-preview";
import {isolatedSurfacePolicy,LEGACY_SURFACES} from "../../src/lib/marketing-v2/surface-policy";
import type {PublicationMode} from "../../src/lib/marketing-v2/surface-policy";
import type {Device} from "../../src/lib/marketing-v2/core";
import {reviewedPublisherPlacement} from "../../src/lib/marketing-v2/page-routes";
import type {PageProjection} from "../../src/lib/marketing-v2/page-projection";
import {createIsolatedProtectedPreviewClient} from "../../src/lib/marketing-v2/protected-preview-client";
import "../../src/index.css";
const token=(window as Window&{__QA_PAGE_TOKEN?:string}).__QA_PAGE_TOKEN??"";
const contextualMode=new URLSearchParams(location.search).get("contextual")==="1";
const guestMeasurementMode=contextualMode&&new URLSearchParams(location.search).get("guestMeasurement")==="1";
const publisherMode=contextualMode||new URLSearchParams(location.search).get("publisher")==="1";
const authRenewMode=publisherMode&&!contextualMode&&new URLSearchParams(location.search).get("authRenew")==="1";
const protectedMode=publisherMode||new URLSearchParams(location.search).get("protected")==="1";
const protectedClient=createIsolatedProtectedPreviewClient(async req=>{
 const u=new URL(req.url),prefix="/api/marketing-v2/";
 if(u.origin!=="https://sharkania.com"||!u.pathname.startsWith(prefix))throw Error("Unexpected QA scope");
 // This fixture never fetches the virtual production URL.
 return fetch("/__marketing-v2-protected/"+u.pathname.slice(prefix.length)+u.search,{method:req.method,headers:req.headers,...(req.method==="POST"?{body:await req.text()}:{}),cache:"no-store",credentials:"omit",redirect:"error",signal:req.signal});
},()=>!contextualMode&&token?"qa."+token+".local":null,()=>publisherMode,publisherMode,contextualMode||authRenewMode,guestMeasurementMode);
const request=(route:string,path:string,device:Device,signal:AbortSignal)=>fetch("/__marketing-v2-page/"+route+"?"+new URLSearchParams({path,device}),{headers:{Authorization:"Bearer "+token},cache:"no-store",redirect:"error",credentials:"omit",signal});
async function loadPage(path:string,device:Device,signal:AbortSignal):Promise<PageProjection>{const r=await request("page",path,device,signal);if(!r.ok)throw Error("QA page unavailable");const data:PageProjection=await r.json();(window as Window&{__QA_PAGE_PROJECTION?:PageProjection}).__QA_PAGE_PROJECTION=data;return data;}
async function loadAsset(path:string,device:Device,id:string,signal:AbortSignal){
 const r=await request("asset/"+id,path,device,signal);if(!r.ok)return null;const blob=await r.blob();
 const qa=window as Window&{__QA_DELAY_DESKTOP_ASSET?:boolean;__QA_DELAYING?:boolean};
 // Deliberately return one old desktop blob late even after the old effect was aborted.
 if(device==="desktop"&&qa.__QA_DELAY_DESKTOP_ASSET){qa.__QA_DELAY_DESKTOP_ASSET=false;qa.__QA_DELAYING=true;await new Promise(r=>setTimeout(r,1500));}
 return blob;
}
function Harness(){
 const query=new URLSearchParams(location.search),listPath=query.get("listPath");
 const list=publisherMode&&listPath!==null&&(["/ranking","/calendar","/noticias","/noticias/qa-sidebar"].includes(listPath)||reviewedPublisherPlacement(listPath)!==null);
 const [path,setPath]=useState(list?listPath!:publisherMode?"/promociones":"/noticias/qa"),[device,setDevice]=useState<Device>(list&&query.get("listDevice")==="mobile"?"mobile":"desktop"),[mode,setMode]=useState<PublicationMode>("v2");
 const policy=isolatedSurfacePolicy(mode);
 return <main className="mx-auto max-w-[1180px] p-3 sm:p-8">
  <header className="space-y-3"><h1 className="text-2xl font-bold text-sk-text-1">Página de prueba aislada</h1><p className="text-sm text-sk-text-2">{path} · {device} · {mode}</p>
  <div className="flex flex-wrap gap-2">{[["Escritorio",()=>setDevice("desktop")],["Móvil",()=>setDevice("mobile")],["Página larga",()=>setPath("/noticias/qa")],["Directorio",()=>setPath("/promociones")],["Ruta excluida",()=>setPath("/admin")],["OFF",()=>setMode("off")],["V2",()=>setMode("v2")]].map(([label,fn])=><button className="rounded-lg border border-sk-border-2 p-2 text-sk-accent" key={label as string} onClick={fn as ()=>void}>{label as string}</button>)}</div></header>
  {LEGACY_SURFACES.filter(s=>policy.legacy[s]).map(s=><p key={s} data-legacy-surface={s}>Legacy {s}</p>)}
  <MarketingV2PagePreview path={path} device={device} mode={mode} loadPage={protectedMode?protectedClient.loadPage:loadPage} renewPage={contextualMode||authRenewMode?protectedClient.renewPage:undefined} loadAsset={protectedMode?protectedClient.loadAsset:loadAsset} recordEvent={publisherMode?protectedClient.recordEvent:undefined} guestMeasurement={guestMeasurementMode?protectedClient:undefined}>
   <article className="my-5 space-y-3 rounded-xl border border-sk-border-2 bg-sk-bg-1 p-4 sm:p-6"><h2 className="text-xl font-bold text-sk-text-1">Contenido editorial sintético</h2><p>Primer bloque de contenido de prueba. No corresponde a una campaña real.</p><MarketingV2PreviewSlot placement="article_mid"/><p>Segundo bloque completo. No se interrumpe un párrafo.</p><MarketingV2PreviewSlot placement="article_end"/><MarketingV2PreviewSlot placement="article_sidebar"/><MarketingV2PreviewSlot placement="promotion_directory"/><MarketingV2PreviewSlot placement="ranking_info"/><MarketingV2PreviewSlot placement="calendar_info"/><MarketingV2PreviewSlot placement="news_directory"/><MarketingV2PreviewSlot placement="tournament_info"/><MarketingV2PreviewSlot placement="club_info"/><MarketingV2PreviewSlot placement="league_info"/><MarketingV2PreviewSlot placement="education_end"/><MarketingV2PreviewSlot placement="promotion_detail"/></article>
  </MarketingV2PagePreview>
 </main>;
}
if(publisherMode){
 // Prevent external navigation only in the loopback test; preserve trusted click propagation.
 document.addEventListener("click",e=>{if(e.target instanceof Element&&e.target.closest("[data-marketing-v2-slot] a"))e.preventDefault();});
 const style=document.createElement("style");style.id="qa-publisher-hidden";style.textContent="[data-marketing-v2-slot] img{opacity:0!important}";document.head.append(style);
}
const root=document.getElementById("root");if(!root)throw Error("QA root");
createRoot(root).render(<Harness/>);
