export interface DryRunSource{path:string;blob:string;commit:string;markers:string[]}
export interface DryRunRow{id:string;kind:string;disposition:"blocked"|"empty";proposedState:"draft";permission:"pending";enabled:false;issues:string[];original:unknown;exclusive?:boolean;suggestedPlacement?:string|null;slug?:string}
export interface DryRunReport{schemaVersion:1;mode:"dry-run";today:string;originalBanners:unknown;originalPosts:unknown[];sourceReferences:DryRunSource[];rows:DryRunRow[];counts:Record<string,number>;writes:0;approved:0;groups:0;notes:string[]}
export const STATIC_LEGACY_SOURCES:DryRunSource[];
export interface DryRunCodeItem{id:string;path:string;blob:string;commit:string;sourceText:string;placement?:string|null;exclusive?:boolean}
export const STATIC_LEGACY_ITEMS:DryRunCodeItem[];
export function buildLegacyDryRun(input:{today:string;banners:unknown;posts:unknown[]},staticSources:DryRunSource[],diagnostics?:unknown[],staticItems?:DryRunCodeItem[]):DryRunReport;
