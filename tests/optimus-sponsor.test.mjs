import assert from "node:assert/strict";
import { test } from "node:test";
import { isOptimusGeneralPage, isOptimusArticleEligible, OPTIMUS_BANNERS, optimusBannerHref } from "../src/lib/optimus-sponsor.ts";

test("public general placement covers main sections, education and details without catch-all", () => {
  for (const path of ["/", "/ranking", "/ranking/player-1", "/calendar", "/clubs", "/clubs/club-1", "/leagues", "/leagues/league-1", "/tournament/abcd", "/compare", "/shop", "/sistema-elo", "/tutorial-csv", "/tools", "/tools/arbol-de-decisiones", "/academia", "/academia/basico/lesson", "/glosario", "/glosario/gto", "/promociones", "/blog", "/noticias", "/tv", "/tv/hand-1", "/ranking/"]) {
    assert.equal(isOptimusGeneralPage(path), true, path);
  }
  for (const path of ["/login", "/register", "/welcome", "/admin", "/admin/club", "/dashboard", "/forgot-password", "/update-password", "/tools/replayer", "/tools/quiz", "/tools/calculadora-icm", "/terms", "/privacy", "/noticias/article", "/blog/article", "/sharkania-league", "/ignition", "/tutorial-ignition", "/promociones/coinpoker", "/other/slug", "/ranking//abc", "/ranking?foo=1"]) {
    assert.equal(isOptimusGeneralPage(path), false, path);
  }
});
test("articles require resolved public information, and skip dedicated partner content", () => {
  const standard = { ready: true, category: "Noticias", exclusive: false, tags: ["poker"] };
  assert.equal(isOptimusArticleEligible(standard), true);
  assert.equal(isOptimusArticleEligible({ ...standard, category: "Estrategia" }), true);
  assert.equal(isOptimusArticleEligible({ ...standard, ready: false }), false);
  assert.equal(isOptimusArticleEligible({ ...standard, exclusive: true }), false);
  assert.equal(isOptimusArticleEligible({ ...standard, category: "Promociones" }), false);
  assert.equal(isOptimusArticleEligible({ ...standard, tags: ["partner:ignition"] }), false);
});
test("assets retain actual size and UTM destination", () => {
  for (const [format, width, height] of [["horizontal", 1568, 404], ["vertical", 600, 1200]]) {
    const a = OPTIMUS_BANNERS[format]; assert.equal(a.width, width); assert.equal(a.height, height);
    assert.ok(a.src.endsWith("optimus_poker_banner_" + format + ".webp"));
    const href = new URL(optimusBannerHref(format)); assert.equal(href.origin, "https://optimuspoker.com");
    assert.equal(href.searchParams.get("utm_source"), "sharkania");
    assert.equal(href.searchParams.get("utm_medium"), "sponsor");
    assert.equal(href.searchParams.get("utm_campaign"), "collab");
    assert.equal(href.searchParams.get("utm_content"), "banner_" + format + "_web");
  }
});
