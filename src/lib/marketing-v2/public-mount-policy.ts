import {classifyMarketingPath,reviewedPublisherPlacement} from "./page-routes";
/** Separate transport opt-in. Existing releaseSurfacePolicy is unchanged.
 * Only implemented publisher slots and exact public list routes are mounted.
 * A build flag is not server authorization. */
export function publicMountAllowed(mode:unknown,transportEnabled:unknown,origin:string,path:string):boolean{
 if(mode!=="v2"||transportEnabled!=="true"||origin!=="https://sharkania.com")return false;
 const route=classifyMarketingPath(path);
 return route.family==="home"||route.family==="article"||route.family==="promotion_directory"||path==="/ranking"||path==="/calendar"||path==="/noticias"||reviewedPublisherPlacement(path)!==null;
}
