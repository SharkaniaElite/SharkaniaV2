/** Server-only isolated evidence contract, successor 0AF (not the recovered 0AC bytes).
 * A trusted adapter must authenticate and return a current, consistent snapshot.
 * No browser claim, network call, storage, SDK, or real issuer is implemented here.
 */
export type AudienceEvidence={countryCode:string;verifiedAgeThreshold:number|null;declaredAgeThreshold?:18;networkRisk?:"clear"|"unknown";validUntil:string;consentGeneration?:string};
export type MeasurementEvidence={allowed:true;validUntil:string;displayGeneration?:string;measurementGeneration?:string};
type Bound={sessionId:string;issuer:string;issuedAt:string;expiresAt:string;revokedAt:null|string};
export type EvidenceBundle={
 session:Bound&{active:boolean};
 age?:Bound&{threshold:number};
 /** A publisher declaration observed for this session; never a verified-age assertion. */
 ageDeclaration?:Bound&{threshold:18};
 location:Bound&{countryCode:string;networkRisk:"clear"|"unknown"|"suspected"};
 residence?:Bound&{countryCode:string};
 display:Bound&{purpose:"commercial_display";version:string;granted:boolean;generation?:string};
 measurement?:Bound&{purpose:"commercial_measurement";version:string;granted:boolean;generation?:string};
};
export type TerritoryRule={countryCode:string;scope:"location_only"|"location_and_residence";minAge:number;acceptPublisherDeclaration?:boolean;acceptUnknownNetworkRisk?:boolean};
export type EvidencePolicy={territories:readonly TerritoryRule[];sessionIssuers:readonly string[];ageIssuers:readonly string[];declarationIssuers?:readonly string[];locationIssuers:readonly string[];residenceIssuers:readonly string[];consentIssuers:readonly string[];displayVersion:string;measurementVersion:string;requireConsentGeneration?:boolean};
export type EvidenceSource<H>={read:(handle:H,signal:AbortSignal)=>Promise<EvidenceBundle|null>;now:()=>string};
const MAX_MS=15000;
const token=(v:unknown):v is string=>typeof v==="string"&&v.length>0&&v.length<=256&&v===v.trim();
function instant(v:unknown):number|null{
 if(typeof v!=="string"||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(v))return null;
 const n=Date.parse(v);return Number.isFinite(n)&&new Date(n).toISOString()===(v.length===20?v.replace("Z",".000Z"):v)?n:null;
}
function expiry(b:Bound|undefined,sessionId:string,issuers:readonly string[],now:number):number|null{
 if(!b||!token(sessionId)||b.sessionId!==sessionId||!token(b.issuer)||!issuers.includes(b.issuer)||b.revokedAt!==null)return null;
 const start=instant(b.issuedAt),end=instant(b.expiresAt);
 return start!==null&&end!==null&&start<=now&&end>now&&end>start?end:null;
}
const generation=(v:unknown):v is string=>typeof v==="string"&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v);
function consent(b:EvidenceBundle["display"]|EvidenceBundle["measurement"],purpose:string,version:string,id:string,p:EvidencePolicy,now:number){
 if(!b||(p.requireConsentGeneration===true||b.generation!==undefined)&&!generation(b.generation))return null;
 return b.purpose===purpose&&b.granted===true&&token(version)&&b.version===version?expiry(b,id,p.consentIssuers,now):null;
}
export function createAudienceEvidenceReader<H>(source:EvidenceSource<H>,policy:EvidencePolicy,timeoutMs=MAX_MS){
 async function evaluate(handle:H,measure:boolean,parent?:AbortSignal):Promise<{audience:AudienceEvidence;measurement:MeasurementEvidence|null}|null>{
  if((typeof document!=="undefined"||(typeof window!=="undefined"&&!(window===globalThis&&typeof (globalThis as {Deno?:{serve?:unknown}}).Deno?.serve==="function")))||!Number.isInteger(timeoutMs)||timeoutMs<=0||timeoutMs>MAX_MS)return null;
  const controller=new AbortController();let timer:ReturnType<typeof setTimeout>|undefined;let onAbort:(()=>void)|undefined;
  const signal=parent?AbortSignal.any([parent,controller.signal]):controller.signal;
  try{
   const start=instant(source.now()),mono=performance.now();
   if(signal.aborted||start===null||!policy.territories.length)return null;
   const deadline=new Promise<null>(resolve=>{onAbort=()=>resolve(null);signal.addEventListener('abort',onAbort,{once:true});timer=setTimeout(()=>controller.abort(),timeoutMs);if(signal.aborted)onAbort();});
   const b=await Promise.race([Promise.resolve().then(()=>source.read(handle,signal)),deadline]);
   const now=instant(source.now()),elapsed=performance.now()-mono;
   if(!b||signal.aborted||now===null||now<start||now-start>=timeoutMs||!Number.isFinite(elapsed)||elapsed>=timeoutMs||b.session?.active!==true)return null;
   const id=b.session.sessionId,code=b.location?.countryCode;
   if(typeof code!=="string"||!/^[A-Z]{2}$/.test(code)||!["clear","unknown"].includes(b.location.networkRisk))return null;
   const rules=policy.territories.filter(r=>r.countryCode===code),rule=rules[0];
   if(rules.length!==1||!rule||!["location_only","location_and_residence"].includes(rule.scope)||!Number.isInteger(rule.minAge)||rule.minAge<18||rule.minAge>120)return null;
   const age=b.age?.threshold;
   // A failed verified assertion cannot silently fall back to a declaration. Both together are ambiguous.
   const declared=b.age===undefined&&b.ageDeclaration?.threshold===18&&rule.minAge===18&&rule.acceptPublisherDeclaration===true;
   if(b.age!==undefined&&b.ageDeclaration!==undefined)return null;
   if(b.location.networkRisk==="unknown"&&(!declared||rule.acceptUnknownNetworkRisk!==true))return null;
   if(!declared&&(typeof age!=="number"||!Number.isInteger(age)||age<rule.minAge||age>120))return null;
   const ageExpiry=declared?expiry(b.ageDeclaration,id,policy.declarationIssuers??[],now):expiry(b.age,id,policy.ageIssuers,now);
   const bounds=[start+timeoutMs,expiry(b.session,id,policy.sessionIssuers,now),ageExpiry,expiry(b.location,id,policy.locationIssuers,now),consent(b.display,"commercial_display",policy.displayVersion,id,policy,now)];
   if(rule.scope==="location_and_residence"){
    if(b.residence?.countryCode!==code)return null;
    bounds.push(expiry(b.residence,id,policy.residenceIssuers,now));
   }
   if(bounds.some(x=>x===null))return null;
   const end=Math.min(...bounds.map(x=>x??0));
   if(end<=now)return null;
   const audience:AudienceEvidence={countryCode:code,verifiedAgeThreshold:declared?null:age??null,...(declared?{declaredAgeThreshold:18 as const}:{}),...(b.location.networkRisk==="unknown"?{networkRisk:"unknown" as const}:{}),validUntil:new Date(end).toISOString(),...(b.display.generation?{consentGeneration:b.display.generation}:{})};
   const measurementEnd=measure?consent(b.measurement,"commercial_measurement",policy.measurementVersion,id,policy,now):null;
   return {audience,measurement:measurementEnd===null?null:{allowed:true,validUntil:new Date(Math.min(end,measurementEnd)).toISOString(),...(b.display.generation?{displayGeneration:b.display.generation}:{}),...(b.measurement?.generation?{measurementGeneration:b.measurement.generation}:{})}};
  }catch{return null;}finally{if(timer!==undefined)clearTimeout(timer);if(onAbort)signal.removeEventListener('abort',onAbort);controller.abort();}
 }
 return {readAudience:async(h:H,signal?:AbortSignal)=>(await evaluate(h,false,signal))?.audience??null,readMeasurement:async(h:H,signal?:AbortSignal)=>(await evaluate(h,true,signal))?.measurement??null};
}
