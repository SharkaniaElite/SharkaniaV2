import type { ReactNode } from "react";
import { OptimusSponsorBanner, useOptimusSponsorVisible } from "./optimus-sponsor-banner";

/** One responsive advertising row. The left slot must be supplied by the
 * reviewed commercial publisher; no direct affiliate URL or fallback here. */
export function SponsorHeader({ approvedLeft }: { approvedLeft?: ReactNode }) {
  const sponsorVisible = useOptimusSponsorVisible();
  if (!sponsorVisible) return null;
  return (
    <div aria-label="Patrocinadores" className="w-full shrink-0 bg-sk-bg-0 border-b border-sk-border-2">
      <style>{`
        .sharkania-sponsor-header > [data-wpt-header-slot]:not(:has([data-marketing-v2-banner-link])) { display: none; }
        .sharkania-sponsor-header > [data-wpt-header-slot] [data-marketing-v2-slot] { margin: 0; max-width: 100% !important; }
        @media (min-width: 768px) {
          .sharkania-sponsor-header:has(> [data-wpt-header-slot] [data-marketing-v2-banner-link]) {
            grid-template-columns: repeat(2, minmax(0, 1fr));
          }
        }
      `}</style>
      <div className="sharkania-sponsor-header mx-auto grid max-w-[1440px] grid-cols-1 items-start gap-3 px-3 py-3 sm:px-5 md:gap-4">
        <div data-wpt-header-slot className="min-w-0 w-full">{approvedLeft}</div>
        <OptimusSponsorBanner />
      </div>
    </div>
  );
}
