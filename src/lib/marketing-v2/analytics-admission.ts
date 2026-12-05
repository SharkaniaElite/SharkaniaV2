import {buildMarketingEvent} from "./analytics";
import type {EventName,MarketingEvent,SelectionMeta} from "./analytics";

/** Isolated, single-instance synthetic contract. No HTTP route, SDK, real event sink or persistent identity.
 * The trusted source authenticates the handle and resolves the current selection for a server-issued,
 * session-bound navigation/placement scope. generation changes on any display or measurement
 * consent withdrawal/regrant, even if policy version is unchanged. Never accept these from a client.
 */
export type AdmissionSnapshot={session:string;generation:string;scope:string;selection:SelectionMeta;measurement:{allowed:true;validUntil:number}};
export type AdmissionSource<H>={read:(handle:H,scope:string,signal:AbortSignal)=>Promise<AdmissionSnapshot|null>;now:()=>number};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const token=(x:unknown):x is string=>typeof x==="string"&&/^[a-zA-Z0-9_-]{1,128}$/.test(x);
const names:readonly EventName[]=["partner_promotion_impression","partner_promotion_click","partner_promotion_terms_click"];
type Entry={session:string;generation:string;scope:string;fingerprint:string;expires:number;issued:number;seen:Set<EventName>;impression:string|null;dead:boolean};
function fingerprint(m:SelectionMeta){
 return JSON.stringify([m.campaignId,m.creativeId,m.campaignRevision,m.creativeRevision,m.partner,m.placement,m.family,m.device,m.destinationUrl,m.termsUrl,m.approvedHosts]);
}
/** Rate/size settings deliberately fixed for the synthetic harness, not a production sizing decision. */
export function createIsolatedAnalyticsAdmission<H>(source:AdmissionSource<H>,timeoutMs=1500){
 const entries=new Map<string,Entry>(),scopes=new Set<string>(),events:MarketingEvent[]=[];
 const actor=new Map<string,number>();let windowStart=-1,count=0,last=-1,inflight=0,disposed=false;
 function now(){const n=source.now();if(!Number.isSafeInteger(n)||n<0||n<last||n>8640000000000000)throw Error("clock");last=n;return n;}
 function gate(){
  if(disposed||typeof window!=="undefined"||!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>15000)return false;
  const n=now(),w=Math.floor(n/60000);
  if(w!==windowStart){windowStart=w;count=0;actor.clear();}
  if(count>=120||inflight>=8)return false;count++;return true;
 }
 function actorGate(session:string){
  const n=actor.get(session)??0;if(n>=24||(!actor.has(session)&&actor.size>=128))return false;
  actor.set(session,n+1);return true;
 }
 async function read(handle:H,scope:string){
  const start=now(),mono=performance.now(),c=new AbortController();let timer:ReturnType<typeof setTimeout>|undefined;
  inflight++;
  const pending=Promise.resolve().then(()=>source.read(handle,scope,c.signal)).finally(()=>{inflight--;});
  try{
   const s=await Promise.race([pending,new Promise<null>(resolve=>{timer=setTimeout(()=>{c.abort();resolve(null);},timeoutMs);})]);
   const n=now(),elapsed=performance.now()-mono;
   if(disposed||!s||c.signal.aborted||n-start>=timeoutMs||!Number.isFinite(elapsed)||elapsed>=timeoutMs||!token(s.session)||!token(s.generation)||s.scope!==scope||s.measurement?.allowed!==true||!Number.isSafeInteger(s.measurement.validUntil)||s.measurement.validUntil<=n||!Number.isSafeInteger(s.selection.validUntil)||!buildMarketingEvent(s.selection,names[0]!,crypto.randomUUID(),null,n))return null;
   return {s,n};
  }finally{if(timer!==undefined)clearTimeout(timer);c.abort();}
 }
 return {
  /** Called only by the trusted projection adapter, not exposed as a client endpoint. */
  async issue(handle:H,scope:string):Promise<string|null>{
   try{
    if(!token(scope)||!gate()||entries.size>=128)return null;
    const r=await read(handle,scope);if(!r||!actorGate(r.s.session)||entries.size>=128)return null;
    const {s,n}=r,key=JSON.stringify([s.session,scope,s.selection.placement,s.selection.campaignId]);
    if(scopes.has(key))return null;
    const expires=Math.min(n+15000,s.selection.validUntil,s.measurement.validUntil);
    if(expires<=n)return null;
    const id=crypto.randomUUID();if(entries.has(id))return null;
    scopes.add(key);entries.set(id,{session:s.session,generation:s.generation,scope,fingerprint:fingerprint(s.selection),expires,issued:n,seen:new Set(),impression:null,dead:false});return id;
   }catch{return null;}
  },
  /** The only accepted client-shaped fields are capability and event name. Server builds all metadata and IDs. */
  async accept(handle:H,input:unknown):Promise<boolean>{
   try{
    if(!input||typeof input!=="object"||Array.isArray(input)||Object.keys(input).sort().join(",")!=="capability,event")return false;
    const {capability,event}=input as {capability:unknown;event:unknown};
    if(typeof capability!=="string"||!uuid.test(capability)||typeof event!=="string"||!names.includes(event as EventName)||!gate())return false;
    const name=event as EventName,e=entries.get(capability);
    if(!e||e.dead||e.seen.has(name)||now()>=e.expires)return false;
    const r=await read(handle,e.scope);if(!r||!actorGate(r.s.session))return false;
    const {s,n}=r;
    if(s.session!==e.session)return false;
    if(s.generation!==e.generation||fingerprint(s.selection)!==e.fingerprint){e.dead=true;return false;}
    // No await from the final recheck through dedup and synthetic append.
    if(e.dead||e.seen.has(name)||n>=e.expires||events.length>=384)return false;
    if(name==="partner_promotion_impression"&&n-e.issued<1000)return false;
    const id=crypto.randomUUID(),impression=name==="partner_promotion_impression"?id:e.impression;
    const payload=buildMarketingEvent(s.selection,name,id,impression,n);
    if(!payload)return false;
    e.seen.add(name);if(name==="partner_promotion_impression")e.impression=id;
    events.push(payload);return true;
   }catch{return false;}
  },
  syntheticEvents():MarketingEvent[]{return structuredClone(events);},
  dispose(){disposed=true;entries.clear();scopes.clear();events.length=0;actor.clear();}
 };
}
