// Isolated real Chromium, actual component/ProtectedRoute and local JWT, no extra JS dependency.
import assert from "node:assert/strict";
import {randomUUID,randomBytes} from "node:crypto";
import {spawn,spawnSync} from "node:child_process";
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {createClient} from "@supabase/supabase-js";
import {startLocalCreativeServer} from "../scripts/marketing-v2-local/http.mjs";
assert.equal(process.env.GITHUB_ACTIONS,"true");
const url=process.env.QA_SUPABASE_URL,anonKey=process.env.QA_SUPABASE_ANON_KEY,serviceKey=process.env.QA_SUPABASE_SERVICE_ROLE_KEY;
assert.equal(url,"http://127.0.0.1:54321");assert.ok(anonKey&&serviceKey&&anonKey!==serviceKey);
const python=process.env.QA_MARKETING_PYTHON,opts={auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false}};
const svc=createClient(url,serviceKey,opts);
const ok=r=>{assert.ok(!r.error,r.error?.message);return r.data;};
async function identity(role){
 const email=randomUUID()+"@example.test",password=randomUUID()+"Aa9!";
 const u=ok(await svc.auth.admin.createUser({email,password,email_confirm:true,user_metadata:{role:"super_admin"}})).user;
 ok(await svc.from("profiles").insert({id:u.id,role}));
 const c=createClient(url,anonKey,opts);ok(await c.auth.signInWithPassword({email,password}));
 return {email,password,c};
}
const admin=await identity("super_admin"),player=await identity("player");
const root=mkdtempSync(join(tmpdir(),"marketing-v2-browser-")),artifacts=process.env.QA_MARKETING_SCREENSHOTS??join(root,"screens");
mkdirSync(artifacts,{recursive:true});
const file=join(root,"creative.png"),mobileFile=join(root,"creative-mobile.png");
const image=spawnSync(python,["-c","from PIL import Image;import sys;Image.new('RGB',(970,250),(28,120,140)).save(sys.argv[1])",file]);
assert.equal(image.status,0);
assert.equal(spawnSync(python,["-c","from PIL import Image;import sys;Image.new(\'RGB\',(640,200),(28,120,140)).save(sys.argv[1])",mobileFile]).status,0);
process.env.VITE_SUPABASE_URL=url;process.env.VITE_SUPABASE_ANON_KEY=anonKey;
process.env.VITE_MARKETING_V2_DRAFTS="true";process.env.VITE_MARKETING_V2_ADVANCED="true";
const {createServer}=await import("vite");
let gateway,vite,chrome,socket;
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function eventually(fn,label,ms=30000){
 const until=Date.now()+ms;while(Date.now()<until){try{const r=await fn();if(r)return r;}catch{}await wait(150);}throw new Error("Timeout: "+label);
}
try{
 gateway=await startLocalCreativeServer({url,anonKey,serviceKey,operationSecret:randomBytes(32),python});
 vite=await createServer({mode:"development",server:{host:"127.0.0.1",port:5173,strictPort:true}});
 await vite.listen();
 const version=spawnSync("google-chrome",["--version"],{encoding:"utf8"});assert.equal(version.status,0,"Chrome required in CI runner");
 chrome=spawn("google-chrome",["--headless=new","--no-sandbox","--disable-dev-shm-usage","--disable-background-networking","--no-first-run","--no-default-browser-check","--remote-debugging-address=127.0.0.1","--remote-debugging-port=9222","--user-data-dir="+join(root,"profile"),"--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1","about:blank"],{stdio:"ignore"});
 const tab=await eventually(async()=>{const r=await fetch("http://127.0.0.1:9222/json/list");return (await r.json()).find(t=>t.type==="page");},"Chrome debugger");
 assert.equal(new URL(tab.webSocketDebuggerUrl).hostname,"127.0.0.1");
 socket=new WebSocket(tab.webSocketDebuggerUrl);
 await new Promise((resolve,reject)=>{socket.addEventListener("open",resolve,{once:true});socket.addEventListener("error",reject,{once:true});});
 const calls=new Map();let serial=0;
 socket.addEventListener("message",e=>{const m=JSON.parse(e.data);const cb=calls.get(m.id);if(cb){calls.delete(m.id);clearTimeout(cb.timer);m.error?cb.reject(new Error("CDP command failed")):cb.resolve(m.result);}});
 const cdp=(method,params={})=>new Promise((resolve,reject)=>{const id=++serial;const timer=setTimeout(()=>{calls.delete(id);reject(new Error("CDP timeout "+method));},15000);calls.set(id,{resolve,reject,timer});socket.send(JSON.stringify({id,method,params}));});
 const evaluate=async expression=>{const r=await cdp("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw new Error("Browser evaluation failed");return r.result?.value;};
 const has=txt=>eventually(()=>evaluate("document.body.innerText.includes("+JSON.stringify(txt)+")"),txt);
 const click=async txt=>{assert.equal(await evaluate("(()=>{const b=[...document.querySelectorAll('button')].find(x=>x.textContent.trim()==="+JSON.stringify(txt)+");if(!b||b.disabled)return false;b.click();return true})()"),true,"Click "+txt);};
 const set=async(label,value)=>{assert.equal(await evaluate("(()=>{const l=[...document.querySelectorAll('label')].find(x=>x.textContent.trim().startsWith("+JSON.stringify(label)+"));const x=l?.querySelector('input,select');if(!x||x.disabled)return false;const p=x.tagName==='SELECT'?HTMLSelectElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(p,'value').set.call(x,"+JSON.stringify(value)+");x.dispatchEvent(new Event(x.tagName==='SELECT'?'change':'input',{bubbles:true}));return true})()"),true,"Field "+label);};
 const login=async who=>{await set("QA email",who.email);await set("QA password",who.password);await click("QA login");};
 await cdp("Page.enable");await cdp("Runtime.enable");await cdp("DOM.enable");
 const route="http://127.0.0.1:5173/tests/fixtures/marketing-v2-browser.html";
 await cdp("Emulation.setDeviceMetricsOverride",{width:1440,height:1000,deviceScaleFactor:1,mobile:false});
 await cdp("Page.navigate",{url:route});
 await has("QA login");assert.equal(await evaluate("!!document.querySelector('[aria-label=\"Editor avanzado V2\"]')"),false);
 await login(player);await has("QA access denied");assert.equal(await evaluate("!!document.querySelector('[aria-label=\"Editor avanzado V2\"]')"),false);
 await click("QA logout");await cdp("Page.navigate",{url:route});await has("QA login");await login(admin);await has("Centro de promociones V2 · Editor persistente");
 await click("Consultar catálogo");await has("Catálogo consultado");await set("Sala","wptglobal");await set("Título","QA browser draft");await click("Guardar borrador");await has("Borrador guardado");
 await set("Texto alternativo","Synthetic image");const doc=await cdp("DOM.getDocument");const input=await cdp("DOM.querySelector",{nodeId:doc.root.nodeId,selector:'input[type="file"]'});
 assert.ok(input.nodeId);await cdp("DOM.setFileInputFiles",{nodeId:input.nodeId,files:[file]});await click("Guardar creatividad privada");await has("Creatividad privada guardada");
 await click("Previsualizar v2");await has("Vista previa privada");
 await eventually(()=>evaluate("document.querySelector('img[alt=\"Synthetic image\"]')?.naturalWidth===970"),"Decoded browser preview");
 async function shot(name,width,height,mobile){
  await cdp("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile});await wait(250);
  assert.equal(await evaluate("document.documentElement.scrollWidth<=innerWidth+1"),true,name+" layout overflow");
  await evaluate(`document.querySelector('img[alt^="Synthetic image"]')?.scrollIntoView({block:'center'})`);await wait(300);
  const s=await cdp("Page.captureScreenshot",{format:"png",captureBeyondViewport:false});
  writeFileSync(join(artifacts,name+".png"),Buffer.from(s.data,"base64"));
 }
 await shot("editor-desktop",1440,1000,false);
 assert.equal(await evaluate("document.querySelector(\'input[type=file]\').value"),"");
 await cdp("Emulation.setDeviceMetricsOverride",{width:390,height:844,deviceScaleFactor:1,mobile:true});
 await set("Dispositivo","mobile");await set("Texto alternativo","Synthetic image mobile");
 const mobileDoc=await cdp("DOM.getDocument"),mobileInput=await cdp("DOM.querySelector",{nodeId:mobileDoc.root.nodeId,selector:'input[type="file"]'});
 await cdp("DOM.setFileInputFiles",{nodeId:mobileInput.nodeId,files:[mobileFile]});await click("Guardar creatividad privada");await has("Creatividad privada guardada. Revisión 3.");await click("Previsualizar v3");await has("Vista previa privada");
 await eventually(()=>evaluate(`document.querySelector('img[alt="Synthetic image mobile"]')?.naturalWidth===640`),"Native mobile preview");
 await shot("editor-mobile",390,844,true);
 const campaign=ok(await admin.c.from("marketing_campaigns").select("id,revision").eq("title","QA browser draft").single());assert.equal(campaign.revision,3);
 await cdp("Page.navigate",{url:route});await has("Centro de promociones V2 · Editor persistente");await click("Consultar catálogo");await has("Catálogo consultado");
 await set("Campañas guardadas",campaign.id);await has("Versión guardada consultada");await click("Previsualizar v2");await has("Vista previa privada");
 const payload={title:"Concurrent server edit",partner:"wptglobal",summary:"",sourceUrl:"",destinationUrl:"",startsAt:"",endsAt:"",reviewDueAt:"",placements:[]};
 assert.equal(ok(await admin.c.rpc("marketing_save_advanced_draft",{p_id:campaign.id,p_expected_revision:3,p_payload:payload})).revision,4);
 await set("Título","Unsaved local edit");await click("Guardar borrador");await has("Conflicto de revisión");
 await click("Conservar copia y recargar revisión");await has("Versión guardada abierta");assert.equal(await evaluate("[...document.querySelectorAll('option')].some(o=>o.textContent.includes('Unsaved local edit (copia de conflicto)'))"),true);
 await click("Consultar catálogo");await has("Catálogo consultado");assert.equal(await evaluate("[...document.querySelectorAll('option')].some(o=>o.textContent.includes('Unsaved local edit (copia de conflicto)'))"),true);
 await click("Simular importación");await has("Simulación terminada");await has("0 escrituras · 0 aprobadas");
 const after=ok(await admin.c.from("marketing_campaigns").select("revision,status").eq("id",campaign.id).single());assert.deepEqual(after,{revision:4,status:"draft"});
 await set("Motivo de pausa o archivo","Synthetic QA pause");await click("Pausar");await has("Estado: Pausada");await set("Motivo de pausa o archivo","Synthetic QA archive");await click("Archivar");await has("Estado: Archivada");
 const end=ok(await admin.c.from("marketing_campaigns").select("revision,status").eq("id",campaign.id).single());assert.deepEqual(end,{revision:6,status:"archived"});
 assert.equal(ok(await admin.c.from("marketing_creatives").select("id").eq("campaign_id",campaign.id)).length,2);
 console.log("PASS: real Chromium admin/normal/anon guard, save, upload, reload, preview, conflict copy, dry-run, pause/archive, desktop/mobile layout");
}finally{
 if(socket)socket.close();if(chrome){chrome.kill("SIGTERM");await wait(300);}
 if(vite)await vite.close();if(gateway)await new Promise(r=>gateway.close(()=>r()));
 rmSync(root,{recursive:true,force:true});
}
