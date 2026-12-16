/** January prize examples; all amounts are expressed in USD cents. */
export const JANUARY_DATES = 9;
export const TOURNAMENT_BUY_IN_USD = 20;
export const MONTHLY_POOL_PER_ENTRY_USD = 4;
export const ADMIN_FEE_USD = 1;
export const TOTAL_BUY_IN_USD = TOURNAMENT_BUY_IN_USD + MONTHLY_POOL_PER_ENTRY_USD + ADMIN_FEE_USD;
export const EXAMPLE_FIELDS = [30, 50, 100] as const;
export function distributeMonthlyPool(poolCents: number, paid: number): number[] {
  if (!Number.isSafeInteger(poolCents) || poolCents < 0 || !Number.isSafeInteger(paid) || paid < 1 || paid > 200) throw new Error("invalid monthly distribution");
  const ratio = paid <= 6 ? .75 : paid <= 12 ? .76 : .77;
  const floor = Math.min(.085, 1.7 / paid);
  const weights = Array.from({ length: paid }, (_, i) => Math.max(ratio ** i, floor));
  const weightSum = weights.reduce((a,b)=>a+b,0);
  const allocations = weights.map((weight,i)=>{
    const raw = poolCents * (weight / weightSum);
    const cents = Math.floor(raw);
    return {i,cents,remainder:raw-cents};
  });
  const remainder = poolCents - allocations.reduce((sum,row)=>sum+row.cents,0);
  const ranked = [...allocations].sort((a,b)=>b.remainder-a.remainder || a.i-b.i);
  for (const row of ranked.slice(0,remainder)) row.cents++;
  return allocations.map(row=>row.cents);
}
export function monthlyScenario(players: number) {
  if (!Number.isSafeInteger(players) || players < 1 || players > 1000) throw new Error("invalid illustrative field");
  const entries = players * JANUARY_DATES;
  const poolCents = entries * MONTHLY_POOL_PER_ENTRY_USD * 100;
  const paid = Math.ceil(players / 5);
  return {players,entries,poolCents,paid,cents:distributeMonthlyPool(poolCents,paid)};
}
