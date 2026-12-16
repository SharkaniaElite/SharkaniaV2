/** Illustrative virtual-unit scenarios only; not an actual or guaranteed prize pool. */
export const JANUARY_DATES = 9;
export const HYPOTHETICAL_MONTHLY_UNITS_PER_ENTRY = 4;
export const EXAMPLE_FIELDS = [30, 50, 100] as const;
export function monthlyScenario(players: number) {
  if (!Number.isSafeInteger(players) || players < 1 || players > 1000) throw new Error("invalid illustrative field");
  const entries = players * JANUARY_DATES;
  const poolCents = entries * HYPOTHETICAL_MONTHLY_UNITS_PER_ENTRY * 100;
  const paid = Math.ceil(players / 5);
  const cents = Array<number>(paid).fill(0);
  if (paid === 2) cents[1] = Math.round(poolCents * .4);
  if (paid === 3) {
    cents[1] = Math.round(poolCents * .3);
    cents[2] = Math.round(poolCents * .2);
  }
  if (paid >= 4) {
    const n = paid - 1;
    const weightSum = n * (n + 1) / 2;
    for (let i = 1; i < paid; i++) {
      cents[i] = Math.round(poolCents * .35 * (1 / n + (paid - i) / weightSum));
    }
  }
  cents[0] = poolCents - cents.slice(1).reduce((a, b) => a + b, 0);
  return { players, entries, poolCents, paid, cents };
}
