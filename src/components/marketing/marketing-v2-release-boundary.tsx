import {createContext,useContext} from "react";
import type {ReactNode} from "react";
import {releaseSurfacePolicy,isolatedSurfacePolicy} from "../../lib/marketing-v2/surface-policy";
import type {LegacySurface} from "../../lib/marketing-v2/surface-policy";
const Context=createContext(isolatedSurfacePolicy("off"));
/** Real App boundary. No public data request or active V2 transport. */
export function MarketingV2ReleaseBoundary({configuredMode,children}:{configuredMode:unknown;children:ReactNode}){
 return <Context.Provider value={releaseSurfacePolicy(configuredMode)}>{children}</Context.Provider>;
}
export function useLegacySurface(surface:LegacySurface){return useContext(Context).legacy[surface]===true;}
export function LegacySurfaceGate({surface,children}:{surface:LegacySurface;children:ReactNode}){
 return useLegacySurface(surface)?<>{children}</>:null;
}
