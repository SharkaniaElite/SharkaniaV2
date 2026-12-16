import {useEffect,useRef,useState} from "react";
import {supabase} from "../../lib/supabase";
import {CONSENT_NOTICES,CONSENT_PURPOSES,createConsentClient} from "../../lib/marketing-v2/consent-client";
import type {ConsentPurpose,PreparedConsent} from "../../lib/marketing-v2/consent-client";
export function MarketingV2ConsentPanel(){
 const [identity,setIdentity]=useState<{token:string|null;revision:number}>({token:null,revision:0});
 useEffect(()=>{
  let active=true;
  const {data:{subscription}}=supabase.auth.onAuthStateChange((_event,session)=>{
   if(!active)return;
   const token=session?.user&&!session.user.is_anonymous?session.access_token:null;
   setIdentity(p=>p.token===token?p:{token,revision:p.revision+1});
  });
  return ()=>{active=false;subscription.unsubscribe();};
 },[]);
 return <section className="space-y-4 rounded-xl border border-sk-border-2 p-4" aria-label="Preferencias de promociones">
  <h2 className="text-lg font-semibold text-sk-text-1">Preferencias de promociones</h2>
  <p>Ambas opciones son voluntarias e independientes. No acreditan elegibilidad para jugar.</p>
  {identity.token?CONSENT_PURPOSES.map(purpose=><ConsentOption key={identity.revision+":"+purpose} purpose={purpose} token={identity.token!}/>):<p>Inicia sesión para gestionar tus preferencias. Si no puedes acceder a tu cuenta, utiliza el canal de soporte indicado en esta política.</p>}
 </section>;
}
function ConsentOption({purpose,token}:{purpose:ConsentPurpose;token:string}){
 const [prepared,setPrepared]=useState<PreparedConsent|null>(null),[busy,setBusy]=useState(false),[message,setMessage]=useState("");
 const pending=useRef<AbortController|null>(null);
 useEffect(()=>()=>{pending.current?.abort();pending.current=null;},[]);
 const run=async(action:"prepare"|"grant"|"withdraw")=>{
  if(pending.current)return;
  if(action==="grant"&&!prepared)return;
  const controller=new AbortController();pending.current=controller;setBusy(true);setMessage("");
  const previous=prepared;setPrepared(null); // consume locally before sending; never retry automatically
  const timer=setTimeout(()=>controller.abort(),8000);
  const client=createConsentClient(import.meta.env.VITE_SUPABASE_URL as string,import.meta.env.VITE_SUPABASE_ANON_KEY as string,token,request=>fetch(request));
  try{
   if(action==="prepare"){
    const result=await client.prepare(purpose,controller.signal);
    if(pending.current!==controller)return;
    setPrepared(result);setMessage(result?"Revisa el aviso y confirma únicamente si estás de acuerdo.":"No hay una versión disponible que coincida con este aviso. No se ha concedido consentimiento.");
   }else{
    const ok=action==="grant"&&previous?await client.grant(purpose,previous,controller.signal):action==="withdraw"?await client.withdraw(purpose,controller.signal):false;
    if(pending.current!==controller)return;
    setMessage(ok?(action==="grant"?"Consentimiento registrado para esta finalidad.":"Consentimiento retirado para esta finalidad."):"No se pudo confirmar el resultado. Puedes retirar tu consentimiento de nuevo si lo necesitas.");
   }
  }finally{clearTimeout(timer);if(pending.current===controller){pending.current=null;setBusy(false);}}
 };
 const notice=CONSENT_NOTICES[purpose];
 return <div className="space-y-2 rounded-lg border border-sk-border-2 p-3">
  <h3 className="font-semibold text-sk-text-1">{notice.title}</h3>
  <p>{notice.text}</p>
  <div className="flex flex-wrap gap-2">
   {prepared?<><button type="button" disabled={busy} onClick={()=>void run("grant")} className="rounded border px-3 py-2">Acepto esta finalidad</button><button type="button" disabled={busy} onClick={()=>{setPrepared(null);setMessage("No se ha concedido consentimiento.");}} className="rounded border px-3 py-2">Cancelar</button></>:<button type="button" disabled={busy} onClick={()=>void run("prepare")} className="rounded border px-3 py-2">Revisar autorización</button>}
   <button type="button" disabled={busy} onClick={()=>void run("withdraw")} className="rounded border px-3 py-2">Retirar consentimiento</button>
  </div>
  <p role="status" className="text-xs">{message}</p>
 </div>;
}
