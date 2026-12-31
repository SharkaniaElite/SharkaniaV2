export const LUXOWIN_DECEMBER = "64b798da-b257-45d9-8b54-6553e6f6b4be";

export function attendanceBonus(played: number) {
  return played === 9 ? 200 : played === 8 ? 100 : 0;
}

// Input is the unmodified Best 8 ranking, already ordered by all tiebreakers.
export function withLuxowinBonus<T extends { total_points: number; tournaments_played: number }>(
  leagueId: string | undefined, rows: T[]
): T[] {
  if (leagueId !== LUXOWIN_DECEMBER) return rows;
  return rows.map(row => ({
    ...row,
    total_points: Number(row.total_points) + attendanceBonus(row.tournaments_played),
  })).sort((a, b) => b.total_points - a.total_points || b.tournaments_played - a.tournaments_played);
}
