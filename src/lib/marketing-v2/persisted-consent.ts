/** Candidate server-only adapter to the primary private consent RPC.
 * Identity must be supplied by a verified server Auth adapter, never by browser claims.
 * This does NOT provide age, residence or risk evidence and does not authorize production.
 */
export type ConsentPurpose="commercial_display"|"commercial_measurement";
export type ConsentIdentity={userId:string;sessionId:string};
export type PersistedConsent<P extends ConsentPurpose=ConsentPurpose>={
 sessionId:string;issuer:"sharkania-consent-v2";purpose:P;version:string;generation:string;
 granted:true;revokedAt:null;issuedAt:string;expiresAt:string;
};
type Rpc=(name:string,args:Record<string,unknown>,signal?:AbortSignal)=>Promise<{data:unknown;error:unknown}>;
const uuid=(x:unknown):x is string=>typeof x==="string"&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(x);
const rec=(x:unknown):x is Record<string,unknown>=>typeof x==="object"&&x!==null&&!Array.isArray(x);
const instant=(x:unknown):x is string=>typeof x==="string"&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(Date.parse(x)).toISOString()===x;
export function createPersistedConsentReader(rpc:Rpc){
 return async <P extends ConsentPurpose>(identity:ConsentIdentity,purpose:P,signal?:AbortSignal):Promise<PersistedConsent<P>|null>=>{
  if((typeof document!=="undefined"||(typeof window!=="undefined"&&!(window===globalThis&&typeof (globalThis as {Deno?:{serve?:unknown}}).Deno?.serve==="function")))||signal?.aborted||!uuid(identity?.userId)||!uuid(identity?.sessionId)||!["commercial_display","commercial_measurement"].includes(purpose))return null;
  try{
   const {data,error}=await rpc("marketing_read_consent",{p_subject:identity.userId,p_session:identity.sessionId,p_purpose:purpose},signal);
   if(error||signal?.aborted||!rec(data)||Object.keys(data).length!==9||data.sessionId!==identity.sessionId||
      data.issuer!=="sharkania-consent-v2"||data.purpose!==purpose||data.granted!==true||data.revokedAt!==null||
      typeof data.version!=="string"||!/^[A-Za-z0-9._-]{1,80}$/.test(data.version)||!uuid(data.generation)||
      !instant(data.issuedAt)||!instant(data.expiresAt)||Date.parse(data.expiresAt)<=Date.parse(data.issuedAt))return null;
   return {sessionId:identity.sessionId,issuer:"sharkania-consent-v2",purpose,version:data.version,generation:data.generation,
    granted:true,revokedAt:null,issuedAt:data.issuedAt,expiresAt:data.expiresAt};
  }catch{return null;}
 };
}
