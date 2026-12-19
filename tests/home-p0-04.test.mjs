import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import ts from "typescript";
import * as homeContent from "../src/lib/home-content.ts";
import * as editorial from "../src/lib/editorial-routing.ts";

const require = createRequire(import.meta.url);
const compiled = ts.transpileModule(readFileSync("src/pages/arena-home.tsx", "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
}).outputText;

// Load the actual boundary and policy, not a permissive stub.
function loadTs(path, dependencies = {}) {
  const code = ts.transpileModule(readFileSync(path, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const module = { exports: {} };
  runInNewContext(code, { module, exports: module.exports, require: name => Object.hasOwn(dependencies, name) ? dependencies[name] : require(name) });
  return module.exports;
}
const surfacePolicy = loadTs("src/lib/marketing-v2/surface-policy.ts");
const releaseBoundary = loadTs("src/components/marketing/marketing-v2-release-boundary.tsx", { "../../lib/marketing-v2/surface-policy": surfacePolicy });

const previewCore = loadTs("src/lib/marketing-v2/core.ts");
const visibilitySensor = loadTs("src/lib/marketing-v2/analytics-visibility.ts");
const guestNotice = loadTs("src/lib/marketing-v2/guest-measurement-notice.ts");
const publicPreview = loadTs("src/components/marketing/marketing-v2-page-preview.tsx", {"../../lib/marketing-v2/core":previewCore,"../../lib/marketing-v2/surface-policy":surfacePolicy,"../../lib/marketing-v2/analytics-visibility":visibilitySensor,"../../lib/marketing-v2/guest-measurement-notice":guestNotice});

function renderHome(responses = {}, now = "2026-11-22T12:00:00Z", postsByCategory = {}, configuredMode = undefined) {
  const exports = {};
  const queries = new Map();
  const newsOptions = [];
  function stubImport(name) {
    switch (name) {
      case "@tanstack/react-query":
        return { useQuery: (query) => {
          const key = query.queryKey.at(-1);
          queries.set(key, query);
          return responses[key] ?? { isPending: true };
        }};
      case "../components/marketing/marketing-v2-release-boundary": return releaseBoundary;
      case "../components/marketing/marketing-v2-page-preview": return publicPreview;
      case "../components/layout/page-shell":
        return { PageShell: ({ children }) => createElement("main", null, children) };
      case "../components/marketing/verified-banner-strip":
        return { VerifiedSecondaryBannerStrip: () => createElement("aside", { "aria-label": "Publicidad secundaria" }) };
      case "../components/seo/seo-head":
        return { SEOHead: ({ title, description }) => createElement("meta", { name: title, content: description }) };
      case "../lib/api/players":
        return { getPlayers: async () => ({ data: [], count: 0 }) };
      case "../lib/api/tournaments":
        return { getUpcomingTournaments: async () => [] };
      case "../lib/api/blog":
        return { getBlogPosts: async (options) => {
          newsOptions.push(options);
          const candidates = options.category ? (postsByCategory[options.category] ?? []) : Object.values(postsByCategory).flat();
          return candidates.filter(post => post.category !== options.excludeCategory && post.published !== false)
            .sort((a,b) => Date.parse(b.published_at) - Date.parse(a.published_at))
            .slice(0, options.limit);
        } };
      case "../lib/home-content": return homeContent;
      case "../lib/editorial-routing": return editorial;
      case "../lib/arena-preview": return { isArenaPreviewHost: () => false };
      case "./arena-home.css": return {};
      default: return require(name);
    }
  }
  class FixtureDate extends Date { static now() { return Date.parse(now); } }
  runInNewContext(compiled, { exports, require: stubImport, IntersectionObserver: class {}, Date: FixtureDate });
  const html = renderToStaticMarkup(createElement(MemoryRouter, null, createElement(releaseBoundary.MarketingV2ReleaseBoundary, { configuredMode }, createElement(exports.ArenaHomePage))));
  return { html, queries, newsOptions: () => JSON.parse(JSON.stringify(newsOptions)) };
}

test("home renders the approved order, destinations and editorial status", () => {
  const { html } = renderHome();
  assert.deepEqual([...html.matchAll(/<h1[^>]*>(.*?)<\/h1>/g)].map(( [, h1]) => h1.replace(/<[^>]+>/g, "")),
    ["Entiende el póker. Analiza tus decisiones."]);
  const sections = [
    'id="arena-hero-title"', 'id="home-pillars-title"', 'id="home-originals-title"',
    'id="home-study-title"', 'id="home-arena-title"', 'aria-label="Publicidad secundaria"',
    'id="home-news-title"', 'id="home-close-title"',
  ];
  const positions = sections.map((marker) => html.indexOf(marker));
  assert.ok(positions.every((position, index) => position > (positions[index - 1] ?? -1)));
  const destinations = (section) => [...section.matchAll(/href="([^"]+)"/g)].map(([, href]) => href);
  assert.deepEqual(destinations(html.slice(positions[1], positions[2])), ["/academia", "/tv", "/tools", "/ranking"]);
  assert.deepEqual(destinations(html.slice(positions[3], positions[4])), ["/academia", "/blog", "/tools", "/glosario"]);
  assert.deepEqual(destinations(html.slice(positions[2], positions[3])), ["/tv"]);
  assert.match(html, /Primer episodio disponible/);
  assert.doesNotMatch(html, /<iframe|<video|rumble\.com/);
  assert.deepEqual(destinations(html.slice(positions[7])), ["/register"]);
  assert.ok(html.includes(homeContent.HOME_DESCRIPTION));
});

test("home defers queries and requests all non-promotional categories plus promotions separately", async () => {
  const { queries, newsOptions } = renderHome();
  assert.equal(queries.size, 3);
  for (const query of queries.values()) {
    assert.equal(query.enabled, false);
    assert.ok(query.staleTime >= 180_000);
  }
  await queries.get("news").queryFn();
  assert.deepEqual(newsOptions(), [{ excludeCategory: "Promociones", limit: 6 }, { category: "Promociones", limit: 20 }]);
});

test("home includes verified WPT promo first but excludes unverified and expired promos", async () => {
  const posts = {
    Noticias: [
      { id: "news-1", slug: "recent-news", category: "Noticias", title: "Noticia reciente", published_at: "2026-11-22T12:00:00Z" },
      { id: "news-2", slug: "older-news", category: "Noticias", title: "Noticia anterior", published_at: "2026-11-21T12:00:00Z" },
    ],
    Promociones: [
      { id: "promo-unverified", slug: "unverified", category: "Promociones", title: "Sin revisión", published_at: "2026-11-23T13:00:00Z", tags: [] },
      { id: "promo-wpt", slug: "wpt-global-winter-wonderland-2026", category: "Promociones", title: "WPT Winter Wonderland", published_at: "2026-11-23T08:44:00Z",
        tags: ["verified-on:2026-11-23", "review-by:2026-11-29", "starts-on:2026-11-24", "official-end:2027-01-09"] },
      { id: "promo-expired", slug: "expired", category: "Promociones", title: "Caducada", published_at: "2026-11-23T07:00:00Z",
        tags: ["verified-on:2026-11-01", "review-by:2026-11-22", "official-end:2026-11-22"] },
    ],
  };
  const current = renderHome({}, "2026-11-23T12:00:00Z", posts);
  const featured = await current.queries.get("news").queryFn();
  assert.deepEqual(JSON.parse(JSON.stringify(featured.map((p) => p.slug))), ["wpt-global-winter-wonderland-2026", "recent-news", "older-news"]);
  const afterReview = renderHome({}, "2026-11-30T12:00:00Z", posts);
  const expired = await afterReview.queries.get("news").queryFn();
  assert.deepEqual(JSON.parse(JSON.stringify(expired.map((p) => p.slug))), ["recent-news", "older-news"]);
});

test("home selects six newest eligible posts and renders six cards and loading placeholders", async () => {
  const news = Array.from({ length: 7 }, (_, i) => ({
    id: "fixture-" + (i + 1), slug: "fixture-news-" + (i + 1), category: "Noticias",
    title: "Noticia QA " + (i + 1), published_at: new Date(Date.UTC(2026, 10, 22 - i, 12)).toISOString(),
  }));
  const promo = {
    id: "fixture-promo", slug: "fixture-promo", category: "Promociones", title: "Promoción QA",
    published_at: "2026-11-23T12:00:00Z",
    tags: ["verified-on:2026-11-23", "review-by:2026-11-30", "official-end:2026-12-01"],
  };
  const unreviewed = { ...promo, id: "fixture-unreviewed", slug: "fixture-unreviewed", tags: [] };
  const fixture = renderHome({}, "2026-11-23T13:00:00Z", { Noticias: news, Promociones: [unreviewed, promo] });
  const posts = await fixture.queries.get("news").queryFn();
  assert.deepEqual(JSON.parse(JSON.stringify(posts.map(p => p.slug))), ["fixture-promo", ...news.slice(0, 5).map(p => p.slug)]);
  assert.equal((fixture.html.match(/class="arena-story-skeleton"/g) || []).length, 6);
  const html = renderHome({ news: { data: posts } }, "2026-11-23T13:00:00Z").html;
  assert.equal((html.match(/class="arena-story"/g) || []).length, 6);
  assert.doesNotMatch(html, /fixture-unreviewed|fixture-news-6|fixture-news-7/);
});

test("home preserves DEMO and detail links with data and useful fallback links on error", () => {
  const data = renderHome({
    "elo-top-3": { data: { count: 1, data: [{ id: "fixture", slug: "qa-player", nickname: "[DEMO] QA", elo_rating: 1450 }] } },
    "upcoming-events": { data: [{ id: "fixture", slug: "qa-event", name: "Torneo QA", start_datetime: "2026-11-30T23:00:00Z", status: "scheduled" }] },
    news: { data: [{ id: "fixture", slug: "qa-news", category: "Noticias", title: "Noticia QA" }] },
  }).html;
  assert.match(data, /href="\/ranking\/qa-player"/);
  assert.match(data, /Registro demo/);
  assert.match(data, /1\.450/);
  assert.match(data, /href="\/tournament\/qa-event"/);
  assert.match(data, /08:00 p\. m\./);
  assert.match(data, /href="\/noticias\/qa-news"/);
  const fallback = renderHome({
    "elo-top-3": { isError: true },
    "upcoming-events": { isError: true },
    news: { isError: true },
  }).html;
  assert.match(fallback, /No fue posible cargar la clasificación/);
  assert.match(fallback, /No pudimos consultar la agenda/);
  assert.match(fallback, /No fue posible cargar las publicaciones/);
  for (const route of ["/ranking", "/calendar", "/noticias"]) assert.ok(fallback.includes(`href="${route}"`));
});

test("home shows explicit empty states", () => {
  const empty = renderHome({
    "elo-top-3": { data: { count: 0, data: [] } },
    "upcoming-events": { data: [] },
    news: { data: [] },
  }).html;
  assert.match(empty, /Todavía no hay posiciones disponibles/);
  assert.match(empty, /No hay próximos eventos publicados/);
  assert.match(empty, /Pronto habrá nuevas publicaciones/);
});


test("the existing Arena league notice expires at the original cutoff", () => {
  const before = renderHome({}, "2026-11-27T02:59:59Z").html;
  assert.match(before, /id="home-featured-league-title"/);
  assert.ok(before.indexOf('id="home-featured-league-title"') < before.indexOf('aria-label="Publicidad secundaria"'));
  assert.doesNotMatch(renderHome({}, "2026-11-27T03:00:00Z").html, /id="home-featured-league-title"/);
});

test("home OFF and unsupported V2 suppress the actual secondary ad mount while retaining editorial content", () => {
  for (const mode of ["off", "v2", "invalid"]) {
    const { html } = renderHome({}, "2026-11-22T12:00:00Z", {}, mode);
    assert.doesNotMatch(html, /aria-label="Publicidad secundaria"/);
    for (const id of ["arena-hero-title", "home-pillars-title", "home-news-title", "home-close-title"]) assert.ok(html.includes('id="' + id + '"'));
  }
});


test("home includes strategy, mental game, ICM, new categories and news by actual recency, with canonical links and no drafts", async () => {
  const make = (category, slug, published_at, published = true) => ({ id: slug, slug, category, published_at, published, title: slug });
  const data = {
    "ICM & Torneos": [make("ICM & Torneos", "freezeout-vs-reentry", "2026-12-19T12:25:01Z")],
    "GTO & Teoría": [make("GTO & Teoría", "gto", "2026-12-18T12:00:00Z")],
    "Mental Game": [make("Mental Game", "mental", "2026-12-17T12:00:00Z")],
    Estrategia: [make("Estrategia", "strategy", "2026-12-16T12:00:00Z"), make("Estrategia", "draft", "2026-12-19T13:00:00Z", false)],
    "Nueva categoría": [make("Nueva categoría", "new-category", "2026-12-15T12:00:00Z")],
    Noticias: [make("Noticias", "recent-news", "2026-12-14T12:00:00Z"), make("Noticias", "older-news", "2026-12-13T12:00:00Z")],
    Promociones: [make("Promociones", "unreviewed", "2026-12-19T13:00:00Z")],
  };
  const fixture = renderHome({}, "2026-12-19T14:00:00Z", data);
  const posts = await fixture.queries.get("news").queryFn();
  assert.deepEqual(JSON.parse(JSON.stringify(posts.map(p => p.slug))), ["freezeout-vs-reentry", "gto", "mental", "strategy", "new-category", "recent-news"]);
  const html = renderHome({ news: { data: posts } }).html;
  assert.match(html, /href="\/blog\/freezeout-vs-reentry"/);
  assert.match(html, /href="\/blog\/new-category"/);
  assert.match(html, /href="\/noticias\/recent-news"/);
  assert.match(html, /Leer artículo/);
  assert.match(html, /Leer noticia/);
  assert.doesNotMatch(html, /href="\/(?:blog|noticias|promociones)\/(?:draft|unreviewed|older-news)"/);
  assert.equal((html.match(/class="arena-story"/g) || []).length, 6);
});
