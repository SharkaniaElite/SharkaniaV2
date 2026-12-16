import test from "node:test";
import assert from "node:assert/strict";
import { BLIND_LEVELS, BLIND_LEVEL_MINUTES, STARTING_STACK } from "../src/lib/sharkania-league/blind-structure.ts";
test("matches the 24 ClubGG Hyper Turbo levels and their exact antes", () => {
  assert.deepEqual(BLIND_LEVELS.map(([l])=>l),Array.from({length:24},(_,i)=>i+1));
  assert.deepEqual(BLIND_LEVELS.map(([,sb])=>sb),[25,50,75,100,125,150,200,250,300,400,500,750,1000,1500,2000,2500,3000,4000,5000,7500,10000,12500,15000,20000]);
  assert.deepEqual(BLIND_LEVELS.map(([,sb,bb])=>bb),BLIND_LEVELS.map(([,sb])=>2*sb));
  assert.deepEqual(BLIND_LEVELS.map(([,sb,bb,ante])=>ante),[8,15,23,30,38,45,60,75,90,120,150,225,300,450,600,750,900,1200,1500,2250,3000,3750,4500,6000]);
  assert.equal(BLIND_LEVEL_MINUTES,9);
  assert.equal(STARTING_STACK / BLIND_LEVELS[0][2],140);
});
