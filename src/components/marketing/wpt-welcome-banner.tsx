import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { useOptimusSponsorVisible } from "./optimus-sponsor-banner";
import { WPT_WELCOME_ENDPOINT, WPT_WELCOME_HREF, WPT_WELCOME_ASSETS, LEAGUE_HEADER_ASSET, LEAGUE_HEADER_HREF, wptWelcomeRoute, type WptWelcomeFormat } from "../../lib/wpt-welcome-banner";

const Eligible = createContext(false);
/** Shared route-bound, short-lived availability. No user data or measurement. */
export function WptWelcomeProvider({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  const { pathname, key } = useLocation();
  const scope = key + ":" + pathname;
  const ageDeclared = useOptimusSponsorVisible();
  const [lease, setLease] = useState<{ scope: string; until: number } | null>(null);
  useEffect(() => {
    setLease(null);
    if (!enabled || !ageDeclared || !wptWelcomeRoute(pathname)
      || import.meta.env.VITE_MARKETING_V2_PUBLIC_TRANSPORT !== "true"
      || window.location.origin !== "https://sharkania.com") return;
    let active = true, busy = false, timer: ReturnType<typeof setTimeout> | undefined, expiry: ReturnType<typeof setTimeout> | undefined;
    let generation = 0;
    const refresh = async () => {
      if (!active || busy || document.visibilityState !== "visible") return;
      busy = true;
      const current = generation;
      // Bound each transport independently. A route change invalidates the lease immediately;
      // let an already sent read finish (no measurement or mutation), avoiding aborted
      // duplicate requests during React StrictMode effect replay.
      const controller = new AbortController();
      const requestTimeout = setTimeout(() => controller.abort(), 5000);
      try {
        const res = await fetch(WPT_WELCOME_ENDPOINT + "?" + new URLSearchParams({ path: pathname }), {
          credentials: "omit", cache: "no-store", redirect: "error", signal: controller.signal,
          headers: { Accept: "application/json", "X-Sharkania-Age-Declaration": "18" },
        });
        const data = res.ok ? await res.json() as { eligible?: unknown; serverNow?: unknown; expiresAt?: unknown } : null;
        const ttl = data && typeof data.serverNow === "number" && typeof data.expiresAt === "number" ? data.expiresAt - data.serverNow : 0;
        if (!active || current !== generation || document.visibilityState !== "visible") return;
        if (data?.eligible === true && Number.isFinite(ttl) && ttl > 0 && ttl <= 120000) {
          if (expiry !== undefined) clearTimeout(expiry);
          if (timer !== undefined) clearTimeout(timer);
          setLease({ scope, until: Date.now() + ttl });
          expiry = setTimeout(() => setLease(null), ttl);
          if (ttl > 5000) timer = setTimeout(() => { void refresh(); }, ttl - 5000);
        } else setLease(null);
      } catch { if (active) setLease(null); }
      finally { clearTimeout(requestTimeout); busy = false; if (active && generation !== current && document.visibilityState === "visible") void refresh(); }
    };
    const visibility = () => {
      if (document.visibilityState !== "visible") { generation++; setLease(null); if (timer !== undefined) clearTimeout(timer); if (expiry !== undefined) clearTimeout(expiry); }
      else { if (timer !== undefined) clearTimeout(timer); void refresh(); }
    };
    document.addEventListener("visibilitychange", visibility);
    void refresh();
    return () => { active = false; if (timer !== undefined) clearTimeout(timer); if (expiry !== undefined) clearTimeout(expiry); document.removeEventListener("visibilitychange", visibility); };
  }, [enabled, ageDeclared, pathname, scope]);
  return <Eligible.Provider value={enabled && ageDeclared && lease?.scope === scope && Date.now() < lease.until}>{children}</Eligible.Provider>;
}

export function WptWelcomeBanner({ format = "horizontal", className = "" }: { format?: WptWelcomeFormat; className?: string }) {
  const eligible = useContext(Eligible);
  if (!eligible) return null;
  const asset = WPT_WELCOME_ASSETS[format];
  return (
    <aside data-wpt-welcome-banner={format} aria-label="Publicidad WPT Global" className={`w-full min-w-0 mx-auto ${format === "horizontal" ? "max-w-[800px]" : "max-w-[260px]"} ${className}`}>
      <p className="mb-1.5 text-center text-[10px] font-semibold uppercase tracking-[.12em] text-sk-text-3">Publicidad · enlace de afiliado</p>
      <a href={WPT_WELCOME_HREF} target="_blank" rel="sponsored noopener noreferrer"
        aria-label="Consultar oferta de bienvenida y condiciones de WPT Global (abre una nueva pestaña)"
        className="block rounded-xl overflow-hidden transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-cyan-300">
        <img src={asset.src} width={asset.width} height={asset.height} referrerPolicy="no-referrer"
          alt="WPT Global: oferta de bienvenida. Consulta sus términos y condiciones."
          loading="lazy" decoding="async" fetchPriority="low" className="block w-full h-auto"/>
      </a>
    </aside>
  );
}

/** Own league information, replacing ONLY the reviewed horizontal header slot.
 * Reuse its fail-closed age, route, market and seasonal lease without changing
 * WPT eligibility, affiliate destination, or the vertical article placement. */
export function SharkaniaLeagueHeaderBanner() {
  const eligible = useContext(Eligible);
  if (!eligible) return null;
  return (
    <aside data-league-header-banner="horizontal" aria-label="Sharkania League" className="w-full min-w-0 mx-auto max-w-[800px]">
      <p className="mb-1.5 text-center text-[10px] font-semibold uppercase tracking-[.12em] text-sk-text-3">Sharkania League · +18</p>
      <Link to={LEAGUE_HEADER_HREF} aria-label="Consultar calendario y bases de Sharkania League"
        className="block rounded-xl overflow-hidden transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-cyan-300">
        <img src={LEAGUE_HEADER_ASSET.src} width={LEAGUE_HEADER_ASSET.width} height={LEAGUE_HEADER_ASSET.height}
          referrerPolicy="no-referrer" alt="Sharkania League, enero 2027: 9 fechas, Freezeout, Best 5. +18. Juega responsablemente."
          loading="lazy" decoding="async" fetchPriority="low" className="block w-full h-auto"/>
      </Link>
    </aside>
  );
}
