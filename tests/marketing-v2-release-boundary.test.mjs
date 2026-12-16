import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import ts from "typescript";
const path = "../functions/api/marketing-v2/[[path]].ts";
const js = ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), {compilerOptions:{target:ts.ScriptTarget.ES2023,module:ts.ModuleKind.ESNext}}).outputText;
const {handleMarketingV2Request:handle} = await import("data:text/javascript;base64,"+Buffer.from(js).toString("base64"));
const host = "https://sharkania.com", url = host+"/api/marketing-v2/admin/status";
const env = {MARKETING_V2_ADMIN_READ_ENABLED:"true", SUPABASE_URL:"https://nhpjzywfzljtlqaigzed.supabase.co", SUPABASE_ANON_KEY:"test-only"};
const auth = {authorization:"Bearer fake.jwt.signature"};
const request = (u=url, headers=auth, method="GET") => new Request(u,{headers,method});
function transport({role=true, secondRole=role, invalidCount=false, authOk=true, anonymous=false}={}) {
  let checks=0;
  const calls=[];
  const fetcher=async (u, init) => {
    calls.push({url:u,method:init.method??"GET"});
    assert.ok(u.startsWith(env.SUPABASE_URL+"/"));
    assert.equal(init.headers.authorization,auth.authorization);
    assert.equal(init.redirect,"error");
    if(u.endsWith("/auth/v1/user"))return Response.json({id:"00000000-0000-0000-0000-000000000001",is_anonymous:anonymous,user_metadata:{role:"super_admin"}},{status:authOk?200:401});
    if(u.endsWith("/rpc/is_super_admin"))return Response.json(++checks===1?role:secondRole);
    assert.equal(init.method,"HEAD");
    assert.equal(init.headers.prefer,"count=exact");
    assert.match(u,/\/rest\/v1\/marketing_campaigns\?select=id&status=eq\.(draft|paused|archived|approved)&limit=1$/);
    return new Response(null,{status:200,headers:{"content-range":invalidCount?"*/*":"0-0/3"}});
  };
  return {fetcher,calls};
}
test("release HTTP transport denies all public routes and preview hosts without network", async()=>{
  const never=()=>{assert.fail("network must not be called")};
  for(const [r,e] of [
    [request(),{}],[request(url,auth,"POST"),env],[request(url+"?country=CL"),env],
    [request("https://test.sharkaniav2.pages.dev/api/marketing-v2/admin/status"),env],
    [request("https://www.sharkania.com/api/marketing-v2/admin/status"),env],
    [request(host+"/api/marketing-v2/page"),env],[request(host+"/api/marketing-v2/creatives"),env],
    [request(host+"/api/marketing-v2/analytics"),env],[request(url,{...auth,origin:"https://evil.example"}),env],
    [request(url,{...auth,"sec-fetch-site":"cross-site"}),env],
  ]) {
    const res=await handle({request:r,env:e},never);
    assert.equal(res.status,404);assert.equal(res.headers.get("cache-control"),"private, no-store, max-age=0");
    assert.equal(res.headers.get("access-control-allow-origin"),null);
  }
});
test("release status rejects invalid auth, config, forged user role and anonymous session",async()=>{
  const never=()=>{assert.fail("network must not be called")};
  assert.equal((await handle({request:request(url,{}),env},never)).status,403);
  assert.equal((await handle({request:request(),env:{...env,SUPABASE_URL:"https://evil.example"}},never)).status,503);
  for(const o of [{role:false},{authOk:false},{anonymous:true}]){
    const t=transport(o);const r=await handle({request:request(),env},t.fetcher);
    assert.equal(r.status,403);assert.ok(t.calls.every(c=>!c.url.includes("marketing_campaigns")));
  }
});
test("real boundary contract returns only aggregate read-only counts and rechecks current role",async()=>{
  const t=transport();const r=await handle({request:request(),env},t.fetcher);
  assert.equal(r.status,200);
  assert.deepEqual(await r.json(),{mode:"read-only",publicTransport:"disabled",counts:{draft:3,paused:3,archived:3,approved:3}});
  assert.equal(t.calls.length,7);
  assert.equal(t.calls.at(-1).url,env.SUPABASE_URL+"/rest/v1/rpc/is_super_admin");
  assert.equal(r.headers.get("x-content-type-options"),"nosniff");
  for(const [o,code] of [[{secondRole:false},403],[{invalidCount:true},503]]){
    const f=transport(o);const rejected=await handle({request:request(),env},f.fetcher);
    assert.equal(rejected.status,code);assert.equal((await rejected.json()).counts,undefined);
  }
});
test("production admin integration explicitly opt-in and no automatic request",()=>{
  const source=readFileSync(new URL("../src/pages/super-admin.tsx",import.meta.url),"utf8");
  assert.ok(source.includes('import.meta.env.VITE_MARKETING_V2_ADMIN_READ === "true" && <MarketingV2ReleaseStatus />'));
  const component=readFileSync(new URL("../src/components/admin/marketing-v2-release-status.tsx",import.meta.url),"utf8");
  assert.ok(component.includes('onClick={() => void check()}'));
  assert.ok(component.includes('credentials: "omit"'));
});

test("public production entrypoint stays hard OFF even if invented browser/server flags are true",async()=>{
 const {onRequest}=await import("data:text/javascript;base64,"+Buffer.from(js).toString("base64"));
 const hostileEnv={...env,MARKETING_V2_PUBLIC_ENABLED:"true",MARKETING_V2_SURFACE_MODE:"v2"};
 const q="?path=%2Fpromociones&device=mobile";
 for(const p of ["/page"+q,"/asset/00000000-0000-4000-8000-000000004012"+q,"/page"+q+"&country=CL","/page"+q+"&path=%2F"]){
  const res=await onRequest({request:request(host+"/api/marketing-v2"+p),env:hostileEnv});
  assert.equal(res.status,404);assert.equal(res.headers.get("cache-control"),"private, no-store, max-age=0");
  assert.equal(res.headers.get("access-control-allow-origin"),null);assert.deepEqual(await res.json(),{error:"not_available"});
 }
});
test("isolated public seam rejects malformed requests and OFF before provider access",async()=>{
 const never=()=>{assert.fail("provider must not be called")};
 const runtime={mode:"isolated",enabled:()=>true,resolveSession:never,page:never,asset:never};
 const q="?path=%2Fpromociones&device=mobile",base=host+"/api/marketing-v2";
 for(const r of [request(base+"/page"+q+"&country=CL"),request(base+"/page"+q+"&device=desktop"),
   request(base+"/page?path=%2F..%2Fadmin&device=mobile"),request(base+"/asset/not-uuid"+q),
   request(base+"/page"+q,{}),request(base+"/page"+q,{...auth,origin:"https://evil.example"}),
   request(base+"/page"+q,auth,"POST"),request("https://preview.pages.dev/api/marketing-v2/page"+q)]){
  assert.equal((await handle({request:r,env},never,runtime)).status,404);
 }
 assert.equal((await handle({request:request(base+"/page"+q),env},never,{...runtime,enabled:()=>false})).status,404);
});
