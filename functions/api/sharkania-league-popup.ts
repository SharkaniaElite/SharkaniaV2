import { isLeaguePopupMarket, LEAGUE_POPUP_ENDPOINT } from "../../src/lib/sharkania-league/popup-policy.ts";

/** Same-origin, non-identifying availability only. No cookies, IP storage,
 * third-party request, database access or partner marketing permission reuse. */
type Context = {request: Request & {cf?: {country?: unknown}}};
export function leaguePopupAvailability(request: Context["request"], now: number): Response {
  const url = new URL(request.url);
  const safe = request.method === "GET" && url.origin === "https://sharkania.com"
    && url.pathname === LEAGUE_POPUP_ENDPOINT && !url.search
    && (!request.headers.has("origin") || request.headers.get("origin") === url.origin)
    && (!request.headers.has("sec-fetch-site") || request.headers.get("sec-fetch-site") === "same-origin");
  const eligible = safe && isLeaguePopupMarket(request.cf?.country, now);
  return Response.json(eligible ? {eligible:true, serverNow:now} : {eligible:false}, {
    status: safe ? 200 : 404,
    headers: {"Cache-Control":"private, no-store, max-age=0","X-Robots-Tag":"noindex","X-Content-Type-Options":"nosniff"},
  });
}
export const onRequest = ({request}:Context): Response => leaguePopupAvailability(request, Date.now());
