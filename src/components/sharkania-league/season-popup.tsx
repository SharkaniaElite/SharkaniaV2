import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import {
  cooldownAllows, isLeaguePopupRoute, isLeaguePopupWindow, leaguePopupDate, LEAGUE_POPUP_DELAY_MS,
  LEAGUE_POPUP_DESTINATION, LEAGUE_POPUP_ENDPOINT, LEAGUE_POPUP_STORAGE_KEY,
} from "../../lib/sharkania-league/popup-policy";
import { ADMIN_FEE_USD, JANUARY_DATES, MONTHLY_POOL_PER_ENTRY_USD, TOTAL_BUY_IN_USD, TOURNAMENT_BUY_IN_USD } from "../../lib/sharkania-league/prize-simulation";

type Offer = { path:string; serverNow:number; receivedAt:number };
const ageDeclared = () => {
  try { return localStorage.getItem("sharkania_age_verified") === "true"; }
  catch { return false; }
};
const eligibleBrowser = () => {
  if (window.location.origin !== "https://sharkania.com" || document.visibilityState !== "visible" || !isLeaguePopupWindow(Date.now()) || !ageDeclared()) return false;
  try { return cooldownAllows(localStorage.getItem(LEAGUE_POPUP_STORAGE_KEY), Date.now()); }
  catch { return false; }
};
const otherDialog = () => !!document.querySelector('[aria-modal="true"]:not(dialog), dialog[open]') || document.body.style.overflow === "hidden";
const serverClock = (offer:Offer) => offer.serverNow + Math.max(0,performance.now()-offer.receivedAt);

export function SharkaniaLeagueSeasonPopup({marketingMode}: {marketingMode:unknown}) {
  const {pathname} = useLocation();
  // This is an owned league announcement, not a fallback placement for partner ads.
  // Respect the global marketing OFF mode and never layer over the legacy floating CTA.
  if (marketingMode !== "v2" || !isLeaguePopupRoute(pathname)) return null;
  return <LeaguePopupOnRoute key={pathname} pathname={pathname}/>;
}

function LeaguePopupOnRoute({pathname}:{pathname:string}) {
  const [offer,setOffer] = useState<Offer | null>(null);
  const dismiss = useCallback(() => setOffer(null), []);
  useEffect(() => {
    let active = true;
    let timer:ReturnType<typeof setTimeout> | undefined;
    let controller:AbortController | undefined;
    let attempted = false;
    const clear = () => { if (timer !== undefined) clearTimeout(timer); timer = undefined; };
    const show = async () => {
      timer = undefined;
      if (!active || attempted || !eligibleBrowser()) return;
      if (otherDialog()) {timer = setTimeout(() => void show(), 1_000); return;}
      attempted = true;
      controller = new AbortController();
      try {
        const response = await fetch(LEAGUE_POPUP_ENDPOINT, {
          credentials:"omit", cache:"no-store", redirect:"error", signal:controller.signal,
          headers:{Accept:"application/json"}
        });
        if (!response.ok) return;
        const result:unknown = await response.json();
        if (typeof result !== "object" || !result || !("eligible" in result) || result.eligible !== true
          || !("serverNow" in result) || typeof result.serverNow !== "number" || !leaguePopupDate(result.serverNow)) return;
        if (!active || !eligibleBrowser() || otherDialog()) return;
        setOffer({path:pathname, serverNow:result.serverNow, receivedAt:performance.now()});
      } catch { /* An unavailable market/endpoint never triggers a popup fallback. */ }
    };
    const start = () => {
      clear();
      if (active && !attempted && eligibleBrowser()) timer = setTimeout(() => void show(), LEAGUE_POPUP_DELAY_MS);
    };
    window.addEventListener("sharkania-age-declared",start);
    window.addEventListener("storage",start);
    document.addEventListener("visibilitychange",start);
    start();
    return () => {
      active=false;clear();controller?.abort();
      window.removeEventListener("sharkania-age-declared",start);
      window.removeEventListener("storage",start);
      document.removeEventListener("visibilitychange",start);
    };
  },[pathname]);

  return offer?.path === pathname ? <LeaguePopupDialog offer={offer} onDismiss={dismiss}/> : null;
}

function LeaguePopupDialog({offer,onDismiss}:{offer:Offer;onDismiss:()=>void}) {
  const dialogRef=useRef<HTMLDialogElement>(null);
  const opened=useRef(false);
  const [date,setDate]=useState(()=>leaguePopupDate(serverClock(offer)));
  const close=useCallback(()=>{
    const dialog=dialogRef.current;
    if(dialog?.open) dialog.close();
    onDismiss();
  },[onDismiss]);
  useEffect(()=>{
    const dialog=dialogRef.current;
    if(!dialog || !leaguePopupDate(serverClock(offer))) {onDismiss();return;}
    if(!opened.current) {
      if(!eligibleBrowser() || otherDialog()) {onDismiss();return;}
      try {
        dialog.showModal();
        // Re-check cooldown at presentation time; record the view, not the click.
        localStorage.setItem(LEAGUE_POPUP_STORAGE_KEY,String(Date.now()));
        opened.current=true;
      } catch {
        if(dialog.open)dialog.close();
        onDismiss();return;
      }
    }
    const previousOverflow=document.body.style.overflow;
    document.body.style.overflow="hidden";
    return()=>{if(document.body.style.overflow==="hidden")document.body.style.overflow=previousOverflow;};
  },[offer,onDismiss]);
  useEffect(()=>{
    let timer:ReturnType<typeof setTimeout> | undefined;
    const update=()=>{
      if(timer!==undefined)clearTimeout(timer);
      const now=serverClock(offer), info=leaguePopupDate(now);
      if(!info){close();return;}
      setDate(info);
      timer=setTimeout(update,Math.max(1,info.nextChangeAt-now));
    };
    update();document.addEventListener("visibilitychange",update);
    return()=>{if(timer!==undefined)clearTimeout(timer);document.removeEventListener("visibilitychange",update);};
  },[offer,close]);
  if(!date)return null;
  const facts=[
    ["Freezeout","1 entrada, sin reentradas"],
    ["≈ 3 horas","Duración estimada"],
    ["20% premiado","Torneos y ranking mensual"],
    ["100 pts","Siempre para el campeón de fecha"],
  ];
  return <dialog ref={dialogRef} aria-labelledby="league-popup-title" aria-describedby="league-popup-subtitle" aria-modal="true"
    onClose={onDismiss}
    onClick={event=>{if(event.target===event.currentTarget)close();}}
    data-sharkania-league-popup
    className="fixed inset-0 m-auto w-[calc(100vw-22px)] max-w-[420px] max-h-[calc(100dvh-22px)] overflow-y-auto overscroll-contain rounded-[20px] border border-cyan-400/40 bg-[#09141f] p-0 text-slate-100 shadow-2xl backdrop:bg-[#02080e]/80 sm:w-[calc(100vw-32px)] sm:max-w-[830px] sm:max-h-[calc(100dvh-32px)]">
    <div className="relative grid sm:grid-cols-[36%_64%]">
      <button type="button" aria-label="Cerrar anuncio" onClick={close} autoFocus className="absolute right-3 top-3 z-20 grid h-10 w-10 place-items-center rounded-full border border-[#31515c] bg-[#142733] text-2xl text-[#c1dae5] hover:bg-[#223e4c] focus-visible:outline-2 focus-visible:outline-white">×</button>
      <div className="relative flex h-[112px] items-center overflow-hidden border-b border-[#214250] bg-[#02090e] px-4 sm:h-auto sm:items-start sm:justify-center sm:border-b-0 sm:border-r sm:p-5">
        <img alt="" aria-hidden="true" src="/images/sharkania-league/popup-table.webp" width="650" height="812" className="absolute inset-0 h-full w-full object-cover object-[50%_72%] sm:object-bottom"/>
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#03101c]/65 to-transparent sm:bg-gradient-to-b sm:from-[#03101c]/20"/>
        <img src="/images/sharkania-league/escudo.webp" width="235" height="235" alt="Escudo de Sharkania League" className="relative z-10 h-auto w-[105px] drop-shadow-xl sm:mt-4 sm:w-full sm:max-w-[235px]"/>
      </div>
      <div className="px-[17px] pb-3 pt-[17px] sm:px-[29px] sm:pb-5 sm:pt-[31px]">
        <p className="mb-2 text-[12px] font-extrabold uppercase tracking-[.12em] text-cyan-300">Temporada enero 2027</p>
        <h2 id="league-popup-title" className="mb-2 text-[32px] font-black leading-[1.04] tracking-[-.045em] text-white sm:mr-7 sm:text-[42px]">
          {JANUARY_DATES} fechas.<br/>Tus <span className="text-cyan-300">5 mejores</span> cuentan.
        </h2>
        <p id="league-popup-subtitle" className="mb-3 text-[14px] text-slate-300 sm:mb-4 sm:text-[15px]">Una mala fecha no define tu temporada.</p>
        <div className="mb-3 grid grid-cols-2 gap-2 sm:mb-4">
          {facts.map(([title,detail])=><div key={title} className="min-w-0 rounded-[9px] border border-[#214250] bg-[#102332] p-2 sm:p-3">
            <strong className="block text-[15px] leading-tight text-white sm:text-[16px]">{title}</strong>
            <span className="mt-1 block text-[11px] leading-snug text-[#b7ccd8] sm:text-xs">{detail}</span>
          </div>)}
        </div>
        <div className="mb-3 border-l-[3px] border-cyan-300 pl-3 text-[12px] leading-snug text-[#afd0db] sm:mb-4 sm:text-[13px]">
          <p className="mb-1 text-[16px] font-extrabold text-white sm:text-[17px]">USD {TOTAL_BUY_IN_USD} por fecha · {ADMIN_FEE_USD/TOTAL_BUY_IN_USD*100}% comisión</p>
          USD {TOURNAMENT_BUY_IN_USD} torneo + USD {MONTHLY_POOL_PER_ENTRY_USD} ranking mensual + USD {ADMIN_FEE_USD} comisión
        </div>
        <p className="mb-2 text-[12px] font-bold leading-snug text-slate-200 sm:text-[13px]">{date.text}</p>
        <Link to={LEAGUE_POPUP_DESTINATION} onClick={close} className="flex min-h-12 items-center justify-center gap-2 rounded-[9px] bg-cyan-300 px-4 py-3 text-[15px] font-extrabold text-slate-950 hover:bg-cyan-200 focus-visible:outline-2 focus-visible:outline-white sm:text-base">Conocer la liga <span aria-hidden="true">→</span></Link>
        <button type="button" onClick={close} className="mx-auto mt-2 block rounded px-3 py-1 text-xs text-slate-400 underline hover:text-white focus-visible:outline-2 focus-visible:outline-white">Ahora no</button>
      </div>
    </div>
  </dialog>;
}
