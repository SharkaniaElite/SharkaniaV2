import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("Sharkania League links the local PDF, explicit participation steps and contact", () => {
  const page = readFileSync(new URL("../src/pages/sharkania-league.tsx", import.meta.url), "utf8");
  const pdfPath = "/docs/sharkania-league/SHARKANIA_LEAGUE_2027_Bases.pdf";
  assert.ok(page.includes('href="' + pdfPath + '?v=65e3e846"'));
  assert.ok(page.includes('href="https://wa.me/56977910256"'));
  assert.ok(page.includes('href="https://clubgg.app.link/p8xEUcC2U8b"'));
  assert.ok(page.includes("802592"));
  assert.ok(page.indexOf('id="como-participar"') < page.indexOf('<InterestSection/>'));
  assert.ok(page.indexOf('id="reglamento"') < page.indexOf('id="clasificacion"'));
  assert.ok(page.indexOf('<PrizeExamples/>') > page.indexOf('id="estructura-ciegas"'));
  assert.ok(!page.includes("Hyper Turbo"));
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

