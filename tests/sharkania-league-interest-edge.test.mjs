import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import * as shared from "../supabase/functions/_shared/sharkania-league-interest.ts";

const source=readFileSync(new URL("../supabase/functions/sharkania-league-interest/index.ts",import.meta.url),"utf8")
  .replace(/^import .*;$/gm,"");
function fixture() {
  let handler, now=shared.CLOSES_AT-60000, count=19, verification={success:true,hostname:"sharkania.com",action:"league_interest"}, error=false, writes=0, verifyCalls=0;
  const env=new Map([["SUPABASE_URL","https://invalid.test"],["SUPABASE_SERVICE_ROLE_KEY","synthetic"],["SHARKANIA_INTEREST_ENABLED","true"],["SHARKANIA_INTEREST_TURNSTILE_SECRET","synthetic"]]);
  const rows=new Map(), used=new Set();
  const Deno={env:{get:k=>env.get(k)},serve:h=>{handler=h}};
  const createClient=()=>({from:table=>{
    assert.equal(table,"sharkania_league_interest");
    return {select:(field,opts)=>{
      assert.equal(field,"id"); assert.deepEqual(opts,{count:"exact",head:true});
      return {eq:(field,value)=>{assert.deepEqual([field,value],["season",shared.INTEREST_SEASON]); return {eq:async(f,v)=>{
        assert.deepEqual([f,v],["status","confirmed"]); return {count,error};}}}};
    },upsert:async(row,opts)=>{
      assert.deepEqual(opts,{onConflict:"season,phone",ignoreDuplicates:true}); writes++;
      assert.equal(row.status,"pending"); assert.equal(row.consent_version,shared.CONSENT_VERSION);
      if (!error && !rows.has(row.phone)) rows.set(row.phone,row);
      return {error};
    }};
  }});
  const fetchStub=async(url,opts)=>{
    assert.equal(url,"https://challenges.cloudflare.com/turnstile/v0/siteverify");
    assert.equal(opts.method,"POST"); verifyCalls++;
    const t=opts.body.get("response");
    if(used.has(t)) return Response.json({success:false,"error-codes":["timeout-or-duplicate"]});
    used.add(t); return Response.json(verification);
  };
  class FakeDate extends Date {static now(){return now;}}
  new Function("Deno","createClient","fetch","Date",...Object.keys(shared),stripTypeScriptTypes(source))(Deno,createClient,fetchStub,FakeDate,...Object.values(shared));
  const body={phone:"+19990000001",nickname:"synthetic",consent:true,consentVersion:shared.CONSENT_VERSION,token:"token-one"};
  const call=(method="POST",data=body,opts={})=>handler(new Request("https://invalid.test",{
    method,headers:{origin:opts.origin??"https://sharkania.com","content-type":opts.type??"application/json"},...(method==="POST"?{body:typeof data==="string"?data:JSON.stringify(data)}:{})
  }));
  return {call,body,env,rows,set count(v){count=v},set verification(v){verification=v},set now(v){now=v},set error(v){error=v},get writes(){return writes},get verifyCalls(){return verifyCalls}};
}
test("public endpoint refuses wrong origin, unsupported methods, disabled and closed submissions",async()=>{
  const f=fixture();
  assert.equal((await f.call("GET",null,{origin:"https://invalid.test"})).status,403);
  assert.equal((await f.call("PUT")).status,405);
  assert.equal((await f.call("OPTIONS")).status,204);
  f.env.set("SHARKANIA_INTEREST_ENABLED","false"); assert.equal((await f.call()).status,503);
  f.env.set("SHARKANIA_INTEREST_ENABLED","true"); f.now=shared.CLOSES_AT;
  assert.equal((await f.call()).status,410); assert.equal(f.writes,0);
});
test("read count is hidden below threshold, public response only carries count",async()=>{
  const f=fixture();
  assert.deepEqual(await (await f.call("GET")).json(),{count:null});
  f.count=20; assert.deepEqual(await (await f.call("GET")).json(),{count:20});
  f.count=19; assert.deepEqual(await (await f.call("GET")).json(),{count:null});
  f.error=true; assert.equal((await f.call("GET")).status,503);
});
test("submission rejects invalid body, missing consent, wrong host, action, failed/replayed challenge",async()=>{
  const f=fixture();
  assert.equal((await f.call("POST","{invalid")).status,400);
  assert.equal((await f.call("POST","x".repeat(4097))).status,413);
  assert.equal((await f.call("POST",{...f.body,consent:false})).status,400);
  assert.equal(f.verifyCalls,0);
  f.verification={success:true,hostname:"invalid.test",action:"league_interest"};
  assert.equal((await f.call()).status,400);
  f.verification={success:true,hostname:"sharkania.com",action:"wrong"};
  assert.equal((await f.call("POST",{...f.body,token:"token-two"})).status,400);
  f.verification={success:false}; assert.equal((await f.call("POST",{...f.body,token:"token-three"})).status,400);
  f.verification={success:true,hostname:"sharkania.com",action:"league_interest"};
  assert.equal((await f.call()).status,400); assert.equal(f.writes,0);
});
test("valid registration stays pending; differently formatted duplicate returns identical response",async()=>{
  const f=fixture();
  assert.deepEqual(await (await f.call()).json(),{accepted:true});
  assert.deepEqual(await (await f.call("POST",{...f.body,token:"token-two",phone:"+1 (999) 000-0001"})).json(),{accepted:true});
  assert.equal(f.rows.size,1); assert.equal(f.rows.get("+19990000001").status,"pending");
  f.error=true; assert.equal((await f.call("POST",{...f.body,token:"token-three"})).status,503);
});
