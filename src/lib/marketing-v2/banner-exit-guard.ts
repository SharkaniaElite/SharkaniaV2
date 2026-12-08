// Private UI navigation only. Never persists content or invokes a writer.
export type BannerExitGuard = {current:(()=>boolean)|null};
export type BannerExitDecision = "allow"|"confirm"|"blocked";
export function bannerExitDecision(state:{busy:boolean;pending:boolean;dirty:boolean}):BannerExitDecision {
 return state.busy||state.pending?"blocked":state.dirty?"confirm":"allow";
}
export function allowBannerExit(decision:BannerExitDecision,confirmDiscard:()=>boolean,notifyBlocked:()=>void):boolean {
 if(decision==="blocked"){notifyBlocked();return false;}
 if(decision==="confirm")return confirmDiscard();
 return decision==="allow";
}
