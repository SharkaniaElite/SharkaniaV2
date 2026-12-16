import assert from "node:assert/strict";
import {test} from "node:test";
import {readFileSync} from "node:fs";
import ts from "typescript";
const read=path=>readFileSync(new URL("../"+path,import.meta.url),"utf8");
const m={exports:{}};
new Function("module","exports",ts.transpileModule(read("src/lib/marketing-v2/consent-client.ts"),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText)(m,m.exports);
const {createConsentClient,noticeDigest,CONSENT_NOTICES}=m.exports;
test("B06 actual consent client sends only explicit scoped RPC, exact notice and one prepared purpose",async()=>{
 const calls=[],purpose="commercial_display",nonce="00000000-0000-4000-8000-000000000001",digest=await noticeDigest(purpose),signal=new AbortController().signal;
 let wrong=false;
 const client=createConsentClient("https://qa.supabase.co","public-key","a.b.c",async request=>{
  calls.push({path:new URL(request.url).pathname,body:await request.json(),auth:request.headers.get("authorization")});
  const response=calls.at(-1).path.endsWith("prepare_consent")?{version:CONSENT_NOTICES[purpose].version,noticeSha256:wrong?"0".repeat(64):digest,prepareNonce:nonce}:calls.at(-1).path.endsWith("grant_consent")?nonce:true;
  return Response.json(response);
 });
 assert.equal(calls.length,0);
 const p=await client.prepare(purpose,signal);assert.ok(p);
 assert.equal(await client.grant("commercial_measurement",p,signal),false);assert.equal(calls.length,1);
 assert.equal(await client.grant(purpose,{...p,deadline:0},signal),false);assert.equal(calls.length,1);
 assert.equal(await client.grant(purpose,p,signal),true);
 assert.deepEqual(calls[1].body,{p_purpose:purpose,p_version:CONSENT_NOTICES[purpose].version,p_notice_sha256:digest,p_expected:nonce});
 assert.equal(await client.withdraw("commercial_measurement",signal),true);
 assert.deepEqual(calls[2].body,{p_purpose:"commercial_measurement"});
 assert.ok(calls.every(c=>c.auth==="Bearer a.b.c"));
 wrong=true;assert.equal(await client.prepare(purpose,signal),null);
 assert.equal(await createConsentClient("https://evil.example","public-key","a.b.c",()=>{throw Error("unexpected network");}).prepare(purpose,signal),null);
});
test("B06 privacy consent panel is opt-in, separate from commercial mode; no automatic prepare or grant",()=>{
 const privacy=read("src/pages/privacy.tsx"),ui=read("src/components/marketing/marketing-v2-consent-panel.tsx");
 assert.match(privacy,/VITE_MARKETING_V2_PUBLIC_TRANSPORT === "true"/);
 assert.match(privacy,/window.location.origin === "https:\/\/sharkania.com"/);
 assert.match(ui,/onClick=\{\(\)=>void run\("prepare"\)\}/);
 assert.match(ui,/onClick=\{\(\)=>void run\("grant"\)\}/);
 assert.match(ui,/onClick=\{\(\)=>void run\("withdraw"\)\}/);
 assert.doesNotMatch(ui,/localStorage|sessionStorage|setInterval/);
});
