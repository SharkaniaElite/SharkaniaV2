import test from "node:test";
import assert from "node:assert/strict";
import { attendanceBonus, LUXOWIN_DECEMBER, withLuxowinBonus } from "../src/lib/luxowin-december-2026.ts";

const row = (total_points, tournaments_played) => ({ total_points, tournaments_played });

test("Luxowin December only: attendance is independent of points and Best 8", () => {
  for (let i = 0; i <= 7; i++) assert.equal(attendanceBonus(i), 0);
  assert.equal(attendanceBonus(8), 100);
  assert.equal(attendanceBonus(9), 200);
  const base = [row(200, 7), row(100, 8), row(0.25, 9)];
  assert.equal(withLuxowinBonus("another-league", base), base);
  assert.equal(withLuxowinBonus(undefined, base), base);
  for (let i = 0; i < 2; i++) {
    assert.deepEqual(withLuxowinBonus(LUXOWIN_DECEMBER, base), [row(200.25, 9), row(200, 8), row(200, 7)]);
  }
  assert.deepEqual(base[2], row(0.25, 9));
  assert.deepEqual(withLuxowinBonus(LUXOWIN_DECEMBER, [row(0, 8)]), [row(100, 8)]);
});

test("preserves existing tiebreak order for identical attendance", () => {
  const tied = [2, 5].map(best_position => ({ ...row(20, 9), best_position }));
  assert.deepEqual(withLuxowinBonus(LUXOWIN_DECEMBER, tied).map(r => r.best_position), [2, 5]);
});
