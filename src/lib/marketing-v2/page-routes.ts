import type {Family,PlacementKey} from "./core";

/** Server-side candidate. The dynamic router catch-all is NOT a marketing allowlist. */
export type RoutePlan={family:Family;placements:readonly PlacementKey[];contentRequired:boolean;exclusiveRequired:boolean;requiredSponsorSlug?:string};
const none:RoutePlan={family:"unknown",placements:[],contentRequired:false,exclusiveRequired:false};
const plan=(family:Family,placements:readonly PlacementKey[],contentRequired=false,exclusiveRequired=false,requiredSponsorSlug?:string):RoutePlan=>({family,placements,contentRequired,exclusiveRequired,requiredSponsorSlug});
const simple:Readonly<Record<string,RoutePlan>>={
 "/":plan("home",["home_featured","home_directory"]),
 "/ranking":plan("ranking",["ranking_info"]),
 "/calendar":plan("calendar",["calendar_info"]),
 "/noticias":plan("news_index",["news_directory"]),
 "/blog":plan("news_index",["news_directory"]),
 "/promociones":plan("promotion_directory",["promotion_directory"]),
 "/sistema-elo":plan("education",["education_end"],true),
 "/glosario":plan("education",["education_end"],true),
 "/academia":plan("education",["education_end"],true),
 "/ignition":plan("promotion_detail",["promotion_detail"],true,true,"ignition"),
 "/como-jugar-en-clubgg":plan("promotion_detail",["promotion_detail"],true,true,"latinallin"),
 "/tutorial-ignition":plan("promotion_detail",["promotion_detail"],true,true,"ignition"),
 "/tutorial-coinpoker":plan("promotion_detail",["promotion_detail"],true,true,"coinpoker"),
 "/promociones/ignition-bonus":plan("promotion_detail",["promotion_detail"],true,true,"ignition"),
 "/promociones/coinpoker":plan("promotion_detail",["promotion_detail"],true,true,"coinpoker"),
};
const slug="[a-z0-9]+(?:-[a-z0-9]+)*";
const match=(path:string,prefix:string)=>new RegExp("^/"+prefix+"/"+slug+"$").test(path);
const ignition=new Set(["/noticias/liga-sharkania-noviembre-2026-fechas-puntos-premios-ignition","/noticias/bases-oficiales-liga-sharkania-noviembre-2026","/blog/liga-sharkania-noviembre-2026-fechas-puntos-premios-ignition","/blog/bases-oficiales-liga-sharkania-noviembre-2026"]);
/** Strict path only: no query, encoded slash, dot segment, case-folding or wildcard category. */
export function classifyMarketingPath(path:unknown):RoutePlan{
 if(typeof path!=="string"||path.length>512||!/^\/(?:[a-z0-9-]+(?:\/[a-z0-9-]+)*)?$/.test(path))return none;
 if(Object.prototype.hasOwnProperty.call(simple,path))return simple[path]??none;
 if(match(path,"tournament"))return plan("tournament",["tournament_info"],true);
 if(match(path,"clubs"))return plan("club",["club_info"],true,true);
 if(match(path,"leagues"))return plan("league",["league_info"],true,true);
 if(match(path,"noticias")||match(path,"blog"))return plan("article",["article_mid","article_end","article_sidebar"],true,ignition.has(path),ignition.has(path)?"ignition":undefined);
 if(match(path,"promociones"))return plan("promotion_detail",["promotion_detail"],true,true);
 if(match(path,"glosario")||match(path,"academia")||new RegExp("^/academia/"+slug+"/"+slug+"$").test(path))return plan("education",["education_end"],true);
 return none;
}

/** Exact contextual public route; commercial eligibility is still server-only. */
export function reviewedPublisherPlacement(path:unknown):PlacementKey|null{
 const route=classifyMarketingPath(path);
 if(!route.contentRequired||route.placements.length!==1||!["tournament","club","league","education","promotion_detail"].includes(route.family))return null;
 if(typeof path!=="string"||["/ignition","/como-jugar-en-clubgg","/tutorial-ignition","/tutorial-coinpoker","/promociones/ignition-bonus","/promociones/coinpoker","/promociones/freeroll-diario"].includes(path))return null;
 return route.placements[0]??null;
}
