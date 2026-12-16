import {createContext,useContext,useLayoutEffect} from "react";
import {useLocation} from "react-router-dom";
import type {PlacementKey} from "../../lib/marketing-v2/core";
import {reviewedPublisherPlacement} from "../../lib/marketing-v2/page-routes";
import {MarketingV2PreviewSlot} from "./marketing-v2-page-preview";

// Local readiness is not a publication or commercial authorization.
// Default OFF has no registration provider and cannot start a network request.
type Register=(path:string,locationKey:string,placement:PlacementKey)=>()=>void;
export const ReviewedMountRegistration=createContext<Register>(()=>()=>{});
export function MarketingV2ReviewedSlot({placement,canonicalPath,ready}:{placement:PlacementKey;canonicalPath:string;ready:boolean}){
 const {pathname,key}=useLocation(),register=useContext(ReviewedMountRegistration);
 const matches=ready&&canonicalPath===pathname&&reviewedPublisherPlacement(pathname)===placement;
 useLayoutEffect(()=>{
  if(matches)return register(pathname,key,placement);
 },[matches,register,pathname,key,placement]);
 return matches?<MarketingV2PreviewSlot placement={placement}/>:null;
}
