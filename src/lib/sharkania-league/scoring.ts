// Isolated SHARKANIA LEAGUE 2027 rules. No persistence, ELO or legacy league mutations.
export const BEST_DATES = 5;

export type DateStatus = "scheduled" | "postponed" | "invalidated" | "official";
export interface OfficialFinish { playerId: string; position: number }
export interface SeasonDate {
  /** The originally assigned season, not the actual (possibly rescheduled) play date. */
  season: string;
  dateNumber: number;
  status: DateStatus;
  results: readonly OfficialFinish[];
}
export interface ScoredFinish { dateNumber: number; position: number; points: number }
export interface Standing {
  playerId: string;
  rank: number;
  points: number;
  counted: ScoredFinish[];
  discarded: ScoredFinish[];
  tiebreak: "none" | "shared" | "playoff_required";
}
export interface SeasonStandings {
  season: string;
  uniquePlayers: number;
  prizePlaces: number;
  officialDates: number;
  pendingDates: number;
  standings: Standing[];
}

const FIRST_TWENTY = [100,85,75,65,60,55,50,45,40,35,33,31,29,27,25,23,21,19,17,15] as const;
const TIERS = [[25,12],[30,10],[40,8],[50,6],[60,4],[75,3],[100,2]] as const;

export function pointsForPosition(position: number): number {
  if (!Number.isSafeInteger(position) || position < 1) throw new Error("Posición inválida");
  if (position <= 20) return FIRST_TWENTY[position - 1]!;
  for (const [limit, points] of TIERS) if (position <= limit) return points;
  return 1;
}

export function prizePlacesForPlayers(uniquePlayers: number): number {
  if (!Number.isSafeInteger(uniquePlayers) || uniquePlayers < 0) throw new Error("Cantidad de jugadores inválida");
  return Math.ceil(uniquePlayers / 5);
}

const compareFinishes = (a: ScoredFinish, b: ScoredFinish) =>
  b.points - a.points || a.position - b.position || a.dateNumber - b.dateNumber;

/** Positions, not amount of participation nor a player ID, decide sporting ties. */
function compareSporting(a: Standing, b: Standing): number {
  if (a.points !== b.points) return b.points - a.points;
  for (let i = 0; i < BEST_DATES; i++) {
    const ap = a.counted[i]?.position;
    const bp = b.counted[i]?.position;
    if (ap === bp) continue;
    if (ap === undefined) return 1;
    if (bp === undefined) return -1;
    return ap - bp;
  }
  return 0;
}

function assertSeasonKey(season: string): void {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(season)) throw new Error("Temporada inválida");
}

/** Derive a provisional ranking from authoritative, published results.
 * A playoff outcome is deliberately NOT guessed or finalized here.
 */
export function calculateSeasonStandings(season: string, dates: readonly SeasonDate[]): SeasonStandings {
  assertSeasonKey(season);
  const selected = dates.filter(date => date.season === season);
  const numbers = new Set<number>();
  const playerResults = new Map<string, ScoredFinish[]>();
  let officialDates = 0;

  for (const date of selected) {
    if (!Number.isSafeInteger(date.dateNumber) || date.dateNumber < 1 || numbers.has(date.dateNumber)) {
      throw new Error("Número de fecha duplicado o inválido");
    }
    numbers.add(date.dateNumber);
    if (!["scheduled","postponed","invalidated","official"].includes(date.status)) throw new Error("Estado de fecha inválido");
    if (date.status !== "official") continue;

    if (date.results.length < 5) throw new Error("Fecha oficial sin el mínimo de resultados");
    officialDates++;
    const players = new Set<string>();
    const positions = new Set<number>();
    for (const result of date.results) {
      if (typeof result.playerId !== "string" || !result.playerId.trim() || players.has(result.playerId)) {
        throw new Error("Jugador duplicado o inválido en la fecha");
      }
      if (!Number.isSafeInteger(result.position) || result.position < 1 ||
          result.position > date.results.length || positions.has(result.position)) {
        throw new Error("Posición duplicada o inválida en la fecha");
      }
      players.add(result.playerId);
      positions.add(result.position);
      const finishes = playerResults.get(result.playerId) ?? [];
      finishes.push({ dateNumber: date.dateNumber, position: result.position, points: pointsForPosition(result.position) });
      playerResults.set(result.playerId, finishes);
    }
  }

  const standings: Standing[] = [...playerResults.entries()].map(([playerId, finishes]) => {
    const sorted = [...finishes].sort(compareFinishes);
    const counted = sorted.slice(0, BEST_DATES);
    return { playerId, rank: 0, points: counted.reduce((sum, finish) => sum + finish.points, 0),
      counted, discarded: sorted.slice(BEST_DATES), tiebreak: "none" };
  });
  // Deterministic display order within a shared rank is not an official tiebreak.
  standings.sort((a, b) => compareSporting(a, b) || (a.playerId < b.playerId ? -1 : a.playerId > b.playerId ? 1 : 0));
  const prizePlaces = prizePlacesForPlayers(standings.length);
  for (let start = 0; start < standings.length;) {
    let end = start + 1;
    const first = standings[start]!;
    while (end < standings.length && compareSporting(first, standings[end]!) === 0) end++;
    const isTie = end - start > 1;
    for (let i = start; i < end; i++) {
      const standing = standings[i]!;
      standing.rank = start + 1;
      standing.tiebreak = !isTie ? "none" : start + 1 <= prizePlaces ? "playoff_required" : "shared";
    }
    start = end;
  }
  return { season, uniquePlayers: standings.length, prizePlaces, officialDates,
    pendingDates: selected.length - officialDates, standings };
}
