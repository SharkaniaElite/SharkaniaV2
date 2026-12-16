import test from "node:test";
import assert from "node:assert/strict";
import { monthlyScenario, distributeMonthlyPool, TOTAL_BUY_IN_USD, TOURNAMENT_BUY_IN_USD, MONTHLY_POOL_PER_ENTRY_USD, ADMIN_FEE_USD } from "../src/lib/sharkania-league/prize-simulation.ts";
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
  assert.equal(parseInterest({...body,consentVersion:"jan-2027-reminder-v1"}),null);
  assert.equal(CONSENT_VERSION,"league-reminders-v1");
  assert.equal(parseInterest({...body,token:""}),null);
  assert.equal(parseInterest({...body,nickname:"x\ny"}),null);
});
test("confirmed buy-in is USD 25 with exact USD 20 / 4 / 1 split",()=>{
  assert.equal(TOTAL_BUY_IN_USD,25);
  assert.deepEqual([TOURNAMENT_BUY_IN_USD,MONTHLY_POOL_PER_ENTRY_USD,ADMIN_FEE_USD],[20,4,1]);
});
test("three illustrative fields use nine dates, USD 4 per entry and top 20%",()=>{
  for(const [players,pool,paid,ratio] of [[30,108000,6,.75],[50,180000,10,.76],[100,360000,20,.77]]) {
    const s=monthlyScenario(players);
    assert.equal(s.poolCents,pool); assert.equal(s.paid,paid);
    assert.equal(s.entries,players*9); assert.equal(s.cents.reduce((a,b)=>a+b,0),pool);
    assert.equal(s.cents.length,paid);
    assert.ok(s.cents.every((value,i)=>!i||value<=s.cents[i-1]));
    assert.ok(Math.abs(s.cents[1]/s.cents[0]-ratio)<.001);
  }
});
test("tournament-style weights cover 1–200 paid ranks exactly and monotonically",()=>{
  for(let n=1;n<=1000;n++){
    const result=monthlyScenario(n);
    assert.equal(result.cents.reduce((a,b)=>a+b,0),result.poolCents);
    assert.equal(result.cents.length,Math.ceil(n/5));
    assert.ok(result.cents.every((v,i)=>v>=0&&(!i||v<=result.cents[i-1])));
  }
  assert.deepEqual(distributeMonthlyPool(10000,1),[10000]);
  assert.deepEqual(distributeMonthlyPool(10000,2),[5714,4286]);
  assert.deepEqual(distributeMonthlyPool(10000,3),[4324,3243,2433]);
});
