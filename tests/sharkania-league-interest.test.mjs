import test from "node:test";
import assert from "node:assert/strict";
import { monthlyScenario } from "../src/lib/sharkania-league/prize-simulation.ts";
import { visibleInterest, normalizePhone, parseInterest, CONSENT_VERSION } from "../supabase/functions/_shared/sharkania-league-interest.ts";
test("real confirmed counts remain hidden until 20",()=>{
  for (const n of [0,1,19,null,NaN,-1,19.99,"20"]) assert.equal(visibleInterest(n),null);
  assert.equal(visibleInterest(20),20); assert.equal(visibleInterest(50),50);
});
test("canonical international phone and explicit consent",()=>{
  assert.equal(normalizePhone("+56 9 1234-5678"),"+56912345678");
  assert.equal(normalizePhone("912345678"),null);
  assert.equal(normalizePhone("+00 1234567"),null);
  const body={phone:"+56 9 1234-5678",nickname:" demo ",token:"synthetic",consent:true,consentVersion:CONSENT_VERSION};
  assert.equal(parseInterest(body).nickname,"demo");
  assert.equal(parseInterest({...body,consent:false}),null);
  assert.equal(parseInterest({...body,token:""}),null);
  assert.equal(parseInterest({...body,nickname:"x\ny"}),null);
});
test("three illustrative fields use nine dates, 4 units per entry and top 20%",()=>{
  for(const [players,pool,paid] of [[30,108000,6],[50,180000,10],[100,360000,20]]) {
    const s=monthlyScenario(players);
    assert.equal(s.poolCents,pool); assert.equal(s.paid,paid);
    assert.equal(s.entries,players*9); assert.equal(s.cents.reduce((a,b)=>a+b,0),pool);
    assert.equal(s.cents.length,paid);
    assert.ok(s.cents.every((value,i)=>!i||value<=s.cents[i-1]));
  }
  assert.deepEqual(monthlyScenario(30).cents,[32400,20160,17640,15120,12600,10080]);
});
test("one, two, three positions follow the approved percentages",()=>{
  assert.deepEqual(monthlyScenario(1).cents,[3600]);
  assert.deepEqual(monthlyScenario(6).cents,[12960,8640]);
  assert.deepEqual(monthlyScenario(11).cents,[19800,11880,7920]);
});
