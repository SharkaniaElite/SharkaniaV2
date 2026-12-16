// Real, session-bound consent RPC client. No automatic calls, no tracking or eligibility assertions.
export type ConsentPurpose="commercial_display"|"commercial_measurement";
export const CONSENT_NOTICES={
 commercial_display:{version:"display-es-v1",title:"Mostrar promociones de afiliados",text:"Autorizo a Sharkania a utilizar mi sesión y las señales de elegibilidad disponibles para decidir si puede mostrarme promociones de afiliados. Las salas son responsables de admitir jugadores. Esta autorización no verifica mi edad ni residencia, ni autoriza apuestas. Es opcional y no condiciona el acceso a información editorial. Vence como máximo en 24 horas o al dejar de estar vigente mi sesión. La información de consentimiento se conserva hasta 30 días. Puedo retirarla desde esta página."},
 commercial_measurement:{version:"measurement-es-v1",title:"Medir promociones de afiliados",text:"Autorizo a Sharkania a registrar impresiones y clics en promociones de afiliados para elaborar estadísticas de campañas, piezas, ubicaciones y dispositivos. Los eventos no guardan mi identificador de cuenta, token, dirección IP ni URL completa; se conservan hasta 30 días. Esta autorización es independiente de mostrar promociones, opcional y no afecta el acceso a información editorial. Vence como máximo en 24 horas o al dejar de estar vigente mi sesión. Puedo retirarla desde esta página."}
} as const;
export const CONSENT_PURPOSES:readonly ConsentPurpose[]=["commercial_display","commercial_measurement"];
const ID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const JWT=/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
export type PreparedConsent={purpose:ConsentPurpose;version:string;noticeSha256:string;prepareNonce:string;deadline:number};
export async function noticeDigest(purpose:ConsentPurpose):Promise<string>{
 const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(CONSENT_NOTICES[purpose].text));
 return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,"0")).join("");
}
export function createConsentClient(base:string,key:string,token:string,transport:(request:Request)=>Promise<Response>){
 const rpc=async(name:"marketing_prepare_consent"|"marketing_grant_consent"|"marketing_withdraw_consent",body:Record<string,string>,signal:AbortSignal):Promise<unknown>=>{
  if(signal.aborted||!JWT.test(token)||token.length>8185||!key)return null;
  const url=new URL(base);
  if(url.protocol!=="https:"||url.username||url.password||url.port||url.pathname!=="/"||url.search||url.hash||!url.hostname.endsWith(".supabase.co"))return null;
  const res=await transport(new Request(url.origin+"/rest/v1/rpc/"+name,{method:"POST",headers:{apikey:key,Authorization:"Bearer "+token,"Content-Type":"application/json"},body:JSON.stringify(body),credentials:"omit",cache:"no-store",redirect:"error",signal}));
  if(signal.aborted||!res.ok||res.redirected||!res.headers.get("content-type")?.startsWith("application/json")||!res.body)return null;
  const reader=res.body.getReader();let n=0;const decoder=new TextDecoder("utf-8",{fatal:true});let text="";
  try{for(;;){const {done,value}=await reader.read();if(signal.aborted)return null;if(done)break;n+=value.byteLength;if(n>4096)return null;text+=decoder.decode(value,{stream:true});}
   text+=decoder.decode();return JSON.parse(text);
  }finally{void reader.cancel().catch(()=>{});reader.releaseLock();}
 };
 return {
  async prepare(purpose:ConsentPurpose,signal:AbortSignal):Promise<PreparedConsent|null>{
   try{
    const digest=await noticeDigest(purpose),started=Date.now();
    const v=await rpc("marketing_prepare_consent",{p_purpose:purpose},signal);
    if(signal.aborted||!v||typeof v!=="object"||Array.isArray(v))return null;
    const r=v as Record<string,unknown>;
    if(Object.keys(r).length!==3||r.version!==CONSENT_NOTICES[purpose].version||r.noticeSha256!==digest||typeof r.prepareNonce!=="string"||!ID.test(r.prepareNonce))return null;
    return {purpose,version:CONSENT_NOTICES[purpose].version,noticeSha256:digest,prepareNonce:r.prepareNonce,deadline:started+300000};
   }catch{return null;}
  },
  async grant(purpose:ConsentPurpose,prepared:PreparedConsent,signal:AbortSignal):Promise<boolean>{
   try{
    if(prepared.purpose!==purpose||prepared.deadline<=Date.now()||prepared.version!==CONSENT_NOTICES[purpose].version||prepared.noticeSha256!==await noticeDigest(purpose)||!ID.test(prepared.prepareNonce))return false;
    const v=await rpc("marketing_grant_consent",{p_purpose:purpose,p_version:prepared.version,p_notice_sha256:prepared.noticeSha256,p_expected:prepared.prepareNonce},signal);
    return !signal.aborted&&typeof v==="string"&&ID.test(v);
   }catch{return false;}
  },
  async withdraw(purpose:ConsentPurpose,signal:AbortSignal):Promise<boolean>{
   try{return await rpc("marketing_withdraw_consent",{p_purpose:purpose},signal)===true&&!signal.aborted;}catch{return false;}
  }
 };
}
