import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { Bell, CheckCircle, Users } from "lucide-react";
import { supabase } from "../../lib/supabase";
import { CLOSES_AT, CONSENT_VERSION, normalizePhone, visibleInterest } from "../../../supabase/functions/_shared/sharkania-league-interest";

const ENDPOINT = "sharkania-league-interest";
const SITE_KEY = import.meta.env.VITE_SHARKANIA_INTEREST_SITE_KEY as string | undefined;
export const interestEnabled = () => import.meta.env.VITE_SHARKANIA_INTEREST_ENABLED === "true" &&
  !!SITE_KEY && typeof window !== "undefined" && window.location.hostname === "sharkania.com";

type Turnstile = {
  render: (element: HTMLElement, options: Record<string, unknown>) => string;
  remove: (id: string) => void;
  reset: (id: string) => void;
};
const turnstile = () => (window as Window & { turnstile?: Turnstile }).turnstile;
const SCRIPT_ID = "sharkania-interest-turnstile";

export function InterestSection() {
  const enabled = interestEnabled();
  const closed = Date.now() >= CLOSES_AT;
  const [phone, setPhone] = useState("");
  const [nickname, setNickname] = useState("");
  const [consent, setConsent] = useState(false);
  const [token, setToken] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [success, setSuccess] = useState(false);
  const [message, setMessage] = useState("");
  const [challengeFailed, setChallengeFailed] = useState(false);
  const challenge = useRef<HTMLDivElement>(null);
  const widgetId = useRef<string | null>(null);
  const busy = useRef(false);
  const count = useQuery({
    queryKey: ["sharkania-league-interest-count", "2027-01"],
    queryFn: async () => {
      const { data, error } = await supabase.functions.invoke(ENDPOINT, { method: "GET" });
      if (error) throw new Error("count unavailable");
      return visibleInterest(data?.count);
    },
    enabled, retry: false, staleTime: 60_000, refetchInterval: 120_000,
  });

  useEffect(() => {
    if (!enabled || closed || success || !challenge.current) return;
    let disposed = false;
    function render() {
      if (disposed || !challenge.current || !turnstile() || widgetId.current !== null) return;
      try {
        widgetId.current = turnstile()!.render(challenge.current, {
          sitekey: SITE_KEY, action: "league_interest", theme: "dark", size: "flexible",
          callback: (value: string) => { setChallengeFailed(false); setToken(value); },
          "expired-callback": () => setToken(""),
          "error-callback": () => { setToken(""); setChallengeFailed(true); },
        });
      } catch { setChallengeFailed(true); }
    }
    function failed() { if (!disposed) setChallengeFailed(true); }
    let script = document.getElementById(SCRIPT_ID) as HTMLScriptElement | null;
    if (!script) {
      script = document.createElement("script");
      script.id = SCRIPT_ID;
      script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
      script.async = true;
      script.defer = true;
      document.head.appendChild(script);
    }
    script.addEventListener("load", render);
    script.addEventListener("error", failed);
    render();
    return () => {
      disposed = true;
      script?.removeEventListener("load", render);
      script?.removeEventListener("error", failed);
      if (widgetId.current !== null) {
        turnstile()?.remove(widgetId.current);
        widgetId.current = null;
      }
    };
  }, [enabled, closed, success]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!enabled || Date.now() >= CLOSES_AT || busy.current || !consent || !token) return;
    const normalized = normalizePhone(phone);
    if (!normalized) { setMessage("Ingresa un WhatsApp válido con código de país (por ejemplo, +56)."); return; }
    busy.current = true;
    setSubmitting(true);
    setMessage("");
    try {
      const { data, error } = await supabase.functions.invoke(ENDPOINT, {
        body: { phone: normalized, nickname: nickname.trim(), consent: true, consentVersion: CONSENT_VERSION, token },
      });
      if (error || data?.accepted !== true) throw new Error("registration unavailable");
      setSuccess(true);
      setPhone(""); setNickname(""); setConsent(false); setToken("");
    } catch {
      setMessage("No pudimos registrar tu interés. Vuelve a intentarlo.");
      setToken("");
      if (widgetId.current !== null) turnstile()?.reset(widgetId.current);
    } finally { busy.current = false; setSubmitting(false); }
  }

  return <section id="interes-enero" className="ph-no-capture mt-6 scroll-mt-28 rounded-xl border border-cyan-300/25 bg-slate-900/80 p-5 sm:p-6" data-ph-no-capture>
    <div className="grid gap-6 lg:grid-cols-[1fr_1fr] lg:items-start">
      <div>
        <h2 className="flex items-center gap-2 text-xl font-extrabold sm:text-2xl"><Bell className="text-cyan-300"/> ¿Te interesa participar en enero?</h2>
        <p className="mt-2 max-w-lg text-sm leading-relaxed text-slate-300">La primera fecha está anunciada para el 3 de enero a las 21:00 (Chile). Déjanos tu WhatsApp y te recordaremos el inicio el 2 de enero. También podrás recibir avisos de próximas ediciones de Sharkania League. No es una inscripción al torneo ni implica un compromiso de participar.</p>
        {enabled && !count.isError && count.data != null && <div aria-live="polite" className="mt-4 inline-flex items-center gap-3 rounded-lg border border-cyan-300/25 bg-cyan-950/40 px-4 py-3 text-cyan-300"><Users aria-hidden="true"/><span><strong className="text-2xl font-black tabular-nums">{count.data}</strong><span className="ml-2 text-sm font-semibold">interesados confirmados</span></span></div>}
        <p className="mt-3 text-xs leading-relaxed text-slate-400">Tu número será privado y se conservará para los recordatorios de Sharkania League hasta que solicites dejar de recibirlos. Puedes pedir la baja y eliminación del registro cuando quieras al +56 9 7791 0256.</p>
      </div>
      {closed ? <p className="rounded-lg border border-white/10 p-4 text-sm text-slate-300">El registro de recordatorios de enero ha cerrado.</p> :
      success ? <div role="status" className="rounded-lg border border-cyan-300/25 bg-cyan-950/30 p-5 text-sm"><CheckCircle className="mb-2 text-cyan-300"/><strong>Solicitud recibida.</strong><p className="mt-2 text-slate-300">Te avisaremos del inicio de enero y de próximas temporadas. No necesitas volver a enviar tu número.</p></div> :
      <form onSubmit={submit} className="space-y-3 ph-no-capture" data-ph-no-capture autoComplete="off">
        {!enabled && <p role="status" className="rounded-md bg-slate-950/60 p-3 text-sm text-slate-300">El registro de recordatorios todavía no está habilitado.</p>}
        <label className="block text-sm font-semibold">WhatsApp
          <input value={phone} onChange={e=>setPhone(e.target.value)} required disabled={!enabled || submitting} maxLength={40} type="tel" inputMode="tel" autoComplete="tel" placeholder="+56 9 XXXX XXXX" className="ph-no-capture mt-1 block w-full rounded-md border border-white/20 bg-slate-950 px-3 py-2.5 text-white disabled:opacity-50" data-ph-no-capture/>
        </label>
        <label className="block text-sm font-semibold">Nickname <span className="font-normal text-slate-400">(opcional)</span>
          <input value={nickname} onChange={e=>setNickname(e.target.value)} disabled={!enabled || submitting} maxLength={40} className="ph-no-capture mt-1 block w-full rounded-md border border-white/20 bg-slate-950 px-3 py-2.5 text-white disabled:opacity-50" data-ph-no-capture/>
        </label>
        <label className="flex items-start gap-2 text-sm leading-relaxed text-slate-300">
          <input type="checkbox" required checked={consent} onChange={e=>setConsent(e.target.checked)} disabled={!enabled || submitting} className="mt-1 accent-cyan-300"/>
          Acepto recibir por WhatsApp recordatorios de Sharkania League de enero y de futuras temporadas hasta que solicite la baja. Confirmo que tengo 18 años o más.
        </label>
        {enabled && <div ref={challenge} className="min-h-[65px]"/>}
        {challengeFailed && <p role="alert" className="text-xs text-amber-200">No se cargó la verificación. Recarga la página para continuar.</p>}
        <button type="submit" disabled={!enabled || !consent || !token || submitting} className="w-full rounded-md bg-cyan-300 px-4 py-3 font-bold text-slate-950 hover:bg-cyan-200 disabled:cursor-not-allowed disabled:opacity-45">{submitting ? "Enviando…" : "Avísame cuando empiece"}</button>
        {message && <p role="alert" className="text-sm text-amber-200">{message}</p>}
      </form>}
    </div>
  </section>;
}

