import {createEvidenceBoundProjection} from "./evidence-projection";
import {createIsolatedAssetGate} from "./page-asset-gate";
import type {AssetProviders,AssetResult} from "./page-asset-gate";
import type {Audience,ContentContext,IsolatedConfig,PageProjection,Providers} from "./page-projection";
import type {Device} from "./core";
const empty=():PageProjection=>({pieces:[],validUntil:null,cacheControl:"private, no-store, max-age=0",legacyFallback:false});
function time(v:unknown):number{
 if(typeof v!=="string"||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(v))throw Error("invalid clock");
 const n=Date.parse(v);
 if(!Number.isFinite(n)||new Date(n).toISOString()!==(v.length===20?v.replace("Z",".000Z"):v))throw Error("invalid clock");
 return n;
}
const contentKey=(c:ContentContext)=>JSON.stringify([c.path,c.family,c.contentId,c.category??null,c.articleLength??null,c.editoriallyRelevant??null,c.sponsorship.kind,c.sponsorship.kind==="exclusive"?c.sponsorship.partnerId:null,c.sponsorship.kind==="exclusive"?c.sponsorship.partnerSlug:null]);
/** Total response budget for disposable reads. Underlying I/O must enforce its own
 * cancellation; legacy provider signatures have no AbortSignal. No mutation or SDK here.
 * Late results cannot authorize a response or initiate further guarded reads.
 */
async function within<T,H>(config:IsolatedConfig,p:Providers<H>,ms:number,fallback:T,work:(scope:ReturnType<typeof scopeFor<H>>)=>Promise<T>):Promise<T>{
 if(typeof window!=="undefined"||config.mode!=="isolated"||config.enabled!==true||config.emergencyOff!==false||!Number.isInteger(ms)||ms<1||ms>15000)return fallback;
 let timer:ReturnType<typeof setTimeout>|undefined;let closed=false;
 try{
  const scope=scopeFor(config,p,ms,()=>closed);
  const timeout=new Promise<T>(resolve=>{timer=setTimeout(()=>{closed=true;resolve(fallback);},ms);});
  return await Promise.race([Promise.resolve().then(()=>work(scope)).catch(()=>fallback),timeout]);
 }catch{return fallback;}finally{closed=true;if(timer!==undefined)clearTimeout(timer);}
}
function scopeFor<H>(config:IsolatedConfig,p:Providers<H>,ms:number,closed:()=>boolean){
 const start=time(p.now()),mono=performance.now();let last=start,deadline=start+ms;
 let audienceKey:string|null=null,initialContentKey:string|null=null,contentRead=false;
 function guard(){
  const now=time(p.now()),elapsed=performance.now()-mono;
  if(closed()||config.enabled!==true||config.emergencyOff!==false||now<last||now>=deadline||!Number.isFinite(elapsed)||elapsed<0||elapsed>=ms)throw Error("expired or closed");
  last=now;
 }
 async function read<T>(fn:()=>Promise<T>):Promise<T>{guard();const v=await fn();guard();return v;}
 function bound(value:string){deadline=Math.min(deadline,time(value));guard();}
 const readAudience=async(h:H):Promise<Audience|null>=>{
  const a=await read(()=>p.readAudience(h));if(!a)return null;
  const key=JSON.stringify([a.countryCode,a.verifiedAgeThreshold]);
  if(audienceKey!==null&&key!==audienceKey)throw Error("audience changed");
  audienceKey=key;bound(a.validUntil);return {...a};
 };
 const readContent=async(path:string):Promise<ContentContext|null>=>{
  const c=await read(()=>p.readContent(path));if(!c)return null;
  const key=contentKey(c);if(initialContentKey!==null&&key!==initialContentKey)throw Error("content changed");
  initialContentKey=key;contentRead=true;bound(c.validUntil);return {...c,sponsorship:{...c.sponsorship}};
 };
 const providers:Providers<H>={now:()=>p.now(),readAudience,readContent,readSnapshot:s=>read(()=>p.readSnapshot(s))};
 return {providers,read,bound,guard,deadline:()=>deadline,async recheck(path:string,h:H){
  if(contentRead&&!await readContent(path))throw Error("content missing");
  if(!await readAudience(h))throw Error("audience missing");
  guard();
 }};
}
export function createBoundedEvidenceProjection<H>(config:IsolatedConfig,p:Providers<H>,ms=15000){
 return (path:string,device:Device,h:H):Promise<PageProjection>=>within(config,p,ms,empty(),async s=>{
  const result=await createEvidenceBoundProjection(config,s.providers)(path,device,h);
  if(!result.pieces.length||!result.validUntil)return empty();
  s.bound(result.validUntil);s.guard();
  return {...result,validUntil:new Date(s.deadline()).toISOString()};
 });
}
export function createBoundedEvidenceAssetGate<H>(config:IsolatedConfig,p:AssetProviders<H>,ms=15000){
 return (path:string,device:Device,h:H,id:string):Promise<AssetResult|null>=>within<AssetResult|null,H>(config,p,ms,null,async s=>{
  const gate=createIsolatedAssetGate(config,{...s.providers,readProof:(scope,creative)=>s.read(()=>p.readProof(scope,creative)),downloadPrivate:proof=>s.read(()=>p.downloadPrivate(proof))},createEvidenceBoundProjection);
  const result=await gate(path,device,h,id);if(!result)return null;
  // Recheck after final SQL proof; never extend any prior evidence deadline.
  await s.recheck(path,h);s.guard();return result;
 });
}
