# SHARKANIA LEAGUE 2027 — development milestone 1 (candidate)
Date: 2026-12-16. No production deployment or database mutation.

## Existing system / specific reason for isolation
On main 0c3945f384344d54039bcf77545858a6f01803c9, the existing league API
orders standings by total points, then number of tournaments, best position,
and final tables. The SHARKANIA LEAGUE rule instead counts only five results
and compares each individual result, with no attendance tiebreak.
The existing league form and database have best_dates_to_count already.
The production recalculate_league_standings routine references that field.
Main's client also derives finished status from the calendar end date, unlike
a SHARKANIA LEAGUE season with a rescheduled date in a later month.
Guarded league publication remains an unrelated gated release; do not turn it
on or use legacy mutations to implement this feature. See issue #98 and the
existing league-security PR chain.

## Stage 1 — pure rules engine
- Fixed 100-to-1 positional score table.
- Best 5 individual finishes per originally assigned season; no participation bonus.
- Sporting ties compare the actual finish positions in order, not display ID
  or attendance. Remaining prize-impacting ties require a free playoff;
  non-prize ties share rank. The engine does not resolve playoff results.
- Official results only, with at least five unique players and distinct,
  contiguous finishing positions. Nonofficial dates are counted as pending
  and contribute no score. Strict validation of ClubGG export format is
  required before integrating data. A legitimate equal-position export must
  be explicitly handled by reviewed sporting rules, not guessed.
- Returns each counted/discarded result and 20% rounded up by unique players.
- Stable display order within an exact tie is NOT an official tiebreak.
- Fixtures are synthetic; no API calls or ELO updates.

## Planned stage 2 — data/administration, separate review
Propose explicit season IDs and date numbers, actual schedule separate from
assigned season, official result revisions, an authenticated organizer-only
preview/import/publish workflow with idempotency, auditable corrections and
atomic write behavior. Verify ClubGG export shape and stable identity first.
Use existing players only through a verified mapping, never nickname alone.
Published public payload includes nickname, finish, points and status only.
Never expose private identity, accounts or admin details. Decide precise
authorization/RLS and migration rollback in future candidate with local test
database; no production schema or RLS change in this PR.
Do not call the legacy tournament/ELO writer. Keep payments, deposits, ELO,
commercial activation and monetary settlement outside this milestone.

## Planned stage 3 — public page
Proposed canonical route /sharkania-league, separate from existing generic
/leagues/:slug pages. Existing responsive dark/cyan design, logo, month
selector, next-date summary, calendar, ranking with counted/discarded dates,
point table and rules. Empty state before results; no fictional data.
January regular dates (owner reports programmed): 3, 4, 10, 11, 17, 18, 24,
25, 31 at 21:00 America/Santiago (start times must be verified during import).
A postponed date retains its original season and number, even in a later month.
Final standings only after all scheduled dates are officially resolved,
the 48-hour claim window has elapsed and required playoffs/claims are
resolved. Resolve cases where every playoff participant is absent and
multiple absent players cannot be ranked before implementing finalization.
Add route, navigation and sitemap only in separate reviewed slice; preserve
current URLs, existing advertising controls and SEO. No financial promises.

## Checks
Local focused tests: `node --test tests/sharkania-league-scoring.test.mjs`.
Full repository build/regression/lint remain to be checked with Node 22 CI.
No deployment, data imports, migration, new dependency, or feature flag.
Rollback of this isolated, not-wired candidate is simply rejecting/reverting
the PR; no production state to unwind.
