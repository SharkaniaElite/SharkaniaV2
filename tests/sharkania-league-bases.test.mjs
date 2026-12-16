import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("Sharkania League links the local review PDF and administration contact", () => {
  const page = readFileSync(new URL("../src/pages/sharkania-league.tsx", import.meta.url), "utf8");
  const pdfPath = "/docs/sharkania-league/SHARKANIA_LEAGUE_2027_Bases.pdf";
  assert.ok(page.includes('href="' + pdfPath + '"'));
  assert.ok(page.includes('href="tel:+56977910256"'));
  assert.ok(page.includes("Versión para revisión"));
  assert.ok(page.includes("sin valor monetario"));
  const pdf = readFileSync(new URL("../public" + pdfPath, import.meta.url));
  assert.equal(pdf.subarray(0, 5).toString(), "%PDF-");
  assert.ok(pdf.length > 10000);
});


test("Sharkania League publishes with its own server metadata but remains noindex during review", () => {
  const middleware = readFileSync(new URL("../functions/_middleware.ts", import.meta.url), "utf8");
  assert.match(middleware, /else if \(canonicalPath === "\/sharkania-league"\) \{\s*title = "Sharkania League 2027/);
  assert.match(middleware, /image = `\$\{SITE_URL\}\/images\/sharkania-league\/escudo\.webp`/);
  assert.match(middleware, /const routeNoIndex = canonicalPath === "\/sharkania-league" \|\|/);
  assert.match(middleware, /publicPreview \|\| routeNoIndex \|\| isPrivate/);
  assert.match(middleware, /if \(isPrivate \|\| routeNoIndex \|\|/);
  const page = readFileSync(new URL("../src/pages/sharkania-league.tsx", import.meta.url), "utf8");
  assert.match(page, /path="\/sharkania-league" noIndex/);
});
