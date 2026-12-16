# SHARKANIA LEAGUE 2027 — public hub candidate
2026-12-16. Updated after owner clarification: reuse existing club, leagues,
tournaments, scoring system, Best 5 configuration and CSV upload workflow.
No separate scoring engine, database, new import interface, or admin panel.

## Link contract
The existing approved SHARKANIA club (ID 7b5e4040-53af-4885-bc76-4c0d77c15b92,
slug sharkania) must be the primary organizer. The monthly league name must
produce a slug beginning sharkania-league (e.g. Sharkania League Enero 2027),
start date in its original month of 2027, total dates and Best 5 configured in
the existing club-admin form. At the read-only preflight there were zero 2027
seasons for this club. Ambiguous or misconfigured seasons do not publish ranks.

## Candidate public route /sharkania-league
Read existing league/tournament/standing hooks and published result rows from
the same database. The official total_points is the source of truth, never
replaced by an alternate point table. The adapter sorts the recorded best five
individual finish positions solely for display, without attendance as a
tiebreak. It verifies the counted audit sum and number of unique published
results against existing standings. Exact ties affecting paid positions are
flagged pending sporting resolution, not silently assigned a winner. No
finalization/award claim is made in the candidate. The generic league detail
and its ELO/standings remain unchanged; the league-specific public page is
the intended source of the sporting tiebreak display.

The user reported all January ClubGG dates programmed; there is no fabricated
registration/result/player data. When no web season exists, show the regular
2027 calendar as planned (January announced in the app). Once web tournaments
are linked, show actual scheduled dates and published results. Original
season association survives reprogramming across months if the organizer
keeps league_id unchanged. Existing public tournament visibility rules are
preserved; incomplete calendars are labeled. The PNG brand asset was
converted to a smaller transparent WebP for front-end performance.

The page includes 2027 month selector, provisional standings, search,
pagination, expandable Best 5/descardes and rules. Navigation link is inside
the existing leagues directory, not global navigation. No new payment,
deposit, commercial slot or ELO feature. No production changes.
Noindex in SEOHead until production SEO/metadata and release approval; no
sitemap or middleware changes (separate SEO PR pending). Do not merge yet.
Before release, validate actual CSV scoring config, real existing season
read-only data and playoff finalization, plus candidate responsive preview,
server metadata, full build, existing regression, lint and route smoke tests.
Rollback: revert the candidate PR; no database state involved.

Test: node --test tests/sharkania-league-ranking-view.test.mjs (synthetic data).

## Blind structure — owner supplied screenshots
The public page shows exact ClubGG Hyper Turbo structure for levels 1–24, 7,000 starting chips (140 BB), 9 minutes per level and 5-minute breaks every 55 minutes. The first 24 levels are not a tournament time limit; further levels may occur. Added exact fixture test for the full 24-level table, including rounded antes 8/23/38.

## Bases deportivas y contacto — 16/12/2026
- Added the administration phone supplied by the owner and a link to the five-page review PDF at `/docs/sharkania-league/SHARKANIA_LEAGUE_2027_Bases.pdf` (Vite public assets).
- PDF consolidates approved sporting rules, tournament settings, levels 1–24, and the proposed monthly distribution percentages, expressly conditional on an admissible implementation; unresolved cases remain marked. The organizer opted not to run a pilot.
- ClubGG's published [media guideline](https://www.clubgg.com/media-guideline) expressly prohibits public promotion of payment methods and states its play-money disclaimer; [terms](https://www.clubgg.com/poker-terms-of-service), sections 7, 19–20, limit the platform to play money and describe official tournament ticket restoration efforts. No public payment-method advertisement or money-transfer workflow was added; commercial authorization remains unverified. The contact is for club administration / virtual chip inquiries only. No production changes.

Regenerate the PDF from the repository root with `python scripts/generate-sharkania-league-bases.py` (ReportLab and Pillow required; no new app dependency). This script reads the exact blind structure and existing escudo asset.

## Production release preflight — 16 Dec 2026
Owner authorized publishing the route after resolving the Best 5 setting in the existing admin. Production read-only preflight: January season belongs to the approved organizer, 9 planned dates, Best 5 persisted, 5 tournaments linked, no uploaded results or standings. Existing CSV importer explicitly accepts the points column and preserves the supplied points; no scoring system is linked, consistent with manual CSV scoring. Actual first live CSV/results remain untested pending the first tournament. No final playoff or awards claimed. The sole route-specific middleware addition gives the page its own title, description, share image, canonical and explicit server noindex (as already requested client-side); sitemap and other pages unchanged. Release may proceed only with fresh green CI, verified preview and canonical smoke test. Rollback via revert of this PR, without DB changes; no ELO or unrelated PR release.
