import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = p => readFileSync(new URL("../" + p, import.meta.url), "utf8");
const home = read("src/pages/arena-home.tsx");
const css = read("src/pages/arena-home.css");
const api = read("src/lib/api/blog.ts");

test("home requests all non-promotional categories and caps the combined editorial feed at six", () => {
  assert.match(home, /const HOME_EDITORIAL_LIMIT = 6;/);
  assert.match(home, /getBlogPosts\(\{ excludeCategory: "Promociones", limit: HOME_EDITORIAL_LIMIT \}\)/);
  assert.match(home, /\.slice\(0, HOME_EDITORIAL_LIMIT\);/);
});

test("six editorial loading placeholders match the final card capacity", () => {
  assert.match(home, /Array\.from\(\{ length: HOME_EDITORIAL_LIMIT \}/);
  assert.match(home, /stories\.data\.map\(post=><EditorialCard post=\{post\} key=\{post\.id\}/);
});

test("editorial cards retain three desktop columns and a single column on mobile", () => {
  assert.match(css, /\.arena-story-grid\s*\{[^}]*grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(css, /@media \(max-width: 760px\)\s*\{[\s\S]*?\.arena-originals-card,\s*\.arena-story-grid,\s*\.arena-circuit-grid\s*\{\s*grid-template-columns:\s*1fr/);
});

test("existing review, chronological order and lazy loading are preserved", () => {
  assert.match(home, /promotions\.filter\(\(post\) => promotionIsReviewed\(post, today\)\)/);
  assert.match(home, /reviewBy >= today && \(!officialEnd \|\| officialEnd >= today\)/);
  assert.match(home, /\.sort\(\(a, b\) => new Date\(b\.published_at \|\| 0\)\.getTime\(\) - new Date\(a\.published_at \|\| 0\)\.getTime\(\)\)/);
  assert.match(home, /enabled:editorialVisible/);
  assert.match(home, /loading="lazy" decoding="async" width=\{640\} height=\{360\}/);
});


test("editorial query excludes only promotions, filters published posts before limit and retains the non-promotion null-date ordering", () => {
  assert.match(api, /\.eq\("published", true\)/);
  assert.match(api, /if \(excludeCategory\) query = query\.neq\("category", excludeCategory\);/);
  assert.ok(api.indexOf('query.neq("category", excludeCategory)') < api.indexOf("query.limit(limit)"));
  assert.match(api, /order\("published_at", \{ ascending: false, nullsFirst: category \|\| excludeCategory \? false : undefined \}\)/);
});
