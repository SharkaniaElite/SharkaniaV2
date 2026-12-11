import assert from "node:assert/strict";
import {test} from "node:test";
import {readFileSync} from "node:fs";
import ts from "typescript";
const load=async(path,imports={})=>{
 let js=ts.transpileModule(readFileSync(new URL("../"+path,import.meta.url),"utf8"),{compilerOptions:{target:ts.ScriptTarget.ES2023,module:ts.ModuleKind.ESNext}}).outputText;
 for(const [from,to] of Object.entries(imports))js=js.replaceAll('"./'+from+'"','"'+to+'"');
 return "data:text/javascript;base64,"+Buffer.from(js).toString("base64");
};
const root="src/lib/marketing-v2/";
const core=await load(root+"core.ts"),routes=await load(root+"page-routes.ts");
const {createIsolatedProtectedPreviewClient}=await import(await load(root+"protected-preview-client.ts",{core,"page-routes":routes}));
const {handleProtectedPublicRequest,onRequest,publisherPageDiagnosticGate}=await import(await load("functions/api/marketing-v2/[[path]].ts"));
const ids=["00000000-0000-4000-8000-000000000001","00000000-0000-4000-8000-000000000002","00000000-0000-4000-8000-000000000003"];
const token="fixture.only.token",signal=()=>new AbortController().signal;
function fixture(){
 let enabled=true,requests=[];
 const runtime={mode:"isolated",enabled:()=>enabled,resolveSession:async t=>t===token?{}:null,
 page:async()=>({pieces:[{placement:"home_featured",campaignId:ids[0],partnerId:ids[1],creativeId:ids[2],title:"Synthetic",disclosure:"Synthetic disclosure",image:{width:728,height:90,alt:"Synthetic image"}}],validUntil:new Date(Date.now()+5000).toISOString(),legacyFallback:false}),
 asset:async(_path,_device,_handle,id)=>id===ids[2]?{bytes:Uint8Array.from([137,80,78,71,13,10,26,10]),mime:"image/png"}:null};
 const transport=async req=>{requests.push(req);return handleProtectedPublicRequest(req,runtime);};
 return {runtime,requests,disable:()=>enabled=false,transport};
}
test("B06 isolated client consumes actual protected HTTP DTO and private asset, without URL or telemetry fields",async()=>{
 const f=fixture(),client=createIsolatedProtectedPreviewClient(f.transport,()=>token);
 const page=await client.loadPage("/","desktop",signal());
 assert.equal(page.pieces.length,1);assert.equal(page.pieces[0].creativeId,ids[2]);
 assert.equal("destinationUrl" in page.pieces[0],false);assert.equal("sourceUrl" in page.pieces[0],false);assert.equal("telemetry" in page.pieces[0],false);
 assert.equal(f.requests.length,1);assert.equal(f.requests[0].redirect,"error");assert.equal(f.requests[0].credentials,"omit");
 const asset=await client.loadAsset("/","desktop",ids[2],signal());
 assert.equal(asset?.type,"image/png");assert.equal(asset?.size,8);
 f.disable();assert.equal((await client.loadPage("/","desktop",signal())).pieces.length,0);
 assert.equal(await client.loadAsset("/","desktop",ids[2],signal()),null);
});
test("B06 rejects excluded route and absent token locally; production handler remains unavailable",async()=>{
 const f=fixture(),client=createIsolatedProtectedPreviewClient(f.transport,()=>token);
 assert.equal((await client.loadPage("/admin","desktop",signal())).pieces.length,0);assert.equal(f.requests.length,0);
 const absent=createIsolatedProtectedPreviewClient(f.transport,()=>null);
 assert.equal((await absent.loadPage("/","desktop",signal())).pieces.length,0);assert.equal(f.requests.length,0);
 const prod=createIsolatedProtectedPreviewClient(req=>onRequest({request:req,env:{}}),()=>token);
 assert.equal((await prod.loadPage("/","desktop",signal())).pieces.length,0);
 assert.equal(await prod.loadAsset("/","desktop",ids[2],signal()),null);
});
test("B06 rejects a modified DTO with destination, wrong asset URL, stale expiry or excessive slots",async()=>{
 for(const mutate of [p=>p.pieces[0].destinationUrl="https://example.invalid",p=>p.pieces[0].image.src="https://example.invalid/x",p=>p.validUntil=new Date(0).toISOString(),p=>p.pieces.push(p.pieces[0],p.pieces[0])]){
  const f=fixture(),client=createIsolatedProtectedPreviewClient(async req=>{const r=await f.transport(req),p=await r.json();mutate(p);return new Response(JSON.stringify(p),{headers:r.headers});},()=>token);
  assert.equal((await client.loadPage("/","desktop",signal())).pieces.length,0);
 }
});

test("contextual client sends no account credential; preserves display independently of telemetry and renews through fresh guest requests",async()=>{
 const f=fixture();
 f.runtime.mode="publisher";f.runtime.contextual=true;f.runtime.resolveSession=async t=>t===""?{}:null;
 const original=f.runtime.page;
 f.runtime.page=async()=>{const dto=await original();dto.pieces=dto.pieces.map(p=>({...p,commercial:{destinationUrl:"https://partner.example/approved",sourceUrl:"https://source.example/terms",description:"",customText:"",customCode:""}}));return dto;};
 const client=createIsolatedProtectedPreviewClient(f.transport,()=>null,()=>true,true,true);
 const page=await client.loadPage("/","desktop",signal());assert.equal(page.pieces.length,1);
 assert.equal(f.requests[0].headers.get("authorization"),null);assert.equal(f.requests[0].headers.get("x-sharkania-contextual"),"1");
 assert.equal(page.pieces[0].measurement,undefined);
 assert.equal((await client.loadAsset("/","desktop",ids[2],signal()))?.type,"image/png");
 const count=f.requests.length;assert.equal(await client.recordEvent("/","desktop",ids[2],ids[1],"partner_promotion_impression",signal()),false);
 assert.equal(f.requests.length,count);
 assert.equal((await client.renewPage("/","desktop",signal())).pieces.length,1);
 assert.equal(f.requests.at(-1).headers.get("authorization"),null);
 const missingAge=createIsolatedProtectedPreviewClient(f.transport,()=>null,()=>false,true,true);
 const before=f.requests.length;assert.equal((await missingAge.loadPage("/","desktop",signal())).pieces.length,0);assert.equal(f.requests.length,before);
 f.disable();assert.equal((await client.renewPage("/","desktop",signal())).pieces.length,0);
});


test("publisher reuses only freshly confirmed identical bytes, including browser HTTP 204 with an empty stream",async()=>{
 const f=fixture();f.runtime.mode="publisher";
 const original=f.runtime.asset;
 let malicious=false,changed=false;
 f.runtime.asset=async(path,device,handle,id,_signal,digest)=>{
  const a=await original(path,device,handle,id);if(!a)return null;
  if(changed)return {bytes:Uint8Array.from([...a.bytes,1]),mime:"image/png"};
  const expected=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",a.bytes)),b=>b.toString(16).padStart(2,"0")).join("");
  return digest===expected?{unchanged:expected,mime:"image/png"}:a;
 };
 const transport=async req=>{const r=await f.transport(req);if(r.status===204){Object.defineProperty(r,"body",{value:new ReadableStream({start(c){if(malicious)c.enqueue(Uint8Array.of(1));c.close();}})});}return r;};
 const client=createIsolatedProtectedPreviewClient(transport,()=>token,()=>true,true);
 const a=await client.loadAsset("/","desktop",ids[2],signal());assert.ok(a);
 assert.strictEqual(await client.loadAsset("/","desktop",ids[2],signal(),a),a);
 malicious=true;assert.equal(await client.loadAsset("/","desktop",ids[2],signal(),a),null);malicious=false;
 changed=true;const b=await client.loadAsset("/","desktop",ids[2],signal(),a);assert.ok(b&&b!==a&&b.size===9);
 f.disable();assert.equal(await client.loadAsset("/","desktop",ids[2],signal(),a),null);
});

test("B06 server diagnostic classifies only fixed gate codes and public denial is unchanged",async()=>{
 const req=new Request("https://sharkania.com/api/marketing-v2/page?path=%2F&device=mobile",{headers:{"x-sharkania-contextual":"1","x-sharkania-age-declaration":"18","sec-fetch-site":"same-origin"}});
 Object.defineProperty(req,"cf",{value:{country:"CL"}});
 const env={MARKETING_V2_PUBLIC_ENABLED:"true",MARKETING_V2_CONTEXTUAL_ENABLED:"true",SUPABASE_URL:"https://nhpjzywfzljtlqaigzed.supabase.co",SUPABASE_ANON_KEY:"fixture.only.token",MARKETING_V2_PUBLIC_RELAY_SECRET_HEX:"a".repeat(64)};
 for(const [patch,code] of [[{MARKETING_V2_PUBLIC_ENABLED:"false"},"PUBLIC_DISABLED"],[{MARKETING_V2_CONTEXTUAL_ENABLED:"false"},"CONTEXTUAL_DISABLED"],[{SUPABASE_ANON_KEY:"sb_publishable_fixture"},"ANON_KEY_FORMAT"],[{SUPABASE_URL:"https://wrong.example"},"PROJECT_URL"],[{MARKETING_V2_PUBLIC_RELAY_SECRET_HEX:"not-a-key"},"RELAY_KEY_FORMAT"],[{},"RELAY_INIT"]]){
  assert.equal(publisherPageDiagnosticGate(req,{...env,...patch}),code);
 }
 const unknown=new Request(req);
 assert.equal(publisherPageDiagnosticGate(unknown,env),"COUNTRY_UNAVAILABLE");
 const original=console.warn;const messages=[];
 try{
  console.warn=(...args)=>messages.push(args);
  const denied=await onRequest({request:req,env:{...env,MARKETING_V2_PUBLIC_ENABLED:"false"}});
  assert.equal(denied.status,404);
  assert.equal(await denied.text(),'{"error":"not_available"}');
  assert.equal(denied.headers.get("cache-control"),"private, no-store, max-age=0");
  assert.equal(denied.headers.get("cross-origin-resource-policy"),"same-origin");
  assert.ok(messages.every(x=>x.length===1&&x[0]==="SHARKANIA_B06_DIAG PUBLIC_DISABLED"));
 }finally{console.warn=original;}
});

test("B06 Pages 2024-01-01 relay uses private signed POST without unsupported fetch options and rejects redirects",async()=>{
 const protocol=await load(root+"publisher-relay-protocol.ts");
 const path="functions/api/marketing-v2/publisher-relay.ts";
 const code=ts.transpileModule(readFileSync(new URL("../"+path,import.meta.url),"utf8"),{compilerOptions:{target:ts.ScriptTarget.ES2023,module:ts.ModuleKind.ESNext}}).outputText.replaceAll('"../../../src/lib/marketing-v2/publisher-relay-protocol"','"'+protocol+'"');
 const {createPublisherRelay}=await import("data:text/javascript;base64,"+Buffer.from(code).toString("base64"));
 const {verifyPublisherRelay}=await import(protocol);
 const req=new Request("https://sharkania.com/api/marketing-v2/page?path=%2F&device=desktop",{headers:{"x-sharkania-contextual":"1","x-sharkania-age-declaration":"18","sec-fetch-site":"same-origin","user-agent":"synthetic browser"}});
 Object.defineProperty(req,"cf",{value:{country:"CL"}});
 const secret="a".repeat(64),apiKey="fixture.only.token",env={MARKETING_V2_PUBLIC_ENABLED:"true",MARKETING_V2_CONTEXTUAL_ENABLED:"true",SUPABASE_URL:"https://nhpjzywfzljtlqaigzed.supabase.co",SUPABASE_ANON_KEY:apiKey,MARKETING_V2_PUBLIC_RELAY_SECRET_HEX:secret};
 let calls=0,status=200,privacy="private, no-store, max-age=0",redirected=false;
 const transport=async (url,init)=>{
  calls++;
  assert.equal(url,env.SUPABASE_URL+"/functions/v1/marketing-v2-public");
  assert.equal(init.method,"POST");
  assert.equal(init.redirect,"manual");
  assert.equal(Object.hasOwn(init,"cache"),false);
  const headers=new Headers(init.headers);
  assert.equal(headers.get("cache-control"),"no-store, no-cache");
  assert.equal(headers.get("pragma"),"no-cache");
  assert.equal(headers.get("authorization"),"Bearer "+apiKey);
  assert.equal(headers.get("apikey"),apiKey);
  assert.equal(await verifyPublisherRelay(secret,init.body,apiKey,headers.get("x-sharkania-relay-signature")),true);
  assert.equal(JSON.parse(init.body).contextual,true);
  const response=new Response(JSON.stringify({pieces:[],validUntil:null,legacyFallback:false,transportProof:true}),{status,headers:{"cache-control":privacy,"content-type":"application/json",location:"https://example.invalid/never-forward"}});
  if(redirected)Object.defineProperty(response,"redirected",{value:true});
  return response;
 };
 const relay=createPublisherRelay(req,env,transport);assert.ok(relay);
 const t=await relay.resolveSession("",signal());assert.equal(t,apiKey);
 const read=()=>relay.page("/","desktop",t,signal());
 assert.equal((await read()).transportProof,true);
 for(const code of [301,302,303,307,308,401,500]){
  status=code;const before=calls;
  assert.equal((await read()).transportProof,undefined);
  assert.equal(calls,before+1);
 }
 status=200;privacy="public, max-age=60";assert.equal((await read()).transportProof,undefined);
 privacy="private, no-store, max-age=0";redirected=true;assert.equal((await read()).transportProof,undefined);
});

test("B06 Edge diagnosis emits only bounded fixed codes and preserves private denials",async()=>{
 const {build}=await import("esbuild"),{fileURLToPath}=await import("node:url");
 const bundled=await build({entryPoints:[fileURLToPath(new URL("../scripts/marketing-v2-public-edge/runtime.ts",import.meta.url))],bundle:true,platform:"browser",format:"esm",target:"es2022",write:false,logLevel:"silent"});
 const {createPublisherEdgeHandler,edgeDiagnosticActive}=await import("data:text/javascript;base64,"+Buffer.from(bundled.outputFiles[0].text).toString("base64"));
 const {signPublisherRelay,PUBLISHER_ORIGIN,PUBLISHER_EDGE_PATH}=await import(await load(root+"publisher-relay-protocol.ts"));
 const secret="a".repeat(64),anonKey="fixture.only.token",serviceKey="fixture.service.token";
 const config={url:PUBLISHER_ORIGIN,anonKey,serviceKey,relaySecret:secret,enabled:()=>true,contextualEnabled:()=>true};
 const command=()=>({issued:Date.now(),country:"CL",path:"/",device:"desktop",declaredAge:18,networkRisk:"unknown",measurementAllowed:false,contextual:true,action:"page",creative:null});
 const request=async({signatureInvalid=false,signatureOverride,bodyInvalid=false,token=anonKey}={})=>{
  const body=JSON.stringify(bodyInvalid?{...command(),extra:true}:command());
  const signature=signatureOverride??(signatureInvalid?"0".repeat(64):await signPublisherRelay(secret,body,token));
  return new Request(PUBLISHER_ORIGIN+PUBLISHER_EDGE_PATH,{method:"POST",headers:{"content-type":"application/json","authorization":"Bearer "+token,"x-sharkania-relay-signature":signature},body});
 };
 assert.equal(edgeDiagnosticActive(Date.parse("2026-12-11T23:59:59Z")),true);
 assert.equal(edgeDiagnosticActive(Date.parse("2026-12-12T00:00:00Z")),false);
 const original=console.warn,messages=[];
 let upstream=0;
 const rejectTransport=async()=>{upstream++;return new Response('{"error":"fixture"}',{status:401,headers:{"content-type":"application/json"}});};
 try{
  console.warn=(...args)=>messages.push(args);
  for(const [patch,options,code] of [[{enabled:()=>false},{},"ENV_DISABLED"],[{url:"https://wrong.example"},{},"ENV_URL"],[{serviceKey:""},{},"ENV_KEYS"],[{relaySecret:"invalid"},{},"ENV_RELAY_FORMAT"],[{}, {signatureInvalid:true},"SIGNATURE"],[{}, {signatureOverride:""},"SIGNATURE_MISSING"],[{}, {signatureOverride:"not-hex"},"SIGNATURE_FORMAT"],[{}, {bodyInvalid:true},"COMMAND"],[{contextualEnabled:()=>false},{},"CONTEXTUAL_DISABLED"],[{anonKey:"other.fixture.token"},{},"ANON_MISMATCH"],[{},{},"SNAPSHOT_HTTP"]]){
   const handler=createPublisherEdgeHandler({...config,...patch},rejectTransport);
   const before=messages.length;
   for(let i=0;i<2;i++){
    const response=await handler(await request(options));assert.equal(response.status,404);
    assert.equal(await response.text(),'{"error":"not_available"}');
    assert.equal(response.headers.get("cache-control"),"private, no-store, max-age=0");
   }
   assert.deepEqual(messages.slice(before),edgeDiagnosticActive(Date.now())?[["SHARKANIA_B06_EDGE_DIAG "+code]]:[]);
  }
  assert.ok(upstream>0);
 }finally{console.warn=original;}
});

test("B06 relay accepts a Deno server window alias but never a DOM realm; signature failures stay private",async()=>{
 const {signPublisherRelay,verifyPublisherRelay}=await import(await load(root+"publisher-relay-protocol.ts"));
 const secret="a".repeat(64),body='{"fixture":true}',jwt="fixture.only.token";
 const signature=await signPublisherRelay(secret,body,jwt);
 const globals=["window","document","Deno"];
 const original=Object.fromEntries(globals.map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)]));
 const set=(k,v)=>Object.defineProperty(globalThis,k,{value:v,configurable:true,writable:true});
 const failures=[];
 try{
  set("window",globalThis);set("Deno",{serve(){}});
  assert.equal(await signPublisherRelay(secret,body,jwt),signature);
  assert.equal(await verifyPublisherRelay(secret,body,jwt,signature),true);
  set("document",{});
  await assert.rejects(signPublisherRelay(secret,body,jwt));
  assert.equal(await verifyPublisherRelay(secret,body,jwt,signature,c=>failures.push(c)),false);
  assert.deepEqual(failures,["SIGNATURE_CRYPTO"]);
  delete globalThis.document;delete globalThis.Deno;
  await assert.rejects(signPublisherRelay(secret,body,jwt));
  assert.equal(await verifyPublisherRelay(secret,body,jwt,signature),false);
 }finally{
  for(const k of globals){if(original[k])Object.defineProperty(globalThis,k,original[k]);else delete globalThis[k];}
 }
 assert.equal(await verifyPublisherRelay(secret,body,jwt,signature),true);
 assert.equal(await verifyPublisherRelay(secret,body,jwt,"0".repeat(64),()=>{throw Error("fixture");}),false);
});


test("B06 hosted modern API keys preserve exact legacy contextual JWT pin and service header isolation",async()=>{
 const {build}=await import("esbuild"),{fileURLToPath}=await import("node:url"),{createHash}=await import("node:crypto");
 const bundle=async(file)=>(await build({entryPoints:[fileURLToPath(new URL("../scripts/marketing-v2-public-edge/"+file,import.meta.url))],bundle:true,platform:"browser",format:"esm",target:"es2022",write:false,logLevel:"silent"})).outputFiles[0].text;
 const {createPublisherEdgeHandler}=await import("data:text/javascript;base64,"+Buffer.from(await bundle("runtime.ts")).toString("base64"));
 const {signPublisherRelay,PUBLISHER_ORIGIN,PUBLISHER_EDGE_PATH}=await import(await load(root+"publisher-relay-protocol.ts"));
 const relaySecret="a".repeat(64),legacy="fixture.only.token",modern="sb_publishable_fixture",service="sb_secret_fixture";
 const pin=createHash("sha256").update(legacy).digest("hex");
 const base={url:PUBLISHER_ORIGIN,anonKey:modern,serviceKey:service,relaySecret,enabled:()=>true,contextualEnabled:()=>true};
 const request=async(token=legacy,tampered=false)=>{
  const body=JSON.stringify({issued:Date.now(),country:"CL",path:"/",device:"desktop",declaredAge:18,networkRisk:"unknown",measurementAllowed:false,contextual:true,action:"page",creative:null});
  return new Request(PUBLISHER_ORIGIN+PUBLISHER_EDGE_PATH,{method:"POST",headers:{"content-type":"application/json","authorization":"Bearer "+token,"x-sharkania-relay-signature":tampered?"0".repeat(64):await signPublisherRelay(relaySecret,body,token)},body});
 };
 const calls=[];
 const transport=async(url,init)=>{
  const headers=new Headers(init.headers);
  calls.push({url,apikey:headers.get("apikey"),authorization:headers.get("authorization")});
  return new Response('{"error":"fixture"}',{status:401,headers:{"content-type":"application/json"}});
 };
 const originalWarn=console.warn;
 try{
  console.warn=()=>{};
  for(const [patch,token,tampered,expected] of [
   [{},legacy,false,false],
   [{contextualAnonSha256:""},legacy,false,false],
   [{contextualAnonSha256:"x".repeat(64)},legacy,false,false],
   [{contextualAnonSha256:"0".repeat(64)},legacy,false,false],
   [{contextualAnonSha256:pin},"other.fixture.token",false,false],
   [{contextualAnonSha256:pin},legacy,true,false],
   [{contextualAnonSha256:pin,contextualEnabled:()=>false},legacy,false,false],
   [{contextualAnonSha256:pin},legacy,false,true],
   [{anonKey:legacy,serviceKey:"fixture.service.token"},legacy,false,true],
   [{anonKey:legacy,contextualAnonSha256:""},legacy,false,false],
  ]){
   calls.length=0;
   const response=await createPublisherEdgeHandler({...base,...patch},transport)(await request(token,tampered));
   assert.equal(response.status,404);
   assert.equal(await response.text(),'{"error":"not_available"}');
   assert.equal(calls.length>0,expected);
   for(const call of calls){
    assert.equal(call.url,PUBLISHER_ORIGIN+"/rest/v1/rpc/marketing_read_publisher_snapshot");
    assert.equal(call.apikey,patch.serviceKey??service);
    assert.equal(call.authorization,patch.serviceKey?"Bearer "+patch.serviceKey:null);
   }
  }
  // Execute the actual bundled entrypoint with the hosted-style env, not merely a hand-built config.
  const env={SUPABASE_URL:PUBLISHER_ORIGIN,SUPABASE_ANON_KEY:modern,SUPABASE_SERVICE_ROLE_KEY:service,MARKETING_V2_CONTEXTUAL_ANON_SHA256:pin,MARKETING_V2_PUBLIC_RELAY_SECRET_HEX:relaySecret,MARKETING_V2_PUBLIC_ENABLED:"true",MARKETING_V2_CONTEXTUAL_ENABLED:"true"};
  const oldDeno=Object.getOwnPropertyDescriptor(globalThis,"Deno"),oldFetch=globalThis.fetch;
  let handler;
  try{
   Object.defineProperty(globalThis,"Deno",{configurable:true,writable:true,value:{env:{get:k=>env[k]},serve:h=>{handler=h;}}});
   globalThis.fetch=transport;
   await import("data:text/javascript;base64,"+Buffer.from(await bundle("index.ts")).toString("base64"));
   assert.equal(typeof handler,"function");calls.length=0;
   assert.equal((await handler(await request())).status,404);
   assert.ok(calls.length>0);
   assert.ok(calls.every(c=>c.apikey===service&&c.authorization===null));
  }finally{
   globalThis.fetch=oldFetch;
   if(oldDeno)Object.defineProperty(globalThis,"Deno",oldDeno);else delete globalThis.Deno;
  }
 }finally{console.warn=originalWarn;}
});


test("B06 signed hosted projection and private asset survive a Deno server alias but reject DOM, foreign alias, OFF and invalid proof",async()=>{
 const {build}=await import("esbuild"),{fileURLToPath}=await import("node:url"),{createHash}=await import("node:crypto");
 const code=(await build({entryPoints:[fileURLToPath(new URL("../scripts/marketing-v2-public-edge/index.ts",import.meta.url))],bundle:true,platform:"browser",format:"esm",target:"es2022",write:false,logLevel:"silent"})).outputFiles[0].text;
 const {signPublisherRelay,PUBLISHER_ORIGIN,PUBLISHER_EDGE_PATH}=await import(await load(root+"publisher-relay-protocol.ts"));
 const legacy="fixture.only.token",secret="a".repeat(64),service="sb_secret_fixture",sha=v=>createHash("sha256").update(v).digest("hex");
 const id="00000000-0000-4000-8000-000000000001",partner="00000000-0000-4000-8000-000000000002",creative="00000000-0000-4000-8000-000000000003",assignment="00000000-0000-4000-8000-000000000004";
 const start=new Date(Date.now()-86400000).toISOString(),end=new Date(Date.now()+86400000).toISOString(),url="https://example.invalid/";
 const bytes=Uint8Array.from([137,80,78,71,13,10,26,10]),assetPath=id+"/"+creative+".png";
 const snapshot={partners:[{id:partner,slug:"wptglobal",active:true,approvedDestinationHosts:["example.invalid"]}],campaigns:[{id,partnerId:partner,title:"fixture",disclosure:"fixture",sourceUrl:url,destinationUrl:url,startsAt:start,endsAt:end,verifiedAt:start,reviewDueAt:end,documentedIndefinite:false,minAge:18,status:"approved",revision:8}],permissions:[{campaignId:id,countryCode:"CL",advertising:"allowed",operatorEligible:true,evidenceUrl:url,legalReviewedAt:start,legalReviewDueAt:end,ageControlMethod:"declared_18",networkRiskMethod:"wpt_location_only"}],creatives:[{id:creative,campaignId:id,device:"desktop",format:"compact",width:728,height:90,alt:"fixture",approved:true,revision:3,publisherEditorial:{title:"fixture",description:"fixture",customText:"",customCode:"TEST",destinationUrl:url,sourceUrl:url,reviewUntil:end}}],assignments:[{id:assignment,campaignId:id,creativeId:creative,enabled:true,priority:0,placement:"home_featured"}],enabledPlacements:["home_featured"]};
 const env={SUPABASE_URL:PUBLISHER_ORIGIN,SUPABASE_ANON_KEY:"sb_publishable_fixture",SUPABASE_SERVICE_ROLE_KEY:service,MARKETING_V2_CONTEXTUAL_ANON_SHA256:sha(legacy),MARKETING_V2_PUBLIC_RELAY_SECRET_HEX:secret,MARKETING_V2_PUBLIC_ENABLED:"true",MARKETING_V2_CONTEXTUAL_ENABLED:"true"};
 const request=async(action="page")=>{const body=JSON.stringify({action,country:"CL",creative:action==="asset"?creative:null,declaredAge:18,device:"desktop",issued:Date.now(),measurementAllowed:false,networkRisk:"unknown",path:"/",contextual:true});return new Request(PUBLISHER_ORIGIN+PUBLISHER_EDGE_PATH,{method:"POST",headers:{"content-type":"application/json",authorization:"Bearer "+legacy,"x-sharkania-relay-signature":await signPublisherRelay(secret,body,legacy)},body});};
 let handler,badProof=false;const calls=[];
 const transport=async(target,init)=>{
  const h=new Headers(init.headers);assert.equal(h.get("apikey"),service);assert.equal(h.get("authorization"),null);calls.push(target);
  if(target===PUBLISHER_ORIGIN+"/rest/v1/rpc/marketing_read_publisher_snapshot")return Response.json(snapshot);
  if(target===PUBLISHER_ORIGIN+"/rest/v1/rpc/marketing_read_declared_asset_proof")return Response.json({id:creative,campaignId:id,path:assetPath,sha256:badProof?"0".repeat(64):sha(bytes),bytes:bytes.length,mime:"image/png",revision:3});
  if(target===PUBLISHER_ORIGIN+"/storage/v1/object/authenticated/marketing-v2-drafts/"+assetPath)return new Response(bytes,{headers:{"content-type":"image/png"}});
  throw Error("unexpected fixture transport");
 };
 const globals=["Deno","window","document","fetch"],original=Object.fromEntries(globals.map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)])),warn=console.warn;
 const set=(k,value)=>Object.defineProperty(globalThis,k,{value,configurable:true,writable:true});
 try{
  console.warn=()=>{};set("Deno",{env:{get:k=>env[k]},serve:h=>{handler=h;}});set("fetch",transport);
  delete globalThis.window;delete globalThis.document;
  // The preceding test imports the same bundle. A distinct module URL forces entrypoint evaluation with this fixture.
  await import("data:text/javascript;base64,"+Buffer.from(code).toString("base64")+"#b06-server-realm");
  assert.equal(typeof handler,"function");
  const signedPage=await request(),signedAsset=await request("asset");
  set("window",globalThis);
  const page=await handler(signedPage.clone());assert.equal(page.status,200);assert.equal((await page.json()).pieces[0].creativeId,creative);
  assert.ok(calls.some(x=>x.endsWith("/marketing_read_publisher_snapshot")));
  const asset=await handler(signedAsset.clone());assert.equal(asset.status,200);assert.equal(asset.headers.get("content-type"),"image/png");assert.deepEqual(new Uint8Array(await asset.arrayBuffer()),bytes);
  badProof=true;assert.equal((await handler(signedAsset.clone())).status,404);badProof=false;
  set("document",{});calls.length=0;assert.equal((await handler(signedPage.clone())).status,404);assert.equal(calls.length,0);delete globalThis.document;
  set("window",{});calls.length=0;assert.equal((await handler(signedPage.clone())).status,404);assert.equal(calls.length,0);
  // Retain the entrypoint env provider while removing its Deno server marker.
  set("window",globalThis);set("Deno",{env:{get:k=>env[k]}});calls.length=0;assert.equal((await handler(signedPage.clone())).status,404);assert.equal(calls.length,0);
  set("Deno",{env:{get:k=>env[k]},serve:h=>{handler=h;}});env.MARKETING_V2_PUBLIC_ENABLED="false";calls.length=0;assert.equal((await handler(signedPage.clone())).status,404);assert.equal(calls.length,0);
 }finally{console.warn=warn;for(const k of globals){if(original[k])Object.defineProperty(globalThis,k,original[k]);else delete globalThis[k];}}
});

test("B06 guest grant uses strict server clock and charges full monotonic round trip, not browser wall clock",async()=>{
 const f=fixture();f.runtime.mode="publisher";f.runtime.contextual=true;f.runtime.guestMeasurement=true;f.runtime.resolveSession=async t=>t===""?{}:null;
 const original=f.runtime.page;
 f.runtime.page=async()=>{const dto=await original();dto.pieces=dto.pieces.map(p=>({...p,commercial:{destinationUrl:"https://partner.example/approved",sourceUrl:"https://source.example/terms",description:"",customText:"",customCode:""}}));return dto;};
 let change=()=>{},delay=0,abort=null,lastServer=0,lastExpiry=0;
 const transport=async req=>{
  if(req.method!=="POST")return f.transport(req);
  const body=await req.json();assert.equal(body.action,"grant");assert.equal(req.headers.get("authorization"),null);
  lastServer=1797004635727;lastExpiry=lastServer+300000;
  const headers=new Headers({"content-type":"application/json","cache-control":"private, no-store, max-age=0","cross-origin-resource-policy":"same-origin","x-sharkania-grant-time":String(lastServer)});
  const dto={capability:ids[1],expiresAt:new Date(lastExpiry).toISOString()};
  change(headers,dto);if(delay)await new Promise(resolve=>setTimeout(resolve,delay));abort?.abort();
  return new Response(JSON.stringify(dto),{headers});
 };
 const client=createIsolatedProtectedPreviewClient(transport,()=>null,()=>true,true,true,true);
 assert.equal((await client.loadPage("/","desktop",signal())).pieces.length,1);
 const grant=(s=signal())=>client.grantGuest("/","desktop",ids[2],ids[0],"v1","a".repeat(64),s);
 const realNow=Date.now;
 try{
  for(const skew of [-125,-60000,60000]){
   Date.now=()=>lastServer+skew;
   const started=performance.now();const p=await grant();assert.ok(p);assert.equal(p.expiresAt,new Date(lastExpiry).toISOString());
   assert.ok(p.deadline>=started&&p.deadline<=performance.now()+300000);
  }
 }finally{Date.now=realNow;}
 for(const mutate of [
  h=>h.delete("x-sharkania-grant-time"),h=>h.set("x-sharkania-grant-time","invalid"),
  (_h,d)=>d.expiresAt=new Date(lastServer+300001).toISOString(),
  (_h,d)=>d.expiresAt=new Date(lastServer).toISOString(),
  (_h,d)=>d.expiresAt="invalid",(_h,d)=>d.extra=true,
  h=>h.set("cache-control","public"),h=>h.set("cross-origin-resource-policy","cross-origin")
 ]){change=mutate;assert.equal(await grant(),null);}
 change=(_h,d)=>d.expiresAt=new Date(lastServer+1).toISOString();delay=20;assert.equal(await grant(),null);
 change=()=>{};delay=0;abort=new AbortController();assert.equal(await grant(abort.signal),null);
});
