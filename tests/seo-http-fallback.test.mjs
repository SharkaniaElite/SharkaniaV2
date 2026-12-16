import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

// Node 22 resolves the extensionless TypeScript imports used by Pages Functions.
// No production traffic or credentials: intercept every fetch, with a fail-closed default.
const hook = registerHooks({
  resolve(specifier, context, nextResolve) {
    try {
      return nextResolve(specifier, context);
    } catch (error) {
      if (error.code !== "ERR_MODULE_NOT_FOUND" || !specifier.startsWith(".") || /\.[a-z]+$/i.test(specifier)) throw error;
      return nextResolve(specifier + ".ts", context);
    }
  },
});
const { onRequest } = await import("../functions/_middleware.ts");
hook.deregister();

function fixture(t, rows, {
  route, method = "GET", origin = "https://sharkania.com", key = "synthetic-key",
  upstreamStatus = 200, contentType = "text/html; charset=utf-8",
} = {}) {
  const calls = [];
  const captures = {};
  t.mock.method(globalThis, "fetch", async (input) => {
    const url = new URL(input);
    const ordinal = calls.push(url);
    if (url.origin !== "https://nhpjzywfzljtlqaigzed.supabase.co" || !url.pathname.startsWith("/rest/v1/")) {
      throw new Error("Unexpected network call: " + url.pathname);
    }
    if (ordinal > rows.length) throw new Error("Unexpected query");
    const row = rows[ordinal - 1];
    if (row === "throw") throw new Error("Simulated transport failure");
    if (row === "503") return new Response("Unavailable", { status: 503 });
    if (row === "invalid-json") return new Response("not json");
    if (row === "invalid-shape") return Response.json({ unexpected: true });
    return Response.json(row);
  });

  // Stub only Cloudflare HTMLRewriter. We assert the requested DOM mutations;
  // actual native rewriter and bundling are checked separately in preview/CI.
  const original = Object.getOwnPropertyDescriptor(globalThis, "HTMLRewriter");
  Object.defineProperty(globalThis, "HTMLRewriter", {
    configurable: true, writable: true,
    value: class {
      handlers = [];
      on(selector, handler) { this.handlers.push([selector, handler]); return this; }
      transform(response) {
        for (const [selector, handler] of this.handlers) {
          if (!["title", 'meta[name="robots"]', "#root", 'link[rel="canonical"]'].includes(selector)) continue;
          handler.element({
            setInnerContent(value) { captures[selector] = value; return this; },
            setAttribute(_key, value) { captures[selector] = value; return this; },
            prepend(value) { captures[selector] = value; return this; },
            append() { return this; },
          });
        }
        return response;
      }
    },
  });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "HTMLRewriter", original);
    else delete globalThis.HTMLRewriter;
  });

  return {
    calls, captures,
    response: onRequest({
      request: new Request(origin + route, { method }),
      env: { SUPABASE_ANON_KEY: key },
      next: async () => new Response(method === "HEAD" ? null : '<html><div id="root"></div></html>', {
        status: upstreamStatus, headers: { "content-type": contentType },
      }),
    }),
  };
}
const families = [
  { route: "/glosario/ejemplo", table: "glossary_terms", title: "Término", row: { term: "Término", short_definition: "Definición", full_definition: "Explicación" }, filters: { is_active: "eq.true" } },
  { route: "/ranking/ejemplo", table: "players", title: "Jugador", row: { nickname: "Jugador", elo_rating: 1250, total_tournaments: 20 }, filters: { is_demo: "eq.false" } },
  { route: "/leagues/ejemplo", table: "leagues", title: "Liga", row: { name: "Liga", description: "Descripción" }, filters: { is_demo: "eq.false" } },
  { route: "/clubs/ejemplo", table: "clubs", title: "Club", row: { name: "Club", description: "Descripción" }, filters: { is_approved: "eq.true" } },
  { route: "/noticias/ejemplo", table: "blog_posts", title: "Noticia", row: { title: "Noticia", slug: "ejemplo", excerpt: "Extracto", category: "noticias", body: [] }, filters: { published: "eq.true" } },
  { route: "/tournament/ejemplo", table: "tournaments", title: "Torneo", row: { slug: "ejemplo", name: "Torneo", description: "Descripción", start_datetime: "2026-12-15T21:00:00Z", status: "completed", results_uploaded: true }, filters: { is_demo: "eq.false" }, tournament: true },
];
function assertTemporary(response) {
  assert.equal(response.status, 503);
  assert.equal(response.headers.get("retry-after"), "300");
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("x-robots-tag"), null);
}

for (const family of families) {
  const { table, route, title, row, filters, tournament } = family;
  test(route + " valid public record: content, canonical and filters maintained", async (t) => {
    const { response, calls, captures } = fixture(t, [[row], [row]], { route: route + "?ref=example" });
    const r = await response;
    assert.equal(r.status, 200);
    assert.ok(captures["#root"].includes(title));
    assert.ok(captures.title.includes(title));
    assert.equal(captures['link[rel="canonical"]'], "https://sharkania.com" + route);
    assert.equal(captures['meta[name="robots"]'], "index, follow");
    assert.equal(calls.length, 2);
    for (const call of calls) {
      assert.equal(call.pathname, "/rest/v1/" + table);
      assert.equal(call.searchParams.get("slug"), "eq.ejemplo");
      for (const [key, value] of Object.entries(filters)) assert.equal(call.searchParams.get(key), value);
    }
  });
  test(route + " truly missing record: 404, not 503", async (t) => {
    const { response } = fixture(t, [[], []], { route });
    const r = await response;
    assert.equal(r.status, 404);
    assert.equal(r.headers.get("x-robots-tag"), "noindex");
  });
  for (const failure of ["503", "throw", "invalid-json", "invalid-shape"]) {
    test(route + " complete upstream failure " + failure, async (t) => {
      const { response } = fixture(t, [failure, failure], { route });
      assertTemporary(await response);
    });
  }
  test(route + " missing key does not return an indexable blank page", async (t) => {
    const { response, calls } = fixture(t, [], { route, key: "" });
    assertTemporary(await response);
    assert.equal(calls.length, 0);
  });
  for (const failure of ["503", [], "invalid-shape"]) {
    test(route + " failed HTML query with existing record: " + JSON.stringify(failure), async (t) => {
      const { response } = fixture(t, tournament ? [[row], failure] : [failure, [row]], { route });
      assertTemporary(await response);
    });
  }
  if (!tournament) {
    test(route + " failed metadata query with existing HTML", async (t) => {
      const { response } = fixture(t, [[row], "503"], { route });
      assertTemporary(await response);
    });
    test(route + " malformed metadata row with existing HTML", async (t) => {
      const { response } = fixture(t, [[row], [null]], { route });
      assertTemporary(await response);
    });
  }
  test(route + " HEAD sends status and retry policy without a body", async (t) => {
    const { response } = fixture(t, ["503", "503"], { route, method: "HEAD" });
    const r = await response;
    assertTemporary(r);
    assert.equal(await r.text(), "");
  });
}

test("legacy player URL redirects to canonical slug with query retained", async (t) => {
  const { response } = fixture(t, [[{ slug: "ejemplo" }]], { route: "/jugador/ejemplo?ref=example" });
  const r = await response;
  assert.equal(r.status, 301);
  assert.equal(r.headers.get("location"), "https://sharkania.com/ranking/ejemplo?ref=example");
});
test("legacy tournament UUID keeps its canonical redirect", async (t) => {
  const { response } = fixture(t, [[families[5].row]], { route: "/tournament/11111111-1111-1111-1111-111111111111" });
  const r = await response;
  assert.equal(r.status, 301);
  assert.equal(r.headers.get("location"), "https://sharkania.com/tournament/ejemplo");
});
test("archived tournament keeps 404 without a second query", async (t) => {
  const { response, calls } = fixture(t, [[{ ...families[5].row, results_uploaded: false, start_datetime: "2000-01-01T00:00:00Z" }]], { route: families[5].route });
  const r = await response;
  assert.equal(r.status, 404);
  assert.equal(r.headers.get("x-robots-tag"), "noindex");
  assert.equal(calls.length, 1);
});
test("upcoming tournament keeps noindex", async (t) => {
  const row = { ...families[5].row, results_uploaded: false, start_datetime: "2099-01-01T00:00:00Z" };
  const { response, captures } = fixture(t, [[row], [row]], { route: families[5].route });
  const r = await response;
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("x-robots-tag"), "noindex");
  assert.equal(captures['meta[name="robots"]'], "noindex, nofollow");
});
test("private dashboard stays noindex and never queries public records", async (t) => {
  const { response, calls, captures } = fixture(t, [], { route: "/dashboard/player" });
  const r = await response;
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("x-robots-tag"), "noindex");
  assert.equal(captures['meta[name="robots"]'], "noindex, nofollow");
  assert.equal(captures["#root"], undefined);
  assert.equal(calls.length, 0);
});
test("preview profile stays noindex via HTTP header", async (t) => {
  const row = families[1].row;
  const { response } = fixture(t, [[row], [row]], { route: families[1].route, origin: "https://preview.sharkaniav2.pages.dev" });
  const r = await response;
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("x-robots-tag"), "noindex");
});
test("non-HTML asset response is untouched", async (t) => {
  const { response, calls, captures } = fixture(t, [], { route: "/assets/app.js", contentType: "application/javascript" });
  const r = await response;
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("content-type"), "application/javascript");
  assert.equal(calls.length, 0);
  assert.deepEqual(captures, {});
});
test("static promotion route does not become a 503 when article fetch fails", async (t) => {
  const { response } = fixture(t, ["503"], { route: "/promociones/freeroll-diario" });
  assert.equal((await response).status, 200);
});
test("trailing slash and alternate article prefix preserve canonical category", async (t) => {
  const row = families[4].row;
  const { response, captures } = fixture(t, [[row], [row]], { route: "/blog/ejemplo/" });
  assert.equal((await response).status, 200);
  assert.equal(captures['link[rel="canonical"]'], "https://sharkania.com/noticias/ejemplo");
});
