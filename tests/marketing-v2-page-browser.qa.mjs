import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {randomUUID} from "node:crypto";
import {startLocalProjectionServer} from "../scripts/marketing-v2-local/projection-http.mjs";
export async function runProjectionBrowserQA({resolve,gate,owner,protectedTransport,publisher}){
 const token=randomUUID(),handle=Object.freeze({synthetic:true});
 let pages=0,protectedPages=0,contextualPages=0,revalidatedAssets=0,shortWindow=false,server,vite,chrome,socket;
 const root=mkdtempSync(join(tmpdir(),"marketing-v2-page-browser-")),artifacts=process.env.QA_MARKETING_SCREENSHOTS??join(root,"screens");
 mkdirSync(artifacts,{recursive:true});
 const wait=ms=>new Promise(r=>setTimeout(r,ms));
 async function eventually(fn,label,ms=30000){const until=Date.now()+ms;while(Date.now()<until){try{const r=await fn();if(r)return r;}catch{}await wait(100);}throw Error("Timeout: "+label);}
 try{
  if(!publisher){
  server=await startLocalProjectionServer({resolveSession:async t=>t===token?handle:null,resolvePage:async(p,d,h)=>{assert.equal(h,handle);pages++;const data=await resolve(p,d,h);return shortWindow&&data.validUntil?{...data,validUntil:new Date(Math.min(Date.parse(data.validUntil),Date.now()+3000)).toISOString()}:data;},readAsset:gate});
  const query="?path=%2Fnoticias%2Fqa&device=desktop",base="http://127.0.0.1:54324";
  assert.equal((await fetch(base+"/page"+query)).status,403);
  assert.equal((await fetch(base+"/page"+query+"&country=XY",{headers:{Authorization:"Bearer "+token}})).status,400);
  assert.equal((await fetch(base+"/page"+query,{headers:{Authorization:"Bearer "+token,Origin:"https://evil.example"}})).status,403);
  assert.equal(pages,0);
  }
  const base="http://127.0.0.1:54324";
  const {createServer}=await import("vite");
  vite=await createServer({mode:"development",plugins:[{name:"qa-protected-preview",configureServer(v){
   v.middlewares.use("/__marketing-v2-protected",async(req,res)=>{
    try{
     const contextual=publisher?.contextual===true&&req.headers["x-sharkania-contextual"]==="1"&&req.headers.authorization===undefined&&req.headers["x-sharkania-age-declaration"]==="18"&&(req.method==="GET"||publisher?.guestMeasurement===true&&req.method==="POST");
     if(process.env.GITHUB_ACTIONS!=="true"||process.env.QA_SUPABASE_URL!=="http://127.0.0.1:54321"||
        req.socket.remoteAddress!=="127.0.0.1"||req.headers.host!=="127.0.0.1:5173"||
        (req.method!=="GET"&&!(publisher&&req.method==="POST"))||(!contextual&&req.headers.authorization!=="Bearer qa."+token+".local")||
        !/^\/(?:page|asset\/[a-f0-9-]{36}|event\/[a-f0-9-]{36})\?[^#]{1,1024}$/.test(req.url??"")||typeof protectedTransport!=="function"||(!publisher&&req.url?.startsWith("/event/"))|| (req.method==="POST")!==!!req.url?.startsWith("/event/")){
      res.writeHead(404);res.end();return;
     }
     const url="https://sharkania.com/api/marketing-v2"+req.url;
     if(req.url.startsWith("/page?")){protectedPages++;if(contextual)contextualPages++;}
     let body;
     if(req.method==="POST"){
      if(req.headers["content-type"]!=="application/json"||req.headers.origin!=="http://127.0.0.1:5173"){res.writeHead(404);res.end();return;}
      const chunks=[];let length=0;for await(const chunk of req){length+=chunk.length;if(length>256){res.writeHead(404);res.end();return;}chunks.push(chunk);}body=Buffer.concat(chunks).toString("utf8");
     }
     const r=await protectedTransport(new Request(url,{method:req.method,headers:{...(contextual?{"x-sharkania-contextual":"1"}:{Authorization:req.headers.authorization}),...(publisher?{"x-sharkania-age-declaration":"18","user-agent":req.headers["user-agent"]??""}:{}),...(body?{"content-type":"application/json",origin:"https://sharkania.com"}:{}),...(typeof req.headers["x-sharkania-asset-sha256"]==="string"?{"x-sharkania-asset-sha256":req.headers["x-sharkania-asset-sha256"]}:{}),...(typeof req.headers["x-sharkania-renewal"]==="string"?{"x-sharkania-renewal":req.headers["x-sharkania-renewal"]}:{})},...(body?{body}:{})}));
     if(r.status===204&&r.headers.has("x-sharkania-asset-sha256"))revalidatedAssets++;
     res.writeHead(r.status,Object.fromEntries(r.headers));res.end(Buffer.from(await r.arrayBuffer()));
    }catch{if(!res.headersSent)res.writeHead(503);res.end();}
   });
  }}],server:{host:"127.0.0.1",port:5173,strictPort:true,proxy:{"^/__marketing-v2-page/":{target:base,changeOrigin:true,rewrite:p=>p.replace(/^\/__marketing-v2-page/,"")}}}});await vite.listen();
  chrome=spawn("google-chrome",["--headless=new","--no-sandbox","--disable-dev-shm-usage","--disable-background-networking","--no-first-run","--remote-debugging-address=127.0.0.1","--remote-debugging-port=9222","--user-data-dir="+join(root,"profile"),"--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1","about:blank"],{stdio:"ignore"});
  const tab=await eventually(async()=>{const r=await fetch("http://127.0.0.1:9222/json/list");return (await r.json()).find(t=>t.type==="page");},"Chrome debugger");
  assert.equal(new URL(tab.webSocketDebuggerUrl).hostname,"127.0.0.1");socket=new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((resolve,reject)=>{socket.addEventListener("open",resolve,{once:true});socket.addEventListener("error",reject,{once:true});});
  const calls=new Map();let serial=0;
  socket.addEventListener("message",e=>{const m=JSON.parse(e.data),cb=calls.get(m.id);if(cb){calls.delete(m.id);clearTimeout(cb.timer);m.error?cb.reject(Error("CDP failed")):cb.resolve(m.result);}});
  const cdp=(method,params={})=>new Promise((resolve,reject)=>{const id=++serial,timer=setTimeout(()=>{calls.delete(id);reject(Error("CDP timeout "+method));},15000);calls.set(id,{resolve,reject,timer});socket.send(JSON.stringify({id,method,params}));});
  const evaluate=async expression=>{const r=await cdp("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error("Browser evaluation failed");return r.result?.value;};
  const click=async label=>assert.equal(await evaluate(`(()=>{const b=[...document.querySelectorAll("button")].find(x=>x.textContent===${JSON.stringify(label)});if(!b)return false;b.click();return true})()`),true);
  const imageWidth=w=>eventually(()=>evaluate(`document.querySelector("[data-marketing-v2-slot] img")?.naturalWidth===${w}`),"image "+w);
  const noImage=()=>eventually(()=>evaluate('!document.querySelector("[data-marketing-v2-slot]")'),"empty page");
  async function shot(name,width,height,mobile){
   await cdp("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile});await wait(200);
   assert.equal(await evaluate("document.documentElement.scrollWidth<=innerWidth+1"),true);
   assert.equal(await evaluate('document.querySelectorAll("[data-legacy-surface]").length'),0);
   assert.equal(await evaluate('document.querySelectorAll("[data-marketing-v2-slot] a").length'),0);
   const s=await cdp("Page.captureScreenshot",{format:"png"});writeFileSync(join(artifacts,name+".png"),Buffer.from(s.data,"base64"));
  }
  await cdp("Page.enable");await cdp("Runtime.enable");
  await cdp("Page.addScriptToEvaluateOnNewDocument",{source:`window.__QA_PAGE_TOKEN=${JSON.stringify(token)};`});
  await cdp("Emulation.setDeviceMetricsOverride",{width:1440,height:1000,deviceScaleFactor:1,mobile:false});
  const assertCompact=async guest=>{
   const check=()=>evaluate('(()=>{const f=document.querySelector("[data-marketing-v2-slot]"),a=f?.querySelector("[data-marketing-v2-banner-link]"),img=a?.querySelector("img"),d=f?.querySelector("[data-marketing-v2-disclosure]"),info=f?.querySelector("[data-marketing-v2-commercial-details]"),m=f?.querySelector("[data-marketing-v2-measurement]"),terms=[...f?.querySelectorAll("a")||[]].find(e=>e.textContent==="Consultar condiciones");const fits=e=>{const r=e.getBoundingClientRect();return r.width>0&&r.left>=-1&&r.right<=innerWidth+1;};return !!(a&&img&&d&&info&&terms&&a.getAttribute("aria-label")?.startsWith("Ver promoción: ")&&a.getAttribute("href")==="https://partner.example/piece-only"&&a.target==="_blank"&&a.rel==="sponsored noopener noreferrer"&&f.querySelectorAll("a").length===2&&d.textContent.trim()&&!d.closest("details")&&d.checkVisibility()&&d.scrollHeight<=d.clientHeight+1&&!info.open&&info.querySelector("summary").checkVisibility()&&terms.checkVisibility()&&fits(a)&&fits(img)&&fits(d)&&(!m||(!m.open&&m.querySelector("summary").checkVisibility()))&&document.documentElement.scrollWidth<=innerWidth+1);})()');
   assert.equal(await check(),true,"compact desktop image, full disclosure, direct terms and collapsed controls");
   assert.equal(await evaluate('!!document.querySelector("[data-marketing-v2-measurement]")'),guest);
   await cdp("Emulation.setDeviceMetricsOverride",{width:390,height:844,deviceScaleFactor:1,mobile:true});await wait(200);
   assert.equal(await check(),true,"compact narrow viewport without horizontal overflow");
   await cdp("Emulation.setDeviceMetricsOverride",{width:1440,height:1000,deviceScaleFactor:1,mobile:false});await wait(200);
   assert.equal(await evaluate('(()=>{const d=document.querySelector("[data-marketing-v2-commercial-details]");d.open=true;const title=d.querySelector("strong");const ok=!!title?.textContent.trim()&&title.checkVisibility();d.open=false;return ok;})()'),true,"secondary editorial information remains reachable");
  };
  // List surface delta: actual component, protected client, loopback HTTP and
  // signed Pages/Edge/SQL; each mode and device uses an independently selected piece.
  if(publisher?.listCases){
   await cdp("Network.enable");await cdp("Network.setUserAgentOverride",{userAgent:"Mozilla/5.0 QA List Chromium"});
   await cdp("Page.addScriptToEvaluateOnNewDocument",{source:"Object.defineProperty(navigator,'webdriver',{get:()=>false});"});
   const trusted=async label=>{
    const xy=await evaluate('(()=>{const a=[...document.querySelectorAll("[data-marketing-v2-slot] a,[data-marketing-v2-slot] button")].find(e=>e.textContent==='+JSON.stringify(label)+'||('+JSON.stringify(label)+'==="Ver promoción"&&e.hasAttribute("data-marketing-v2-banner-link")));if(!a)return null;a.scrollIntoView({block:"center"});const r=a.getBoundingClientRect();return{x:r.left+r.width/2,y:r.top+r.height/2}})()');
    assert.ok(xy,label);await cdp("Input.dispatchMouseEvent",{type:"mousePressed",...xy,button:"left",clickCount:1});await cdp("Input.dispatchMouseEvent",{type:"mouseReleased",...xy,button:"left",clickCount:1});
   };
   for(const c of publisher.listCases){
    const mobile=c.device==="mobile",guest=publisher.contextual===true;
    await cdp("Emulation.setDeviceMetricsOverride",{width:mobile?390:1440,height:mobile?844:1000,deviceScaleFactor:1,mobile});
    const url="http://127.0.0.1:5173/tests/fixtures/marketing-v2-page-browser.html?"+new URLSearchParams({...(guest?{contextual:"1",guestMeasurement:"1"}:{publisher:"1",authRenew:"1"}),listPath:c.path,listDevice:c.device});
    await cdp("Page.navigate",{url});
    await eventually(()=>evaluate(`(()=>{const f=document.querySelector("[data-marketing-v2-slot]"),i=f?.querySelector("img");return document.querySelector("header p")?.textContent===${JSON.stringify(c.path+" · "+c.device+" · v2")}&&document.querySelectorAll("[data-marketing-v2-slot]").length===1&&f?.dataset.marketingV2Slot===${JSON.stringify(c.placement)}&&i?.naturalWidth===${c.width}&&i?.naturalHeight===${c.height};})()`),"list image "+c.path+" "+c.device);
    assert.equal(await evaluate('document.querySelector("[data-marketing-v2-banner-link]")?.getAttribute("href")'),c.destination);
    assert.equal(await evaluate('document.querySelector("[data-marketing-v2-banner-link]")?.rel'),"sponsored noopener noreferrer");
    assert.equal(await evaluate('!!document.querySelector("[data-marketing-v2-disclosure]")?.checkVisibility()&&document.documentElement.scrollWidth<=innerWidth+1'),true);
    await wait(1200);assert.deepEqual(await publisher.events(c),[],"hidden creative cannot measure");
    await evaluate('document.getElementById("qa-publisher-hidden").remove();document.querySelector("[data-marketing-v2-slot] img").scrollIntoView({block:"center"})');
    if(guest){
     await wait(1200);assert.deepEqual(await publisher.events(c),[],"guest has not authorized measurement");
     await evaluate('document.querySelector("[data-marketing-v2-measurement]").open=true');
     await trusted("Acepto esta medición");
     await eventually(()=>evaluate('[...document.querySelectorAll("button")].some(b=>b.textContent==="Retirar autorización")'),"list guest grant "+c.path);
     await evaluate('document.querySelector("[data-marketing-v2-slot] img").scrollIntoView({block:"center"})');
    }
    await eventually(async()=>(await publisher.events(c)).includes("partner_promotion_impression"),"list stored impression "+c.path+" "+c.device,10000);
    await trusted("Ver promoción");
    await eventually(async()=>(await publisher.events(c)).includes("partner_promotion_click"),"list stored click "+c.path+" "+c.device,10000);
    await trusted("Ver promoción");await wait(250);
    assert.deepEqual(await publisher.events(c),["partner_promotion_impression","partner_promotion_click"]);
    if(guest){
     await evaluate('document.querySelector("[data-marketing-v2-measurement]").open=true');
     await trusted("Retirar autorización");
     await eventually(()=>evaluate('document.querySelector("[data-marketing-v2-measurement]")?.textContent.includes("Medición detenida")'),"list guest withdrawal");
     await trusted("Consultar condiciones");await wait(300);
     assert.deepEqual(await publisher.events(c),["partner_promotion_impression","partner_promotion_click"]);
    }
    const shot=await cdp("Page.captureScreenshot",{format:"png"});writeFileSync(join(artifacts,"list-"+c.placement+"-"+c.device+"-"+(guest?"guest":"auth")+".png"),Buffer.from(shot.data,"base64"));
    console.log("PASS: isolated list Chromium "+c.path+" "+c.device+" "+(guest?"guest":"auth")+" exact image, disclosure and authorized measurement");
   }
   if(!publisher.contextual)await publisher.withdraw();
   await click("Ruta excluida");await noImage();
   assert.equal(await evaluate('document.querySelector("article")?.textContent.includes("Contenido editorial sintético")'),true);
   return;
  }
  if(publisher?.guestMeasurement===true){
   const url="http://127.0.0.1:5173/tests/fixtures/marketing-v2-page-browser.html?contextual=1&guestMeasurement=1";
   const names=()=>publisher.events();
   const trustedClick=async label=>{
    const xy=await evaluate('(()=>{const a=[...document.querySelectorAll("[data-marketing-v2-slot] a,[data-marketing-v2-slot] button")].find(e=>(e.textContent==='+JSON.stringify(label)+'||('+JSON.stringify(label)+'==="Ver promoción"&&e.hasAttribute("data-marketing-v2-banner-link"))));if(!a)return null;a.scrollIntoView({block:"center"});const r=a.getBoundingClientRect();return{x:r.left+r.width/2,y:r.top+r.height/2}})()');
    assert.ok(xy);await cdp("Input.dispatchMouseEvent",{type:"mousePressed",...xy,button:"left",clickCount:1});await cdp("Input.dispatchMouseEvent",{type:"mouseReleased",...xy,button:"left",clickCount:1});
   };
   await cdp("Network.enable");await cdp("Network.setUserAgentOverride",{userAgent:"Mozilla/5.0 QA Guest Chromium"});
   await cdp("Page.addScriptToEvaluateOnNewDocument",{source:"Object.defineProperty(navigator,'webdriver',{get:()=>false});"});
   await cdp("Page.navigate",{url});await imageWidth(720);
   await evaluate('document.getElementById("qa-publisher-hidden").remove()');
   await assertCompact(true);
   await evaluate('document.querySelector("[data-marketing-v2-slot] [data-marketing-v2-measurement]").open=true');
   await wait(1300);assert.deepEqual(await names(),[],"no consent, no measurement");
   await trustedClick("No autorizo");await trustedClick("Ver promoción");await wait(300);
   assert.deepEqual(await names(),[],"explicit rejection produces no events");
   assert.equal(await evaluate('document.querySelector("[data-marketing-v2-slot] a")?.getAttribute("href")'),"https://partner.example/piece-only");
   await cdp("Page.navigate",{url});await imageWidth(720);
   await evaluate('document.getElementById("qa-publisher-hidden").remove();document.querySelector("[data-marketing-v2-slot] [data-marketing-v2-measurement]").open=true');
   await click("Acepto esta medición");await wait(250);assert.deepEqual(await names(),[],"scripted grant denied");
   // Reproduce the browser/DB skew in isolation; never change the host clock.
   await evaluate('window.__qaRealNow=Date.now;Date.now=()=>window.__qaRealNow()-2000;true');
   await trustedClick("Acepto esta medición");
   await eventually(()=>evaluate('[...document.querySelectorAll("button")].some(b=>b.textContent==="Retirar autorización")'),"guest grant accepted");
   await evaluate('Date.now=window.__qaRealNow;delete window.__qaRealNow;true');
   await evaluate('document.querySelector("[data-marketing-v2-slot] img").scrollIntoView({block:"center"})');
   await eventually(async()=>(await names()).includes("partner_promotion_impression"),"guest stored impression",6000);
   await wait(16000);
   await trustedClick("Ver promoción");
   await eventually(async()=>(await names()).includes("partner_promotion_click"),"guest late click",4000);
   await evaluate('document.querySelector("[data-marketing-v2-slot] [data-marketing-v2-measurement]").open=true');
   await trustedClick("Retirar autorización");
   await trustedClick("Consultar condiciones");await wait(300);
   assert.deepEqual(await names(),["partner_promotion_impression","partner_promotion_click"]);
   assert.equal(await evaluate('document.querySelector("[data-marketing-v2-slot] a")?.getAttribute("href")'),"https://partner.example/piece-only");
   console.log("PASS: B06 real Chromium guest opt-in, renewal, late click, withdrawal and usable link");
   console.log("PASS: compact publisher banner desktop/narrow viewport, full disclosure, direct terms, folded editorial/consent and image-only affiliate link");
   return;
  }
  if(publisher?.contextual===true){
   const url="http://127.0.0.1:5173/tests/fixtures/marketing-v2-page-browser.html?contextual=1";
   await cdp("Page.navigate",{url});await imageWidth(720);
   await evaluate('document.getElementById("qa-publisher-hidden").remove()');
   const href=()=>evaluate('document.querySelector("[data-marketing-v2-slot] a")?.getAttribute("href")');
   assert.equal(await href(),"https://partner.example/piece-only");
   const initialImage=await evaluate('document.querySelector("[data-marketing-v2-slot] img")?.src');
   const until=Date.now()+16000;
   while(Date.now()<until){assert.equal(await href(),"https://partner.example/piece-only","contextual link must survive lease renewal");await wait(250);}
   assert.ok(contextualPages>=2&&contextualPages<=6,"fresh authorization with bounded renewal frequency required");await imageWidth(720);
   assert.ok(revalidatedAssets>=1,"unchanged image returns a verified 204");
   assert.equal(await evaluate('document.querySelector("[data-marketing-v2-slot] img")?.src'),initialImage,"same active blob URL");
   await publisher.disable();await noImage();
   assert.equal(await evaluate('document.querySelector("article")?.textContent.includes("Contenido editorial sintético")'),true);
   console.log("PASS: B06 real Chromium contextual renewal beyond original lease, private PNG, same destination and emergency withdrawal without account");
   return;
  }
  if(publisher){
   // Test actual browser-to-Pages-to-Edge-to-DB. Only the existing isolated QA
   // fixture substitutes location, user session and non-headless browser signal.
   const url="http://127.0.0.1:5173/tests/fixtures/marketing-v2-page-browser.html?publisher=1&authRenew=1";
   const names=()=>publisher.events();
   const clickLink=async label=>{
    const xy=await evaluate('(()=>{const a=[...document.querySelectorAll("[data-marketing-v2-slot] a")].find(e=>(e.textContent==='+JSON.stringify(label)+'||('+JSON.stringify(label)+'==="Ver promoción"&&e.hasAttribute("data-marketing-v2-banner-link"))));if(!a)return null;a.scrollIntoView({block:"center"});const r=a.getBoundingClientRect();return{x:r.left+r.width/2,y:r.top+r.height/2}})()');
    assert.ok(xy);await cdp("Input.dispatchMouseEvent",{type:"mousePressed",...xy,button:"left",clickCount:1});await cdp("Input.dispatchMouseEvent",{type:"mouseReleased",...xy,button:"left",clickCount:1});
   };
   await cdp("Page.navigate",{url});await imageWidth(720);
   await wait(1300);assert.deepEqual(await names(),[],"headless/hidden browser emits no event");
   await cdp("Network.enable");await cdp("Network.setUserAgentOverride",{userAgent:"Mozilla/5.0 QA Publisher Chromium"});
   await cdp("Page.addScriptToEvaluateOnNewDocument",{source:"Object.defineProperty(navigator,'webdriver',{get:()=>false});"});
   await cdp("Page.navigate",{url});await imageWidth(720);
   assert.equal(await evaluate('document.querySelector("[data-marketing-v2-slot] a")?.getAttribute("href")'),"https://partner.example/piece-only");
   assert.equal(await evaluate('document.querySelector("[data-marketing-v2-slot] a")?.rel'),"sponsored noopener noreferrer");
   await wait(1250);assert.deepEqual(await names(),[],"opacity zero must not count");
   await assertCompact(false);
   await evaluate('document.getElementById("qa-publisher-hidden").remove();document.querySelector("[data-marketing-v2-slot] img").scrollIntoView({block:"center"})');
   await eventually(async()=>(await names()).includes("partner_promotion_impression"),"real stored impression",6000);
   await evaluate('document.querySelector("[data-marketing-v2-slot] a").click()');await wait(200);
   assert.deepEqual(await names(),["partner_promotion_impression"],"untrusted click denied");
   const initialImage=await evaluate('document.querySelector("[data-marketing-v2-slot] img")?.src');
   await wait(16000);
   assert.ok(revalidatedAssets>=1,"authenticated renewal reauthorizes bytes");
   assert.equal(await evaluate('document.querySelector("[data-marketing-v2-slot] img")?.src'),initialImage);
   await clickLink("Ver promoción");await eventually(async()=>(await names()).includes("partner_promotion_click"),"real stored late authenticated click",4000);
   await clickLink("Ver promoción");await wait(150);assert.deepEqual(await names(),["partner_promotion_impression","partner_promotion_click"]);
   await publisher.withdraw();
   await clickLink("Consultar condiciones");await wait(400);
   assert.deepEqual(await names(),["partner_promotion_impression","partner_promotion_click"],"withdrawal blocks next event");
   await cdp("Page.navigate",{url});await imageWidth(720);
   await evaluate('document.getElementById("qa-publisher-hidden").remove()');
   await wait(1300);await clickLink("Ver promoción");await wait(250);
   assert.deepEqual(await names(),["partner_promotion_impression","partner_promotion_click"],"display without measurement remains usable");
   await click("Ruta excluida");await noImage();assert.equal(await evaluate('document.querySelector("article")?.textContent.includes("Contenido editorial sintético")'),true);
   console.log("PASS: B06 actual Chromium publisher links, hidden impression denial, trusted click, dedup, withdrawal and editorial access");
   console.log("PASS: B06 real Chromium authenticated late click across fresh leases, same verified image and no duplicate events");
   return;
  }
  await cdp("Page.navigate",{url:"http://127.0.0.1:5173/tests/fixtures/marketing-v2-page-browser.html"});
  await imageWidth(970);assert.equal(pages,1);await shot("page-desktop",1440,1000,false);
  await click("Móvil");await imageWidth(640);assert.equal(pages,2);await shot("page-mobile",390,844,true);
  await click("Ruta excluida");await noImage();await eventually(()=>pages===3,"excluded request");assert.equal(await evaluate('document.querySelectorAll("[data-legacy-surface]").length'),0);
  await click("Página larga");await imageWidth(640);assert.equal(pages,4);
  shortWindow=true;await click("Escritorio");await imageWidth(970);assert.equal(pages,5);await noImage();
  await click("OFF");await wait(250);assert.equal(pages,5);await noImage();
  owner(["-c","update marketing_v2_private.publication_control set emergency_off=true"]);
  await click("V2");await eventually(()=>pages===6,"emergency request");await noImage();assert.equal(await evaluate('document.querySelectorAll("[data-legacy-surface]").length'),0);
  owner(["-c","update marketing_v2_private.publication_control set emergency_off=false"]);
  shortWindow=false;
  await click("OFF");await noImage();
  await evaluate("window.__QA_DELAY_DESKTOP_ASSET=true");
  await click("V2");await eventually(()=>evaluate("window.__QA_DELAYING===true"),"old desktop asset delayed");
  await click("Móvil");await imageWidth(640);await wait(1700);
  assert.equal(await evaluate('document.querySelector("[data-marketing-v2-slot] img")?.naturalWidth===640'),true,"late old response must not erase current page");
  assert.equal(pages,8);

  // Real DOM sensor on selected synthetic mobile creative; no telemetry network or SDK.
  // Actual localhost gate denies; counterfactual production context is injected only in this harness.
  await evaluate('document.querySelector("[data-marketing-v2-slot]").scrollIntoView({block:"center"})');
  assert.equal(await evaluate('(async()=>{const {createPageTelemetry,selectionMetaFromProjection}=await import("/src/lib/marketing-v2/analytics.ts");const {observePromotionVisibility}=await import("/src/lib/marketing-v2/analytics-visibility.ts");const projection=window.__QA_PAGE_PROJECTION;const meta=selectionMetaFromProjection(projection.pieces[0],"article","mobile",projection.validUntil,Date.now());if(!meta)return false;const el=document.querySelector("[data-marketing-v2-slot]"),img=el.querySelector("img");const env={enabled:true,consent:true,host:location.hostname,protocol:location.protocol,preview:true,development:true,bot:false,eligible:true};const events=[];const tracker=createPageTelemetry({environment:()=>env,wallNow:()=>Date.now(),monotonicNow:()=>performance.now(),newId:()=>crypto.randomUUID(),emit:e=>events.push(e)});let last=false;const stop=observePromotionVisibility(el,img,v=>{last=v.rendered&&v.documentVisible&&v.imageReady&&v.ratio>=0.5;tracker.sample(meta,v);});const onClick=e=>tracker.click(meta,"affiliate",{trusted:e.isTrusted,visible:last});el.addEventListener("click",onClick);window.__QA_ANALYTICS={env,events,el,tracker,stop:()=>{stop();el.removeEventListener("click",onClick);tracker.dispose();}};return true})()'),true);
  const count=()=>evaluate("window.__QA_ANALYTICS.events.length");
  await wait(1200);assert.equal(await count(),0,"localhost and preview excluded");
  await evaluate('Object.assign(window.__QA_ANALYTICS.env,{host:"sharkania.com",protocol:"https:",preview:false,development:false});window.__QA_ANALYTICS.el.style.visibility="hidden"');
  await wait(1200);assert.equal(await count(),0,"hidden image excluded");
  await evaluate('window.__QA_ANALYTICS.el.style.visibility="visible"');await wait(400);
  await evaluate('window.__QA_ANALYTICS.el.style.opacity="0"');await wait(400);
  await evaluate('window.__QA_ANALYTICS.el.style.opacity="1"');await wait(500);assert.equal(await count(),0,"interrupted visibility is not continuous");
  await eventually(async()=>await count()===1,"visible impression",4000);
  const xy=await evaluate('(()=>{const r=window.__QA_ANALYTICS.el.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()');
  await evaluate("window.__QA_ANALYTICS.el.click()");assert.equal(await count(),1,"untrusted DOM click denied");
  for(let i=0;i<2;i++){await cdp("Input.dispatchMouseEvent",{type:"mousePressed",...xy,button:"left",clickCount:1});await cdp("Input.dispatchMouseEvent",{type:"mouseReleased",...xy,button:"left",clickCount:1});}
  await eventually(async()=>await count()===2,"trusted click");await wait(250);
  assert.deepEqual(await evaluate("window.__QA_ANALYTICS.events.map(e=>e.event)"),["partner_promotion_impression","partner_promotion_click"]);
  assert.equal(await evaluate("window.__QA_ANALYTICS.events[0].event_id===window.__QA_ANALYTICS.events[1].properties.impression_id"),true);
  assert.equal(await evaluate('window.__QA_ANALYTICS.events[0].properties.partner==="qa-projection"&&window.__QA_ANALYTICS.events[0].properties.campaign_revision===1&&window.__QA_ANALYTICS.events[0].properties.creative_revision===1'),true);
  await evaluate("window.__QA_ANALYTICS.env.consent=false;window.__QA_ANALYTICS.tracker.withdrawConsent();window.__QA_ANALYTICS.stop()");
  console.log("PASS: real Chromium DOM visibility, localhost exclusion, continuous threshold, hidden/opacity reset, trusted click and dedup, projected versions, synthetic sink only");

  console.log("PASS: isolated loopback page/asset HTTP, real Chromium shared page request, desktop/mobile native images, expiry, excluded route, OFF, no legacy fallback and stale navigation isolation");
  const directoryImages=()=>eventually(()=>evaluate('document.querySelectorAll("[data-marketing-v2-directory] img").length===2&&[...document.querySelectorAll("[data-marketing-v2-directory] img")].every(i=>i.naturalWidth===720&&i.naturalHeight===405)'),"two real directory images");
  await click("Directorio");await directoryImages();assert.equal(pages,9);
  await shot("directory-mobile",390,844,true);
  await click("Escritorio");await directoryImages();assert.equal(pages,10);await shot("directory-desktop",1440,1000,false);
  await click("OFF");await noImage();assert.equal(pages,10);
  console.log("PASS: isolated directory renders two eligible private cards in one shared page request on mobile and desktop; OFF, no active links");
  // New delta: exact protected Pages handler + bounded client + existing React preview.
  // Existing unredacted telemetry harness above is independent and unchanged.
  assert.equal(typeof protectedTransport,"function");
  await cdp("Page.navigate",{url:"http://127.0.0.1:5173/tests/fixtures/marketing-v2-page-browser.html?protected=1"});
  await imageWidth(970);assert.equal(protectedPages,1);
  await click("Móvil");await imageWidth(640);assert.equal(protectedPages,2);
  await click("Directorio");await directoryImages();assert.equal(protectedPages,3);
  assert.equal(await evaluate('document.querySelectorAll("[data-marketing-v2-slot] a").length'),0);
  await click("Ruta excluida");await noImage();assert.equal(protectedPages,3);
  owner(["-c","update marketing_v2_private.publication_control set emergency_off=true"]);
  try{
   await click("Directorio");await eventually(()=>protectedPages===4,"protected emergency request");
   await wait(300);await noImage();
   assert.equal(await evaluate('document.querySelectorAll("[data-legacy-surface]").length'),0);
  }finally{owner(["-c","update marketing_v2_private.publication_control set emergency_off=false"]);}
  console.log("PASS: B06 actual protected HTTP adapter in Chromium with local Auth/SQL/private PNG, desktop/mobile/directory, excluded path, emergency OFF and no active links");
 }finally{
  if(socket)socket.close();if(chrome){chrome.kill("SIGTERM");await wait(300);}if(vite)await vite.close();if(server)await new Promise(r=>server.close(()=>r()));rmSync(root,{recursive:true,force:true});
 }
}
