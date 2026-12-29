import { useSyncExternalStore } from "react";
import { OPTIMUS_BANNERS, optimusBannerHref, type OptimusBannerFormat } from "../../lib/optimus-sponsor";
const DESKTOP_ARTICLE = "(min-width: 1024px)";
const subscribeViewport = (onChange: () => void) => {
  const query = window.matchMedia(DESKTOP_ARTICLE);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
};
const getDesktop = () => window.matchMedia(DESKTOP_ARTICLE).matches;
const serverFalse = () => false;
export function useOptimusArticleDesktop() {
  return useSyncExternalStore(subscribeViewport, getDesktop, serverFalse);
}

const subscribeAge = (onChange: () => void) => {
  window.addEventListener("sharkania-age-declared", onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener("sharkania-age-declared", onChange);
    window.removeEventListener("storage", onChange);
  };
};
const getAgeDeclared = () => {
  try { return window.localStorage.getItem("sharkania_age_verified") === "true"; }
  catch { return false; }
};

export function useOptimusSponsorVisible() {
  const ageDeclared = useSyncExternalStore(subscribeAge, getAgeDeclared, serverFalse);
  return import.meta.env.VITE_MARKETING_V2_SURFACE_MODE === "v2" && ageDeclared;
}

/** Official educational league sponsorship, independent of Marketing V2 operator
 * campaign selection. Keep the global OFF behavior and age declaration intact. */
export function OptimusSponsorBanner({ format = "horizontal", className = "" }: {
  format?: OptimusBannerFormat; className?: string;
}) {
  const visible = useOptimusSponsorVisible();
  if (!visible) return null;
  const asset = OPTIMUS_BANNERS[format];
  return (
    <aside data-optimus-sponsor-banner={format} aria-label="Sponsor oficial de Sharkania League"
      className={`w-full min-w-0 mx-auto ${format === "horizontal" ? "max-w-[800px]" : "max-w-[260px]"} ${className}`}>
      <p className="mb-1.5 text-center text-[10px] font-semibold uppercase tracking-[.12em] text-sk-text-3">
        Sponsor de Sharkania League
      </p>
      <a href={optimusBannerHref(format)} target="_blank" rel="sponsored noopener noreferrer"
        aria-label="Conocer OptimusPoker, sponsor de Sharkania League (abre una nueva pestaña)"
        className="block rounded-xl overflow-hidden transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-cyan-300">
        <img src={asset.src} width={asset.width} height={asset.height}
          alt="OptimusPoker: plataforma de estudio con solver GTO y entrenamiento con IA"
          loading="lazy" decoding="async" fetchPriority="low" className="block w-full h-auto"/>
      </a>
    </aside>
  );
}
