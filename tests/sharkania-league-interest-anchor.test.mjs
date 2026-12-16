import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { LEAGUE_INTEREST_HASH, isLeagueInterestDeepLink, scheduleLeagueInterestScroll } from "../src/lib/sharkania-league/interest-anchor.ts";

function fakeEnvironment({ blocked = false, mounted = true } = {}) {
  let gate = blocked, exists = mounted, callback = null, nextId = 0;
  const frames = new Map(), scrolls = [];
  const target = { scrollIntoView: options => scrolls.push(options) };
  const env = {
    target: () => exists ? target : null,
    blocked: () => gate,
    requestFrame(fn) { const id = ++nextId; frames.set(id, fn); return id; },
    cancelFrame: id => frames.delete(id),
    observe(fn) { callback = fn; return () => { callback = null; }; }
  };
  const paint = () => {const batch=[...frames.values()]; frames.clear(); for(const fn of batch) fn();};
  return {env,paint,scrolls,frames,
    setGate(value) {gate=value;callback?.();},
    setMounted(value) {exists=value;callback?.();},
    mutate() {callback?.();},
    observed: () => callback !== null
  };
}

test("only league interest hash owns the global initial scroll", () => {
  assert.equal(LEAGUE_INTEREST_HASH, "#interes-enero");
  assert.equal(isLeagueInterestDeepLink("/sharkania-league", "#interes-enero"), true);
  assert.equal(isLeagueInterestDeepLink("/sharkania-league/", "#interes-enero"), true);
  for (const [path,hash] of [["/sharkania-league",""],["/sharkania-league","#clasificacion"],["/ranking","#interes-enero"]]) {
    assert.equal(isLeagueInterestDeepLink(path,hash),false);
  }
});
test("waits for lazy form mount, scrolls after two frames exactly once", () => {
  const f=fakeEnvironment({mounted:false});
  const cleanup=scheduleLeagueInterestScroll(f.env);
  f.paint(); assert.equal(f.scrolls.length,0);
  f.setMounted(true); f.paint(); assert.equal(f.scrolls.length,0);
  f.paint(); assert.deepEqual(f.scrolls,[{block:"start",behavior:"auto"}]);
  assert.equal(f.observed(),false);
  f.mutate(); f.paint(); f.paint(); assert.equal(f.scrolls.length,1);
  cleanup();
});
test("does not scroll while age verification is open; scrolls after it is dismissed", () => {
  const f=fakeEnvironment({blocked:true});
  const cleanup=scheduleLeagueInterestScroll(f.env);
  f.paint(); f.mutate(); f.paint(); assert.equal(f.scrolls.length,0);
  f.setGate(false); f.paint(); f.paint(); assert.equal(f.scrolls.length,1);
  cleanup();
});
test("handles a gate reopening between animation frames and navigation cancellation", () => {
  const f=fakeEnvironment();
  const cleanup=scheduleLeagueInterestScroll(f.env);
  f.paint(); f.setGate(true); f.paint(); assert.equal(f.scrolls.length,0);
  f.setGate(false); f.paint();
  cleanup(); f.paint(); f.mutate(); assert.equal(f.scrolls.length,0); assert.equal(f.frames.size,0);
});
test("page wires the one-time anchor and link without changing registration target", () => {
  const page=readFileSync(new URL("../src/pages/sharkania-league.tsx", import.meta.url),"utf8");
  const global=readFileSync(new URL("../src/components/layout/scroll-to-top.tsx", import.meta.url),"utf8");
  const interest=readFileSync(new URL("../src/components/sharkania-league/interest-section.tsx", import.meta.url),"utf8");
  assert.match(page,/to=\{LEAGUE_INTEREST_HASH\}/);
  assert.match(page,/if \(!isLeagueInterestDeepLink\(pathname, hash\)\) return/);
  assert.match(page,/age-verification-title/);
  assert.match(page,/\[pathname, hash, key\]/);
  assert.match(global,/if \(isLeagueInterestDeepLink\(pathname, window\.location\.hash\)\) return/);
  assert.match(interest,/id="interes-enero"/);
  assert.match(interest,/scroll-mt-28/);
});
