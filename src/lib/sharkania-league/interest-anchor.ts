/** The one deep link whose lazy route deliberately owns its initial scroll. */
export const LEAGUE_INTEREST_ID = "interes-enero";
export const LEAGUE_INTEREST_HASH = "#" + LEAGUE_INTEREST_ID;

export function isLeagueInterestDeepLink(pathname: string, hash: string): boolean {
  return (pathname === "/sharkania-league" || pathname === "/sharkania-league/") &&
    hash === LEAGUE_INTEREST_HASH;
}

type ScrollTarget = { scrollIntoView(options: ScrollIntoViewOptions): void };
type AnchorEnvironment = {
  target(): ScrollTarget | null;
  blocked(): boolean;
  requestFrame(callback: () => void): number;
  cancelFrame(id: number): void;
  observe(callback: () => void): () => void;
};

/**
 * Scroll exactly once, after the lazy section exists and the age modal has
 * released scrolling. Two animation frames let React and layout settle.
 * While waiting, observe relevant DOM changes rather than guessing a timeout.
 * Cancel all pending work on navigation/unmount, and never steal later scrolls.
 */
export function scheduleLeagueInterestScroll(env: AnchorEnvironment): () => void {
  let stopped = false;
  let frame: number | undefined;
  const schedule = () => {
    if (stopped || frame !== undefined || env.blocked() || !env.target()) return;
    frame = env.requestFrame(() => {
      frame = env.requestFrame(() => {
        frame = undefined;
        if (stopped || env.blocked()) return;
        const target = env.target();
        if (!target) return;
        stopped = true;
        unobserve();
        target.scrollIntoView({ block: "start", behavior: "auto" });
      });
    });
  };
  const unobserve = env.observe(schedule);
  schedule();
  return () => {
    stopped = true;
    unobserve();
    if (frame !== undefined) env.cancelFrame(frame);
  };
}
