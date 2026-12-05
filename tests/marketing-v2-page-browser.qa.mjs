import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {randomUUID} from "node:crypto";
import {startLocalProjectionServer} from "../scripts/marketing-v2-local/projection-http.mjs";
export async function runProjectionBrowserQA({resolve,gate,owner}){
 const token=randomUUID(),handle=Object.freeze({synthetic:true});
 let pages=0,shortWindow=false,server,vite,chrome,socket;
 const root=mkdtempSync(join(tmpdir(),"marketing-v2-page-browser-")),artifacts=process.env.QA_MARKETING_SCREENSHOTS??join(root,"screens");
 mkdirSync(artifacts,{recursive:true});
 const wait=ms=>new Promise(r=>setTimeout(r,ms));
 async function eventually(fn,label,ms=30000){const until=Date.now()+ms;while(Date.now()<until){try{const r=await fn();if(r)return r;}catch{}await wait(100);}throw Error("Timeout: "+label);}
 try{
  server=await startLocalProjectionServer({resolveSession:async t=>t===token?handle:null,resolvePage:async(p,d,h)=>{assert.equal(h,handle);pages++;const data=await resolve(p,d,h);return shortWindow&&data.validUntil?{...data,validUntil:new Date(Math.min(Date.parse(data.validUntil),Date.now()+3000)).toISOString()}:data;},readAsset:gate});
  const query="?path=%2Fnoticias%2Fqa&device=desktop",base="http://127.0.0.1:54324";
  assert.equal((await fetch(base+"/page"+query)).status,403);
  assert.equal((await fetch(base+"/page"+query+"&country=XY",{headers:{Authorization:"Bearer "+token}})).status,400);
  assert.equal((await fetch(base+"/page"+query,{headers:{Authorization:"Bearer "+token,Origin:"https://evil.example"}})).status,403);
  assert.equal(pages,0);
  const {createServer}=await import("vite");
  vite=await createServer({mode:"development",server:{host:"127.0.0.1",port:5173,strictPort:true,proxy:{"^/__marketing-v2-page/":{target:base,changeOrigin:true,rewrite:p=>p.replace(/^\/__marketing-v2-page/,"")}}}});await vite.listen();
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
  console.log("PASS: isolated loopback page/asset HTTP, real Chromium shared page request, desktop/mobile native images, expiry, excluded route, OFF, no legacy fallback and stale navigation isolation");
 }finally{
  if(socket)socket.close();if(chrome){chrome.kill("SIGTERM");await wait(300);}if(vite)await vite.close();if(server)await new Promise(r=>server.close(()=>r()));rmSync(root,{recursive:true,force:true});
 }
}
