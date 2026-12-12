import {useCallback,useEffect,useMemo,useState} from "react";
import type {ReactNode} from "react";
import {useLocation} from "react-router-dom";
import {supabase} from "../../lib/supabase";
import {createIsolatedProtectedPreviewClient} from "../../lib/marketing-v2/protected-preview-client";
import {MarketingV2PagePreview} from "./marketing-v2-page-preview";
import type {Device,PlacementKey} from "../../lib/marketing-v2/core";
import {reviewedPublisherPlacement} from "../../lib/marketing-v2/page-routes";
import {ReviewedMountRegistration} from "./marketing-v2-reviewed-slot";
import {publicMountAllowed} from "../../lib/marketing-v2/public-mount-policy";

/** Actual App mount, deliberately dormant until separate build opt-in.
 * Pages onRequest remains hard OFF; this does not grant eligibility or consent.
 * No links, tracking, SDK, direct storage URL or fallback. */
export function MarketingV2PublicMount({mode,transportEnabled,children}:{mode:unknown;transportEnabled:unknown;children:ReactNode}){
 const {pathname,key:locationKey}=useLocation();
 const placement=reviewedPublisherPlacement(pathname);
 const [registered,setRegistered]=useState<{path:string;locationKey:string;placement:PlacementKey;token:symbol}|null>(null);
 const register=useCallback((path:string,key:string,slot:PlacementKey)=>{
  if(reviewedPublisherPlacement(path)!==slot)return ()=>{};
  const token=Symbol();setRegistered({path,locationKey:key,placement:slot,token});
  return ()=>setRegistered(previous=>previous?.token===token?null:previous);
 },[]);
 const ready=placement===null||(registered?.path===pathname&&registered.locationKey===locationKey&&registered.placement===placement);
 const origin=typeof window==="undefined"?"":window.location.origin;
 const allowed=publicMountAllowed(mode,transportEnabled,origin,pathname);
 const [identity,setIdentity]=useState<{token:string|null;revision:number}>({token:null,revision:0});
 const [device,setDevice]=useState<Device>("desktop");
 const [declared,setDeclared]=useState(false);
 useEffect(()=>{
  if(!allowed){setIdentity(previous=>previous.token===null?previous:{token:null,revision:previous.revision+1});return;}
  let active=true;
  const media=window.matchMedia("(max-width: 767px)");
  const changed=()=>setDevice(media.matches?"mobile":"desktop");
  media.addEventListener("change",changed);changed();
  const declaration=()=>{try{setDeclared(localStorage.getItem("sharkania_age_verified")==="true");}catch{setDeclared(false);}};
  window.addEventListener("sharkania-age-declared",declaration);window.addEventListener("storage",declaration);declaration();
  const {data:{subscription}}=supabase.auth.onAuthStateChange((_event,session)=>{
   if(!active)return;
   const token=session?.user&&!session.user.is_anonymous?session.access_token:null;
   setIdentity(previous=>previous.token===token?previous:{token,revision:previous.revision+1});
  });
  return ()=>{active=false;subscription.unsubscribe();media.removeEventListener("change",changed);window.removeEventListener("sharkania-age-declared",declaration);window.removeEventListener("storage",declaration);};
 },[allowed]);
 const contextual=import.meta.env.VITE_MARKETING_V2_CONTEXTUAL==="true";
 const guestMeasurement=contextual&&import.meta.env.VITE_MARKETING_V2_GUEST_MEASUREMENT==="true"&&!identity.token;
 const client=useMemo(()=>createIsolatedProtectedPreviewClient(request=>fetch(request),()=>identity.token,()=>declared,true,contextual,guestMeasurement),[identity.token,declared,contextual,guestMeasurement]);
 // Invalidate projection immediately on session changes without remounting routes.
 // The provider owns cancellation, expiry and object URL cleanup.
 return <ReviewedMountRegistration.Provider value={register}><MarketingV2PagePreview scopeKey={String(identity.revision)} path={pathname} device={device}
  mode={allowed&&ready&&(identity.token||contextual)&&declared?"v2":"off"} loadPage={client.loadPage} renewPage={contextual?client.renewPage:undefined} loadAsset={client.loadAsset} recordEvent={client.recordEvent} guestMeasurement={guestMeasurement?client:undefined}>{children}</MarketingV2PagePreview></ReviewedMountRegistration.Provider>;
}
