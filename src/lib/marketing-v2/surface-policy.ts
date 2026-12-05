/** Isolated integration contract. Not wired to App or legacy components yet.
 * Legacy may render only in explicitly chosen legacy mode; no failure-driven fallback.
 * The current production site is unchanged until an independently authorized cutover.
 */
export const LEGACY_SURFACES=["top_global","verified_strip","home_grid","article_mid","article_end","article_sidebar","article_override","ignition_exclusive","promotion_panel","promotion_directory","arena_featured","floating_cta"] as const;
export type LegacySurface=typeof LEGACY_SURFACES[number];
export type PublicationMode="legacy"|"v2"|"off";
export function isolatedSurfacePolicy(mode:unknown,explicitLegacyAuthorization=false){
 const allowLegacy=mode==="legacy"&&explicitLegacyAuthorization===true;
 return {v2:mode==="v2",legacy:Object.fromEntries(LEGACY_SURFACES.map(s=>[s,allowLegacy])) as Record<LegacySurface,boolean>,fallback:false as const};
}

/** Existing release baseline until an independently authorized cutover. No V2 transport yet. */
export function releaseSurfacePolicy(configuredMode:unknown){
 const mode=configuredMode===undefined||configuredMode==="legacy"?"legacy":"off";
 return isolatedSurfacePolicy(mode,mode==="legacy");
}
