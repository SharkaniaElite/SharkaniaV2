/** Narrow, server-only relay protocol. Never import from a browser entrypoint. */
export const PUBLISHER_EDGE_PATH="/functions/v1/marketing-v2-public";
export const PUBLISHER_ORIGIN="https://nhpjzywfzljtlqaigzed.supabase.co";
const ID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const JWT=/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
export type PublisherEvent="partner_promotion_impression"|"partner_promotion_click"|"partner_promotion_terms_click";
export function publisherEvent(v:unknown):v is PublisherEvent{return v==="partner_promotion_impression"||v==="partner_promotion_click"||v==="partner_promotion_terms_click";}
export type PublisherCommand={issued:number;country:string;path:string;device:"desktop"|"mobile";declaredAge:18;networkRisk:"unknown";measurementAllowed:boolean;contextual?:true}&
 ({action:"page";creative:null}|{action:"asset";creative:string;assetSha256?:string}|{action:"event";creative:string;capability:string;event:PublisherEvent}|{action:"grant";creative:string;scope:string;version:string;noticeSha256:string}|{action:"withdraw";creative:string;capability:string});
export function publisherToken(v:unknown):v is string{return typeof v==="string"&&v.length<=8185&&JWT.test(v);}
export function publisherCountry(v:unknown):v is string{return typeof v==="string"&&/^[A-Z]{2}$/.test(v)&&v!=="XX"&&v!=="ZZ";}
export function publisherCommand(v:unknown,now=Date.now()):v is PublisherCommand{
 if(!v||typeof v!=="object"||Array.isArray(v))return false;
 const x=v as Record<string,unknown>;
 const contextual=x.contextual===true;
 const consentAction=x.action==="grant"||x.action==="withdraw";
 if(Object.prototype.hasOwnProperty.call(x,"contextual")&&!contextual||consentAction&&!contextual||contextual&&x.measurementAllowed!==(x.action==="event"||consentAction))return false;
 const base="action,country,creative,declaredAge,device,issued,measurementAllowed,networkRisk,path";
 const assetDigest=Object.prototype.hasOwnProperty.call(x,"assetSha256");
 if(assetDigest&&(x.action!=="asset"||typeof x.assetSha256!=="string"||!/^[a-f0-9]{64}$/.test(x.assetSha256)))return false;
 const expected=assetDigest?"action,assetSha256,country,creative,declaredAge,device,issued,measurementAllowed,networkRisk,path":x.action==="event"?"action,capability,country,creative,declaredAge,device,event,issued,measurementAllowed,networkRisk,path":x.action==="grant"?"action,country,creative,declaredAge,device,issued,measurementAllowed,networkRisk,noticeSha256,path,scope,version":x.action==="withdraw"?"action,capability,country,creative,declaredAge,device,issued,measurementAllowed,networkRisk,path":base;
 return Object.keys(x).filter(k=>k!=="contextual").sort().join(",")===expected&&typeof x.measurementAllowed==="boolean"&&
 typeof x.issued==="number"&&Number.isSafeInteger(x.issued)&&x.issued<=now&&x.issued>now-5000&&
 publisherCountry(x.country)&&(x.path==="/"||x.path==="/promociones"||typeof x.path==="string"&&x.path.length<=512&&/^\/(?:noticias|blog)\/[a-z0-9]+(?:-[a-z0-9]+)*$/.test(x.path))&&(x.device==="desktop"||x.device==="mobile")&&
 (x.action==="page"&&x.creative===null||(x.action==="asset"||x.action==="event"&&x.measurementAllowed===true&&typeof x.capability==="string"&&ID.test(x.capability)&&publisherEvent(x.event)||x.action==="grant"&&typeof x.scope==="string"&&ID.test(x.scope)&&typeof x.version==="string"&&/^[a-z0-9-]{1,80}$/.test(x.version)&&typeof x.noticeSha256==="string"&&/^[a-f0-9]{64}$/.test(x.noticeSha256)||x.action==="withdraw"&&typeof x.capability==="string"&&ID.test(x.capability))&&typeof x.creative==="string"&&ID.test(x.creative))&&x.declaredAge===18&&x.networkRisk==="unknown";
}
const hex=(bytes:Uint8Array)=>Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join("");
async function signedBytes(body:string,token:string){
 const digest=hex(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(token))));
 return new TextEncoder().encode("sharkania-marketing-public-v1\n"+digest+"\n"+body);
}
async function key(secret:string){
 // Deno 1 may expose window as a server global alias. Never allow a DOM realm.
 const denoServer=typeof (globalThis as {Deno?:{serve?:unknown}}).Deno?.serve==="function";
 if(typeof document!=="undefined"||typeof window!=="undefined"&&!denoServer||!/^[a-f0-9]{64}$/.test(secret))throw Error("relay unavailable");
 const raw=Uint8Array.from(secret.match(/../g)!,x=>parseInt(x,16));
 return crypto.subtle.importKey("raw",raw,{name:"HMAC",hash:"SHA-256"},false,["sign","verify"]);
}
export async function signPublisherRelay(secret:string,body:string,token:string){
 if(!publisherToken(token)||body.length>1024)throw Error("relay unavailable");
 return hex(new Uint8Array(await crypto.subtle.sign("HMAC",await key(secret),await signedBytes(body,token))));
}
export type PublisherSignatureFailure="SIGNATURE_MISSING"|"SIGNATURE_FORMAT"|"SIGNATURE_CRYPTO"|"SIGNATURE";
export async function verifyPublisherRelay(secret:string,body:string,token:string,signature:string,onFailure?:(code:PublisherSignatureFailure)=>void){
 const fail=(code:PublisherSignatureFailure)=>{try{onFailure?.(code);}catch{/* diagnostic only */}return false;};
 try{
  if(!signature)return fail("SIGNATURE_MISSING");
  if(!publisherToken(token)||body.length>1024||!/^[a-f0-9]{64}$/.test(signature))return fail("SIGNATURE_FORMAT");
  return await crypto.subtle.verify("HMAC",await key(secret),Uint8Array.from(signature.match(/../g)!,x=>parseInt(x,16)),await signedBytes(body,token))||fail("SIGNATURE");
 }catch{return fail("SIGNATURE_CRYPTO");}
}
