// Isolated real Chromium, actual component/ProtectedRoute and local JWT, no extra JS dependency.
import assert from "node:assert/strict";
import {randomUUID,randomBytes} from "node:crypto";
import {spawn,spawnSync,execFileSync} from "node:child_process";
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {createClient} from "@supabase/supabase-js";
import {startLocalCreativeServer} from "../scripts/marketing-v2-local/http.mjs";
assert.equal(process.env.GITHUB_ACTIONS,"true");
const url=process.env.QA_SUPABASE_URL,anonKey=process.env.QA_SUPABASE_ANON_KEY,serviceKey=process.env.QA_SUPABASE_SERVICE_ROLE_KEY;
assert.equal(url,"http://127.0.0.1:54321");assert.ok(anonKey&&serviceKey&&anonKey!==serviceKey);
const finalQA=process.env.QA_MARKETING_FINAL_BROWSER==="true";
const editorialQA=finalQA&&process.env.QA_MARKETING_EDITORIAL_BROWSER==="true";
const reviewedQA=process.env.QA_MARKETING_REVIEWED_BROWSER?JSON.parse(process.env.QA_MARKETING_REVIEWED_BROWSER):null;
if(reviewedQA){assert.ok(finalQA&&editorialQA);for(const key of ["campaign","desktop","mobile"])assert.match(reviewedQA[key],/^[a-f0-9-]{36}$/);assert.equal(reviewedQA.path,"/sistema-elo");}
const gates=enabled=>{assert.ok(finalQA);execFileSync("psql",["-X","-qAt","-h","127.0.0.1","-p","55432","-U","postgres","-d","postgres","-v","ON_ERROR_STOP=1","-c","update marketing_v2_private.editor_control set enabled="+enabled+" where singleton; update marketing_v2_private.upload_control set enabled="+enabled+" where singleton;"],{env:{...process.env,PGPASSWORD:"postgres"}});};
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
if(finalQA)process.env.VITE_MARKETING_V2_SELECTION="true";
if(editorialQA)process.env.VITE_MARKETING_V2_EDITORIAL="true";
if(reviewedQA)process.env.VITE_MARKETING_V2_PUBLIC_TRANSPORT="true";
const {createServer}=await import("vite");
let gateway,vite,chrome,socket;
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function eventually(fn,label,ms=30000){
 const until=Date.now()+ms;while(Date.now()<until){try{const r=await fn();if(r)return r;}catch{}await wait(150);}throw new Error("Timeout: "+label);
}
try{
 if(finalQA)gates(true);else gateway=await startLocalCreativeServer({url,anonKey,serviceKey,operationSecret:randomBytes(32),python});
 vite=await createServer({mode:"development",server:{host:"127.0.0.1",port:5173,strictPort:true,...(finalQA?{proxy:{"^/__marketing-v2/":{target:url,changeOrigin:true,rewrite:path=>path.replace(/^\/__marketing-v2/,"/functions/v1/marketing-v2-creative"),configure:proxy=>proxy.on("proxyReq",request=>{request.setHeader("Origin","https://sharkania.com");request.setHeader("apikey",anonKey);})}}}:{})}});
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
 const set=async(label,value)=>{assert.equal(await evaluate("(()=>{const l=[...document.querySelectorAll('label')].find(x=>x.textContent.trim().startsWith("+JSON.stringify(label)+"));const x=l?.querySelector('input,select,textarea');if(!x||x.matches(':disabled'))return false;const p=x.tagName==='SELECT'?HTMLSelectElement.prototype:x.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(p,'value').set.call(x,"+JSON.stringify(value)+");x.dispatchEvent(new Event(x.tagName==='SELECT'?'change':'input',{bubbles:true}));return true})()"),true,"Field "+label);};
 const login=async who=>{await set("QA email",who.email);await set("QA password",who.password);await click("QA login");};
 await cdp("Page.enable");await cdp("Runtime.enable");await cdp("DOM.enable");
 const route="http://127.0.0.1:5173/tests/fixtures/marketing-v2-browser.html";
 await cdp("Emulation.setDeviceMetricsOverride",{width:1440,height:1000,deviceScaleFactor:1,mobile:false});
 if(reviewedQA){
  // Uses real admin editor panels and GoTrue/PostgREST, no image upload or
  // hosted traffic. All rows are the caller's explicitly synthetic lifecycle.
  const {campaign,desktop,mobile,path}=reviewedQA;
  const read=async()=>ok(await admin.c.rpc("marketing_read_surface_review",{p_path:path}));
  const state=async()=>ok(await admin.c.from("marketing_campaigns").select("revision,status").eq("id",campaign).single());
  const proposal=async()=>ok(await admin.c.rpc("marketing_read_surface_proposal",{p_campaign:campaign,p_expected_revision:(await state()).revision,p_path:path}));
  const checkbox=async(label,checked)=>assert.equal(await evaluate("(()=>{const l=[...document.querySelectorAll('label')].find(x=>x.textContent.trim().startsWith("+JSON.stringify(label)+"));const c=l?.querySelector('input[type=checkbox]');if(!c||c.matches(':disabled'))return null;if(c.checked!=="+checked+")c.click();return c.checked})()"),checked,label);
  const disabled=txt=>evaluate("(()=>{const b=[...document.querySelectorAll('button')].find(x=>x.textContent.trim()==="+JSON.stringify(txt)+");return !!b&&b.matches(':disabled')})()");
  const editor=async()=>{await cdp("Page.navigate",{url:route});await has("Centro de promociones V2 · Editor persistente");await has("Catálogo consultado");await set("Campañas guardadas",campaign);await has("Versión guardada consultada");};
  const approvalTrace=[];
  await cdp("Network.enable");
  socket.addEventListener("message",e=>{const m=JSON.parse(e.data);if(m.method==="Network.responseReceived"){const u=new URL(m.params.response.url);if(u.origin===url&&u.pathname.startsWith("/rest/v1/marketing_"))approvalTrace.push({path:u.pathname,status:m.params.response.status});else if(u.origin===url&&u.pathname.startsWith("/rest/v1/rpc/marketing_"))approvalTrace.push({path:u.pathname,status:m.params.response.status});}});
  async function approvalDiagnostics(){
   const current=await state();
   const results=await Promise.all([
    admin.c.from("marketing_campaigns").select("id,title,revision,status,source_url,destination_url,starts_at,ends_at,review_due_at,disclosure,marketing_partners(slug)").eq("id",campaign).single(),
    admin.c.from("marketing_assignments").select("id,placement_key,content_id,desktop_creative_id,mobile_creative_id,explicit_device_selection").eq("campaign_id",campaign).limit(201),
    admin.c.from("marketing_creatives").select("id,alt,editorial_title,editorial_source_url,editorial_destination_url,editorial_review_by,editorial_verified_on").eq("campaign_id",campaign).limit(101),
    admin.c.from("marketing_market_permissions").select("country_code,advertising,evidence_url").eq("campaign_id",campaign).limit(101),
    admin.c.rpc("marketing_read_surface_publication_contexts",{p_campaign:campaign,p_expected_revision:current.revision})
   ]);
   return {revision:current.revision,status:current.status,api:results.map((r,i)=>({query:["campaign","assignments","creatives","markets","contexts"][i],error:r.error?{code:r.error.code,message:r.error.message}:null,shape:Array.isArray(r.data)?"array:"+r.data.length:typeof r.data})),contexts:results[4].error?null:results[4].data,dom:await evaluate("(()=>{const d=[...document.querySelectorAll('details')].find(x=>x.querySelector('summary')?.textContent.includes('Publicación V2 · autorización y estado'));const s=d?.querySelector('select');return {open:d?.open,selected:s?.value,fieldset:!!d?.querySelector('fieldset'),status:[...document.querySelectorAll('[aria-live=polite],[role=alert]')].map(x=>x.textContent.trim()).filter(Boolean).slice(-8)}})()"),network:approvalTrace.slice(-20)};
  }
  const approval=async()=>{approvalTrace.length=0;await cdp("Page.navigate",{url:route+"?mode=partners"});await has("Centro de promociones V2 · Editor persistente");await has("Catálogo consultado");await evaluate("Array.from(document.querySelectorAll('summary')).find(x=>x.textContent.includes('Publicación V2 · autorización y estado')).click()");await click("Consultar campañas");await eventually(()=>evaluate("(()=>{const s=[...document.querySelectorAll('label')].find(l=>l.textContent.trim().startsWith('Campaña guardada'))?.querySelector('select');return !!s&&!s.matches(':disabled')&&[...s.options].some(o=>o.value==="+JSON.stringify(campaign)+")})()"),"publication catalog");await set("Campaña guardada",campaign);try{await has("Asignaciones y piezas exactas");}catch(error){console.error("Reviewed admin approval diagnostic",JSON.stringify(await approvalDiagnostics()));throw error;}};
  const fillApproval=async()=>{await set("Países expresamente autorizados","XY");await set("Fuente HTTPS que acredita","https://source.example/approval");await set("Aviso de afiliación","Synthetic disclosure");await set("Motivo y referencia de aprobación","Synthetic reviewed browser approval");await checkbox("Confirmo que he revisado y autorizado expresamente",true);};
  await cdp("Page.navigate",{url:route});await has("QA login");await login(admin);await has("Catálogo consultado");
  await set("Campañas guardadas",campaign);await has("Versión guardada consultada");
  const baseline=await state();assert.equal(baseline.status,"draft");assert.equal(await read(),null);
  await click("Revisar contextos de otras ubicaciones");await set("Ruta canónica de Sharkania",path);await click("Consultar ruta");await has("Sin revisión previa");
  await checkbox("Confirmo pertinencia educativa",true);await set("Evidencia editorial HTTPS","https://source.example/review");
  const due=Object.fromEntries(new Intl.DateTimeFormat("en-GB",{timeZone:"America/Santiago",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(new Date(Date.now()+86400000)).map(({type,value})=>[type,value]));
  await set("Revisar antes de",due.year+"-"+due.month+"-"+due.day+"T"+due.hour+":"+due.minute);
  await set("Motivo de revisión","Synthetic browser context");
  assert.equal(await disabled("Guardar revisión editorial privada"),true);
  await checkbox("Confirmo que comprobé la ruta",true);await click("Guardar revisión editorial privada");await has("Revisión guardada. No se publicó");
  assert.equal((await read()).revision,1);assert.deepEqual(await state(),baseline);
  await click("Cerrar y descartar cambios locales");
  async function openProposal(){await click("Asignar imágenes a contextos revisados");await set("Ruta exacta",path);await click("Consultar propuesta");await has("Contexto y propuesta consultados");}
  async function saveProposal(pc,phone){await set("Prioridad","30");await set("PC (728",pc??"");await set("Móvil (320",phone??"");await set("Motivo y evidencia","Synthetic exact assignment");assert.equal(await disabled("Guardar propuesta específica"),true);await checkbox("Confirmo el contenido exacto",true);await click("Guardar propuesta específica");await has("Propuesta contextual guardada");const r=await proposal();assert.equal(r.proposal.desktop,pc);assert.equal(r.proposal.mobile,phone);assert.equal(r.proposal.contextRevision,r.contextRevision);}
  await openProposal();await saveProposal(desktop,mobile);
  await saveProposal(null,mobile);await saveProposal(desktop,mobile);await click("Cerrar propuestas");
  await click("Revisar contextos de otras ubicaciones");await set("Ruta canónica de Sharkania",path);await click("Consultar ruta");await has("Revisión 1 · Registrada");
  await set("Motivo de revisión","Synthetic explicit revision");await checkbox("Confirmo que comprobé la ruta",true);await click("Guardar revisión editorial privada");await has("Revisión 2 · Registrada");
  assert.equal((await read()).revision,2);assert.equal((await proposal()).proposal.contextRevision,1);
  await click("Cerrar y descartar cambios locales");
  await approval();await has("Sin vínculo vigente");await fillApproval();assert.equal(await disabled("Aprobar para publicación"),true);
  assert.equal((await state()).status,"draft");
  await editor();await openProposal();await has("La revisión editorial cambió desde la asignación");await saveProposal(desktop,mobile);await click("Cerrar propuestas");
  await approval();await has("Contexto revisado v2");await fillApproval();assert.equal(await disabled("Aprobar para publicación"),false);
  await evaluate("window.confirm=()=>true");await click("Aprobar para publicación");await has("Estado de publicación guardado");
  assert.equal((await state()).status,"approved");
  await eventually(()=>evaluate("(()=>{const s=[...document.querySelectorAll('label')].find(l=>l.textContent.trim().startsWith('Campaña guardada'))?.querySelector('select');return !!s&&!s.matches(':disabled')&&[...s.options].some(o=>o.value==="+JSON.stringify(campaign)+")})()"),"publication catalog");await set("Campaña guardada",campaign);await has("Aprobada · revisión");await set("Motivo y referencia de aprobación","Synthetic pause after approved");await checkbox("Confirmo el cambio de estado",true);
  assert.equal(await evaluate("(()=>{const d=[...document.querySelectorAll('details')].find(x=>x.querySelector('summary')?.textContent.includes('Publicación V2 · autorización y estado'));const b=[...d.querySelectorAll('button')].find(x=>x.textContent.trim()==='Pausar');if(!b||b.matches(':disabled'))return false;b.click();return true})()"),true);
  await has("Estado de publicación guardado");assert.equal((await state()).status,"paused");
  console.log("PASS: real Chromium reviewed admin review, PC/mobile exact proposal, explicit empty, stale approval blocked, explicit rebind, actual approval and pause with synthetic data");
 }else if(finalQA){
  // Isolated real Chromium, real JWT/SQL; Vite proxies only the existing local endpoint to the disposable Edge Runtime.
  const slug="qa-browser-"+randomUUID(),title="QA final "+randomUUID();
  const homeUploadStatuses=[];
  await cdp("Network.enable");
  socket.addEventListener("message",e=>{const m=JSON.parse(e.data);if(m.method==="Network.responseReceived"&&new URL(m.params.response.url).pathname==="/__marketing-v2/creatives")homeUploadStatuses.push(m.params.response.status);});
  const fieldValue=label=>evaluate("(()=>{const l=[...document.querySelectorAll('label')].find(x=>x.textContent.trim().startsWith("+JSON.stringify(label)+"));return l?.querySelector('input,select')?.value})()");
  const imgWidth=alt=>evaluate("Array.from(document.images).find(x=>x.alt==="+JSON.stringify(alt)+")?.naturalWidth??0");
  await cdp("Page.navigate",{url:route+"?mode=partners"});await has("QA login");await login(admin);await has("Partners · catálogo privado");
  await has("Catálogo consultado");await evaluate("Array.from(document.querySelectorAll('summary')).find(x=>x.textContent.includes('Partners · catálogo privado')).click()");await set("Identificador",slug);await set("Nombre","QA private partner");
  await click("Crear partner");await has("Partner guardado");await set("Nombre","QA private partner updated");await click("Actualizar partner");await has("Partner guardado");
  const partner=ok(await admin.c.from("marketing_partners").select("id,name,revision,active,approved_destination_hosts").eq("slug",slug).single());
  assert.equal(partner.name,"QA private partner updated");assert.equal(partner.revision,2);assert.equal(partner.active,false);assert.deepEqual(partner.approved_destination_hosts,[]);
  await cdp("Page.navigate",{url:route});await has("Centro de promociones V2 · Editor persistente");
  await has("Catálogo consultado");
  await set("Sala",slug);await set("Título",title);await set("Resumen factual","Synthetic metadata");
  await set("Fuente oficial HTTPS","https://example.test/source");await set("Destino HTTPS","https://example.test/destination");
  const start=new Date(Math.floor(Date.now()/60000)*60000+86400000).toISOString(),end=new Date(Math.floor(Date.now()/60000)*60000+172800000).toISOString();
  const chileInput=iso=>{const p=Object.fromEntries(new Intl.DateTimeFormat("en-GB",{timeZone:"America/Santiago",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(new Date(iso)).map(({type,value})=>[type,value]));return p.year+"-"+p.month+"-"+p.day+"T"+p.hour+":"+p.minute;};
  await cdp("Emulation.setTimezoneOverride",{timezoneId:"Asia/Tokyo"});
  await set("Inicio oficial",chileInput(start));await set("Fin oficial",chileInput(end));await set("Próxima revisión",chileInput(end));
  // Every proposed placement advertises its actual device-specific upload sizes.
  const expectedSizes=[
   ["Inicio · Destacado","728 × 90","320 × 100"],["Inicio · Directorio","720 × 405","720 × 405"],
   ["Ranking · Bloque informativo","728 × 90","320 × 100"],["Calendario · Bloque informativo","728 × 90","320 × 100"],
   ["Torneo · Bloque informativo","728 × 90","320 × 100"],["Club · Bloque informativo","728 × 90","320 × 100"],
   ["Liga · Bloque informativo","728 × 90","320 × 100"],["Noticias · Directorio","720 × 405","720 × 405"],
   ["Artículo · Mitad","970 × 250","640 × 200"],["Artículo · Final","970 × 250","640 × 200"],
   ["Artículo · Lateral (solo PC)","300 × 250","no disponible"],["Contenido educativo · Final","728 × 90","320 × 100"],
   ["Promociones · Directorio","720 × 405","720 × 405"],["Promoción · Detalle","728 × 90","320 × 100"]
  ].map(([label,pc,mobile])=>label+" (PC: "+pc+" · Celular: "+mobile+")");
  assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('fieldset')).find(f=>f.querySelector('legend')?.textContent==='3. Ubicaciones propuestas · deshabilitadas') ? Array.from(Array.from(document.querySelectorAll('fieldset')).find(f=>f.querySelector('legend')?.textContent==='3. Ubicaciones propuestas · deshabilitadas').querySelectorAll('label')).map(l=>l.textContent.trim()) : []"),expectedSizes);
  assert.equal(await evaluate("(()=>{const l=[...document.querySelectorAll('label')].find(x=>x.textContent.trim()==='Artículo · Mitad (PC: 970 × 250 · Celular: 640 × 200)');const c=l?.querySelector('input[type=checkbox]');if(!c||c.disabled)return false;c.click();return c.checked})()"),true);
  await click("Guardar borrador");await has("Borrador guardado");await has("Artículo · Mitad · Escritorio");
  const campaign=ok(await admin.c.from("marketing_campaigns").select("id,revision,status,source_url,destination_url,starts_at,ends_at,review_due_at").eq("title",title).single());
  assert.equal(campaign.revision,1);assert.equal(campaign.status,"draft");assert.equal(campaign.destination_url,"https://example.test/destination");assert.equal(campaign.source_url,"https://example.test/source");
  for(const [value,expected] of [[campaign.starts_at,start],[campaign.ends_at,end],[campaign.review_due_at,end]])assert.equal(new Date(value).toISOString(),expected);
  const upload=async(device,alt,path,version,width,expectedFormat)=>{
   await set("Dispositivo",device);await set("Texto alternativo",alt);
   if(expectedFormat)await eventually(async()=>await fieldValue("Formato")===expectedFormat&&await fieldValue("Dispositivo")===device&&await fieldValue("Texto alternativo")===alt,"Home upload form settled");
   const doc=await cdp("DOM.getDocument"),input=await cdp("DOM.querySelector",{nodeId:doc.root.nodeId,selector:'input[type="file"]'});
   assert.ok(input.nodeId);await cdp("DOM.setFileInputFiles",{nodeId:input.nodeId,files:[path]});
   const responseStart=homeUploadStatuses.length;
   await click("Guardar creatividad privada");
   try{await has("Creatividad privada guardada. Revisión "+version+".");}catch(error){
    if(expectedFormat){const message=await evaluate("document.querySelector('p[aria-live=polite]')?.textContent??''");console.error("UX06C upload diagnostic",JSON.stringify({format:expectedFormat,device,revision:version,httpStatuses:homeUploadStatuses.slice(responseStart),message}));}
    throw error;
   }
   await click("Previsualizar v"+version);await has("Vista previa privada");await eventually(async()=>await imgWidth(alt)===width,"Edge preview decoded");
  };
  await upload("desktop","Final QA PC",file,2,970);await upload("mobile","Final QA mobile",mobileFile,3,640);
  const pieces=ok(await admin.c.from("marketing_creatives").select("id,device,approved").eq("campaign_id",campaign.id));
  assert.equal(pieces.length,2);assert.ok(pieces.every(p=>!p.approved));
  const pc=pieces.find(p=>p.device==="desktop").id,mb=pieces.find(p=>p.device==="mobile").id;
  await set("Artículo · Mitad · Escritorio",pc);await has("Imagen seleccionada para Artículo · Mitad · Escritorio");
  await set("Artículo · Mitad · Móvil",mb);await has("Imagen seleccionada para Artículo · Mitad · Móvil");
  const selection=async()=>ok(await admin.c.from("marketing_assignments").select("desktop_creative_id,mobile_creative_id,explicit_device_selection,enabled").eq("campaign_id",campaign.id).is("content_id",null).is("category",null).single());
  const expected={desktop_creative_id:pc,mobile_creative_id:mb,explicit_device_selection:true,enabled:false};
  assert.deepEqual(await selection(),expected);
  await cdp("Page.navigate",{url:route});await has("Centro de promociones V2 · Editor persistente");await has("Catálogo consultado");
  await set("Campañas guardadas",campaign.id);await has("Versión guardada consultada");
  assert.equal(await fieldValue("Inicio oficial"),chileInput(start));assert.equal(await fieldValue("Fin oficial"),chileInput(end));
  assert.equal(await fieldValue("Artículo · Mitad · Escritorio"),pc);assert.equal(await fieldValue("Artículo · Mitad · Móvil"),mb);
  await set("Resumen factual","Updated metadata");await click("Guardar borrador");await has("Borrador guardado");
  assert.equal(ok(await admin.c.from("marketing_campaigns").select("summary").eq("id",campaign.id).single()).summary,"Updated metadata");
  assert.deepEqual(await selection(),expected);
  if(editorialQA){
   const article=ok(await admin.c.from("blog_posts").select("id").eq("slug","qa-promo").single());
   const scoped=async()=>ok(await admin.c.from("marketing_assignments").select("id,content_id,placement_key,priority,desktop_creative_id,mobile_creative_id,enabled").eq("campaign_id",campaign.id).eq("content_id",article.id).single());
   await click("Consultar detalles editoriales");await has("Datos editoriales privados consultados");
   await set("Pieza editorial",pc);await set("Título de pieza","Editorial PC QA");await set("Código personalizado","PC-QA");await set("Destino privado de pieza HTTPS","https://example.test/pc");
    await eventually(async()=>await evaluate("Array.from(document.querySelectorAll(\"button\")).find(x=>x.textContent.trim()===\"Nuevo borrador\").disabled"),"dirty campaign lock");
    assert.equal(await evaluate("Array.from(document.querySelectorAll(\"label\")).find(x=>x.textContent.startsWith(\"Pieza editorial\")).querySelector(\"select\").disabled"),true);
   await click("Guardar metadatos de pieza");await has("Metadatos de pieza guardados");
   await set("Pieza editorial",mb);await set("Título de pieza","Editorial móvil QA");await set("Destino privado de pieza HTTPS","https://example.test/mobile");
   await click("Guardar metadatos de pieza");await has("Metadatos de pieza guardados");
   const details=ok(await admin.c.from("marketing_creatives").select("id,editorial_title,editorial_custom_code,editorial_destination_url,approved").eq("campaign_id",campaign.id));
   assert.equal(details.find(p=>p.id===pc).editorial_custom_code,"PC-QA");assert.equal(details.find(p=>p.id===mb).editorial_custom_code,null);assert.ok(details.every(p=>!p.approved));assert.equal(details.find(p=>p.id===pc).editorial_destination_url,"https://example.test/pc");assert.equal(details.find(p=>p.id===mb).editorial_destination_url,"https://example.test/mobile");
   // Copy reviewed common data only into empty fields, retaining both independent destinations.
   await click("Completar metadatos comunes de imágenes (2 pendientes)");
   await has("Completar campos vacíos con datos de campaña");
   await click("Seleccionar todas las incompletas");
   await set("Verificación real de las piezas",new Date().toISOString().slice(0,10));
   assert.equal(await evaluate("Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='Guardar metadatos de 2 piezas').disabled"),true);
   assert.equal(await evaluate("(()=>{const l=[...document.querySelectorAll('label')].find(x=>x.textContent.includes('Confirmo que he revisado las piezas seleccionadas'));const c=l?.querySelector('input[type=checkbox]');if(!c||c.disabled)return false;c.click();return c.checked})()"),true);
   const beforeBulk=ok(await admin.c.from("marketing_campaigns").select("revision,status").eq("id",campaign.id).single());
   await click("Guardar metadatos de 2 piezas");await has("Metadatos comunes guardados en 2 piezas");
   const afterBulk=ok(await admin.c.from("marketing_campaigns").select("revision,status").eq("id",campaign.id).single());
   assert.equal(afterBulk.revision,beforeBulk.revision+2);assert.equal(afterBulk.status,"draft");
   const filled=ok(await admin.c.from("marketing_creatives").select("id,editorial_title,editorial_source_url,editorial_destination_url,editorial_verified_on,editorial_review_by,editorial_custom_code,approved").eq("campaign_id",campaign.id));
   assert.equal(filled.length,2);assert.ok(filled.every(p=>p.editorial_source_url==="https://example.test/source"&&p.editorial_verified_on&&p.editorial_review_by&&!p.approved));
   assert.equal(filled.find(p=>p.id===pc).editorial_destination_url,"https://example.test/pc");assert.equal(filled.find(p=>p.id===pc).editorial_custom_code,"PC-QA");
   assert.equal(filled.find(p=>p.id===mb).editorial_destination_url,"https://example.test/mobile");assert.equal(filled.find(p=>p.id===mb).editorial_custom_code,null);
   assert.deepEqual(await selection(),expected);
   console.log("PASS: private bulk metadata, explicit review, per-piece overrides and unchanged disabled assignments");
   await set("Buscar artículo por título o ID","Synthetic promotion");await click("Buscar artículos");await has("Catálogo de artículos consultado");
   await set("Artículo específico",article.id);await set("Ubicación específica","article_end");await set("Prioridad específica","7");
    await eventually(async()=>await evaluate("Array.from(document.querySelectorAll(\"label\")).find(x=>x.textContent.startsWith(\"Ubicación específica\")).querySelector(\"select\").disabled"),"dirty scope lock");
   await set("Imagen específica · PC",pc);await set("Imagen específica · Móvil",mb);
   await click("Guardar propuesta por artículo");await has("Propuesta por artículo guardada");
   const a=await scoped();assert.equal(a.placement_key,"article_end");assert.equal(a.priority,7);assert.equal(a.desktop_creative_id,pc);assert.equal(a.mobile_creative_id,mb);assert.equal(a.enabled,false);
   await click("Previsualizar propuesta PC");await has("Vista previa privada");await eventually(async()=>await imgWidth("Final QA PC")===970,"editorial PC preview");
   await set("Imagen específica · Móvil","");await click("Guardar propuesta por artículo");await has("Propuesta por artículo guardada");
   assert.equal((await scoped()).mobile_creative_id,null);
   assert.equal(await evaluate("Array.from(document.querySelectorAll('button')).find(x=>x.textContent.trim()==='Previsualizar propuesta Móvil').disabled"),true);
   await set("Imagen específica · Móvil",mb);await click("Guardar propuesta por artículo");await has("Propuesta por artículo guardada");assert.deepEqual(await scoped(),a);
   await cdp("Page.navigate",{url:route});await has("Catálogo consultado");await set("Campañas guardadas",campaign.id);await has("Versión guardada consultada");
   assert.equal(await evaluate("Array.from(document.querySelectorAll('label')).find(x=>x.textContent.trim()==='Artículo · Final (PC: 970 × 250 · Celular: 640 × 200)').querySelector('input').checked"),false);
   await click("Consultar detalles editoriales");await has("Datos editoriales privados consultados");
   await set("Propuestas guardadas",a.id);assert.equal(await fieldValue("Imagen específica · PC"),pc);assert.equal(await fieldValue("Imagen específica · Móvil"),mb);
   await set("Pieza editorial",pc);assert.equal(await fieldValue("Código personalizado"),"PC-QA");assert.equal(await fieldValue("Destino privado de pieza HTTPS"),"https://example.test/pc");
   await set("Pieza editorial",mb);assert.equal(await fieldValue("Código personalizado"),"");assert.equal(await fieldValue("Destino privado de pieza HTTPS"),"https://example.test/mobile");
    await set("Destino privado de pieza HTTPS","https://example.test/discard");await click("Descartar cambios de pieza");assert.equal(await fieldValue("Destino privado de pieza HTTPS"),"https://example.test/mobile");
   assert.deepEqual(await selection(),expected);
   await click("Simular propuestas guardadas");await has("Simulación editorial entre campañas consultada");
   await has("Específica · prioridad 7");
   const revBeforeRule=ok(await admin.c.from("marketing_campaigns").select("revision").eq("id",campaign.id).single()).revision;
   await set("Partner exclusivo del artículo",partner.id);await eventually(async()=>await evaluate("Array.from(document.querySelectorAll(\"button\")).find(x=>x.textContent.trim()===\"Nuevo borrador\").disabled"),"dirty rule lock");await click("Descartar cambios de exclusividad");assert.equal(await fieldValue("Partner exclusivo del artículo"),"");await set("Partner exclusivo del artículo",partner.id);await click("Guardar exclusividad privada");await has("Regla editorial privada guardada");
   assert.equal(await fieldValue("Partner exclusivo del artículo"),partner.id);
   await click("Previsualizar simulación Móvil");await has("Vista previa privada");await eventually(async()=>await imgWidth("Final QA mobile")===640,"cross-campaign simulation preview");
   await set("Partner exclusivo del artículo","");await click("Guardar exclusividad privada");await has("Regla editorial privada guardada");
   assert.equal(await fieldValue("Partner exclusivo del artículo"),"");
   assert.equal(ok(await admin.c.from("marketing_campaigns").select("revision").eq("id",campaign.id).single()).revision,revBeforeRule);
   assert.deepEqual(await scoped(),a);assert.deepEqual(await selection(),expected);
   await set("Buscar artículo por título o ID","Synthetic exclusive article");await click("Buscar artículos");await has("Catálogo de artículos consultado");
   const special=ok(await admin.c.from("blog_posts").select("id").eq("slug","bases-oficiales-liga-sharkania-noviembre-2026").single());
   await set("Artículo específico",special.id);await click("Simular propuestas guardadas");await has("histórica protegida");
   assert.equal(await evaluate("Array.from(document.querySelectorAll('button')).find(x=>x.textContent.trim()==='Guardar exclusividad privada').matches(':disabled')"),true);
   console.log("PASS: UX06B Chromium article exclusivity, cross-campaign simulation, historical protection and unchanged campaign revision");
   console.log("PASS: UX06B Chromium per-piece editorial metadata, article-specific PC/mobile selection, explicit empty device and reload");
  }
  for(const [version,width,height,alt,decoded] of [[2,1440,1000,"Final QA PC",970],[3,390,844,"Final QA mobile",640]]){
   await cdp("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile:width===390});
   await click("Previsualizar v"+version);await has("Vista previa privada");await eventually(async()=>await imgWidth(alt)===decoded,"preview after reload");
   assert.equal(await evaluate("document.documentElement.scrollWidth<=innerWidth+1"),true,"Final admin layout");
   await evaluate("Array.from(document.images).find(x=>x.alt==="+JSON.stringify(alt)+")?.scrollIntoView({block:'center'})");
   const shot=await cdp("Page.captureScreenshot",{format:"png",captureBeyondViewport:false});writeFileSync(join(artifacts,"final-editor-"+width+".png"),Buffer.from(shot.data,"base64"));
  }
  await click("Duplicar sin aprobación");await has("Copia local sin imágenes");await click("Guardar borrador");await has("Borrador guardado");
  const copy=ok(await admin.c.from("marketing_campaigns").select("id,status,starts_at,ends_at,review_due_at,destination_url").eq("title",title+" (copia)").single());
  assert.notEqual(copy.id,campaign.id);assert.equal(copy.status,"draft");assert.equal(copy.starts_at,null);assert.equal(copy.ends_at,null);assert.equal(copy.review_due_at,null);assert.equal(copy.destination_url,campaign.destination_url);
  assert.equal(ok(await admin.c.from("marketing_creatives").select("id").eq("campaign_id",copy.id)).length,0);
  assert.equal(ok(await admin.c.from("marketing_assignments").select("id").eq("campaign_id",copy.id)).length,0);
  await set("Motivo de pausa o archivo","QA pause");await click("Pausar");await has("Estado: Pausada");
  await set("Motivo de pausa o archivo","QA archive");await click("Archivar");await has("Estado: Archivada");
  assert.equal(ok(await admin.c.from("marketing_campaigns").select("status").eq("id",copy.id).single()).status,"archived");
  assert.equal(ok(await admin.c.from("marketing_campaigns").select("status").eq("id",campaign.id).single()).status,"draft");
  assert.deepEqual(await selection(),expected);
  // UX06A: reuse the existing image-bearing fixture, never add another campaign for history.
  await set("Campañas guardadas",campaign.id);await has("Versión guardada consultada");
  const persisted=()=>admin.c.from("marketing_campaigns").select("status,revision").eq("id",campaign.id).single().then(ok);
  const enabled=txt=>evaluate("Array.from(document.querySelectorAll('button')).some(x=>x.textContent.trim()==="+JSON.stringify(txt)+"&&!x.disabled)");
  const initial=await persisted();
  for(const [action,status,label] of [["Pausar","paused","Pausada"],["Archivar","archived","Archivada"]]){
   await set("Motivo de pausa o archivo","UX06A "+status);await click(action);await has("Estado: "+label);await has("Historial privado · solo lectura");
   const before=await persisted();
   assert.equal(before.status,status);
   assert.equal(before.revision,initial.revision+(status==="paused"?1:2));
   assert.equal(await enabled("Guardar borrador"),false);
   assert.equal(await enabled("Guardar creatividad privada"),false);
   assert.equal(await evaluate("document.querySelector('input[type=file]').disabled"),true);
   for(const [version,alt,width] of [[2,"Final QA PC",970],[3,"Final QA mobile",640]]){
    await eventually(()=>enabled("Previsualizar v"+version),"historical preview button");
    await click("Previsualizar v"+version);await has("Vista previa privada");await eventually(async()=>await imgWidth(alt)===width,"historical image decoded");
    assert.equal(await evaluate("Array.from(document.images).find(x=>x.alt==="+JSON.stringify(alt)+")?.closest('a')===null"),true);
   }
   assert.deepEqual(await persisted(),before);assert.deepEqual(await selection(),expected);
  }
  if(editorialQA){
   await click("Consultar detalles editoriales");await has("Datos editoriales privados consultados");
   await set("Pieza editorial",pc);assert.equal(await fieldValue("Código personalizado"),"PC-QA");assert.equal(await fieldValue("Destino privado de pieza HTTPS"),"https://example.test/pc");
   assert.equal(await evaluate("Array.from(document.querySelectorAll('button')).find(x=>x.textContent.trim()==='Guardar metadatos de pieza').matches(':disabled')"),true);
   await has("Propuestas específicas de artículos · 1");
   console.log("PASS: UX06B archived editorial metadata and specific assignment remain readable, write controls disabled");
   // UX06C: synthetic home inventory, six independent pairs, same partner.
   // Actual UI writes use the already-approved local JWT/Edge/SQL writers.
   const homePrefix="QA home "+randomUUID()+" ",homeIds=[],homePieces=[];
   const cardFile=join(root,"home-card.png"),compactPC=join(root,"home-compact-pc.png"),compactMB=join(root,"home-compact-mobile.png");
   for(const [path,w,h] of [[cardFile,720,405],[compactPC,728,90],[compactMB,320,100]]){
    assert.equal(spawnSync(python,["-c","from PIL import Image;import sys;Image.new('RGB',(int(sys.argv[2]),int(sys.argv[3])),(25,80,100)).save(sys.argv[1])",path,String(w),String(h)]).status,0);
   }
   const toggleHome=async(label,checked)=>assert.equal(await evaluate("(()=>{const l=[...document.querySelectorAll('label')].find(x=>x.textContent.trim().startsWith("+JSON.stringify(label+" (PC:")+"));const c=l?.querySelector('input[type=checkbox]');if(!c||c.disabled)return null;c.click();return c.checked})()"),checked);
   const openInventory=async()=>{await evaluate("(()=>{const d=document.querySelector('details[aria-label=\\\"Inventario privado de inicio\\\"]');if(d)d.open=true})()");await has("Dos ubicaciones canónicas");};
   const rows=[["left","Inicio · Destacado","card",cardFile,cardFile,720,720],["right","Inicio · Destacado","compact",compactPC,compactMB,728,320],...Array.from({length:4},(_,i)=>["grid"+(i+1),"Inicio · Directorio","card",cardFile,cardFile,720,720])];
   // Respect the real fixed-minute quota, including earlier editorial uploads.
   // Read the disposable database clock and counters only. Wait for capacity;
   // never reset counters or change the admission controls to fit this test.
   const actorId=ok(await admin.c.auth.getUser()).user.id;
   assert.match(actorId,/^[0-9a-f-]{36}$/);
   const capacity=()=>Number(execFileSync("psql",["-X","-qAt","-h","127.0.0.1","-p","55432","-U","postgres","-d","postgres","-v","ON_ERROR_STOP=1","-c",`select least(30-case when window_start=date_trunc('minute',now()) then attempts else 0 end,6-coalesce((select case when window_start=date_trunc('minute',now()) then attempts else 0 end from marketing_v2_private.upload_actor_rate where actor='${actorId}'),0)) from marketing_v2_private.upload_control where singleton;`],{env:{...process.env,PGPASSWORD:"postgres"},encoding:"utf8"}).trim());
   for(const [name,label,fmt,desktopFile,mobileFile,wPC,wMB] of rows){
    await click("Nuevo borrador");await has("Sin guardar");await set("Sala",slug);await set("Título",homePrefix+name);
    await toggleHome(label,true);await click("Guardar borrador");await has("Borrador guardado");
    const c=ok(await admin.c.from("marketing_campaigns").select("id,revision").eq("title",homePrefix+name).single());homeIds.push(c.id);assert.equal(c.revision,1);
    await set("Formato",fmt);
    if(capacity()<2){console.log("UX06C: waiting for the next real upload quota window");await eventually(()=>capacity()>=2,"Two upload admissions available",70000);}
    await upload("desktop",homePrefix+name+" PC",desktopFile,2,wPC,fmt);await upload("mobile",homePrefix+name+" mobile",mobileFile,3,wMB,fmt);
    const ks=ok(await admin.c.from("marketing_creatives").select("id,device,format,width,height,approved").eq("campaign_id",c.id));
    assert.equal(ks.length,2);assert.ok(ks.every(k=>k.format===fmt&&!k.approved));homePieces.push(...ks.map(k=>k.id));
    const p=ks.find(k=>k.device==="desktop").id,m=ks.find(k=>k.device==="mobile").id;
    await openInventory();
    if(name==="left"){
     // A card cannot become a compact banner by assigning it; retain both original pieces.
     assert.equal(await evaluate("(()=>{const l=[...document.querySelectorAll('label')].find(x=>x.textContent.startsWith('Inicio · Destacado · Escritorio'));return l.querySelector('select').options.length})()"),1);
     const denied=await admin.c.rpc("marketing_select_draft_creative",{p_campaign:c.id,p_expected_revision:3,p_placement:"home_featured",p_device:"desktop",p_creative:p});assert.ok(denied.error);
     await toggleHome(label,false);await click("Guardar borrador");await has("Borrador guardado");
     assert.equal(ok(await admin.c.from("marketing_assignments").select("id").eq("campaign_id",c.id)).length,0);
     assert.equal(ok(await admin.c.from("marketing_creatives").select("id").eq("campaign_id",c.id)).length,2);
     await has("Sin propuesta guardada");
    }else{
     await set(label+" · Escritorio",p);await has("Imagen seleccionada para "+label+" · Escritorio");
     await set(label+" · Móvil",m);await has("Imagen seleccionada para "+label+" · Móvil");
     if(name==="grid1"){
      await set(label+" · Móvil","");await has("Imagen seleccionada para "+label+" · Móvil");await has("Sin imagen (selección explícita)");
      const empty=ok(await admin.c.from("marketing_assignments").select("desktop_creative_id,mobile_creative_id,explicit_device_selection,enabled").eq("campaign_id",c.id).single());
      assert.deepEqual(empty,{desktop_creative_id:p,mobile_creative_id:null,explicit_device_selection:true,enabled:false});
      await set(label+" · Móvil",m);await has("Imagen seleccionada para "+label+" · Móvil");
      await click("Consultar detalles editoriales");await has("Datos editoriales privados consultados");
      await set("Pieza editorial",p);await set("Título de pieza","Home PC metadata");await set("Código personalizado","HOME-PC");await click("Guardar metadatos de pieza");await has("Metadatos de pieza guardados");
      const md=ok(await admin.c.from("marketing_creatives").select("id,editorial_title,editorial_custom_code").eq("campaign_id",c.id));
      assert.equal(md.find(k=>k.id===p).editorial_custom_code,"HOME-PC");assert.equal(md.find(k=>k.id===m).editorial_custom_code,null);
     }
     const a=ok(await admin.c.from("marketing_assignments").select("desktop_creative_id,mobile_creative_id,explicit_device_selection,enabled").eq("campaign_id",c.id).single());
     assert.deepEqual(a,{desktop_creative_id:p,mobile_creative_id:m,explicit_device_selection:true,enabled:false});
    }
   }
   await click("Consultar catálogo");await has("Catálogo consultado");await openInventory();
   const inventory=await evaluate("document.querySelector('details[aria-label=\\\"Inventario privado de inicio\\\"]').innerText");
   for(const name of ["right","grid1","grid2","grid3","grid4"])assert.ok(inventory.includes("Abrir "+homePrefix+name));
   assert.ok(!inventory.includes("Abrir "+homePrefix+"left"));
   const assignments=ok(await admin.c.from("marketing_assignments").select("campaign_id,placement_key,desktop_creative_id,mobile_creative_id,enabled").in("campaign_id",homeIds));
   assert.equal(assignments.length,5);assert.equal(assignments.filter(a=>a.placement_key==="home_featured").length,1);assert.equal(assignments.filter(a=>a.placement_key==="home_directory").length,4);
   assert.ok(assignments.every(a=>!a.enabled&&a.desktop_creative_id&&a.mobile_creative_id));assert.equal(new Set(homePieces).size,12);
   await cdp("Page.navigate",{url:route});await has("Catálogo consultado");await openInventory();await click("Abrir "+homePrefix+"right");await has("Versión guardada consultada");
   const right=assignments.find(a=>a.campaign_id===homeIds[1]);
   assert.equal(await fieldValue("Inicio · Destacado · Escritorio"),right.desktop_creative_id);assert.equal(await fieldValue("Inicio · Destacado · Móvil"),right.mobile_creative_id);
   await openInventory();await has(homePrefix+"right PC");await has(homePrefix+"right mobile");
   assert.equal(await evaluate("document.querySelector('details[aria-label=\\\"Inventario privado de inicio\\\"]').querySelectorAll('a').length"),0);
   assert.equal(await evaluate("document.documentElement.scrollWidth<=innerWidth+1"),true);
   console.log("PASS: UX06C six independent private pairs, 12 pieces preserved, four card proposals, compact PC/mobile, incompatible card denied, explicit empty, editorial metadata and reload; no publication");
   // UX06E delta only: existing synthetic right campaign; no new writes or uploads.
   const guardId=homeIds[1],guardSnapshot=async()=>ok(await admin.c.from("marketing_campaigns").select("id,revision,title,summary,status").eq("id",guardId).single());
   const beforeGuard=await guardSnapshot();
   await cdp("Page.navigate",{url:route+"?mode=exit-guard"});await has("Catálogo consultado");
   // Record native-dialog calls with deterministic answers in the disposable page only.
   await evaluate("window.qaExit={answer:false,confirms:0,alerts:0};window.confirm=()=>{window.qaExit.confirms++;return window.qaExit.answer;};window.alert=()=>{window.qaExit.alerts++;}");
   const stillEditor=()=>evaluate("!!document.querySelector('[aria-label=\\\"Editor avanzado V2\\\"]')");
   const counts=()=>evaluate("({confirms:window.qaExit.confirms,alerts:window.qaExit.alerts})");
   const beforeUnloadPrevented=()=>evaluate("(()=>{const e=new Event('beforeunload',{cancelable:true});window.dispatchEvent(e);return e.defaultPrevented;})()");
   await click("QA Other tab");await has("QA other tab visible");assert.deepEqual(await counts(),{confirms:0,alerts:0});
   await click("QA Banners");await has("Catálogo consultado");await set("Campañas guardadas",guardId);await has("Versión guardada consultada");
   await set("Título","QA unsaved tab guard");await has("cambios sin guardar");assert.equal(await beforeUnloadPrevented(),true);
   await click("QA Other tab");assert.equal(await stillEditor(),true);assert.equal(await fieldValue("Título"),"QA unsaved tab guard");assert.deepEqual(await counts(),{confirms:1,alerts:0});
   await evaluate("window.qaExit.answer=true");await click("QA Other tab");await has("QA other tab visible");assert.equal(await stillEditor(),false);assert.equal(await beforeUnloadPrevented(),false);
   await click("QA Banners");await has("Catálogo consultado");await set("Campañas guardadas",guardId);await has("Versión guardada consultada");assert.equal(await fieldValue("Título"),beforeGuard.title);
   // Same-turn click during actual async refresh exercises synchronous operation lock.
   await evaluate("(()=>{const b=t=>[...document.querySelectorAll('button')].find(x=>x.textContent.trim()===t);b('Consultar catálogo').click();b('QA Other tab').click();})()");
   assert.equal(await stillEditor(),true);assert.deepEqual(await counts(),{confirms:2,alerts:1});await has("Catálogo consultado");
   // Editorial dirty guard on existing PC piece: cancellation preserves the actual field.
   await click("Consultar detalles editoriales");await has("Datos editoriales privados consultados");
   await set("Pieza editorial",right.desktop_creative_id);await set("Título de pieza","QA unsaved editorial exit");await has("cambios editoriales sin guardar");await eventually(()=>beforeUnloadPrevented(),"UX06E editorial guard installed");
   await evaluate("window.qaExit.answer=false");await click("QA Other tab");assert.equal(await stillEditor(),true);assert.equal(await fieldValue("Título de pieza"),"QA unsaved editorial exit");assert.equal(await beforeUnloadPrevented(),true);
   await click("Descartar cambios de pieza");await eventually(async()=>!(await beforeUnloadPrevented()),"UX06E clean after editorial discard");
   await click("QA Other tab");await has("QA other tab visible");assert.deepEqual(await counts(),{confirms:3,alerts:1});
   assert.deepEqual(await guardSnapshot(),beforeGuard);
   console.log("PASS: UX06E Chromium actual editor tab harness clean/cancel/discard/operation lock/editorial dirty/beforeunload cleanup, unchanged campaign snapshot; no new writes");


  }
  console.log("PASS: UX06A Chromium paused/archived PC/mobile preview, disabled editing, revision and assignments unchanged");
  console.log("PASS: final isolated Chromium private admin, partners, campaign create/edit/duplicate, dates/destination, real Edge image transport, PC/mobile persistence and previews, pause/archive");
 }else{
 await cdp("Page.navigate",{url:route});
 await has("QA login");assert.equal(await evaluate("!!document.querySelector('[aria-label=\"Editor avanzado V2\"]')"),false);
 await login(player);await has("QA access denied");assert.equal(await evaluate("!!document.querySelector('[aria-label=\"Editor avanzado V2\"]')"),false);
 await click("QA logout");await cdp("Page.navigate",{url:route});await has("QA login");await login(admin);await has("Centro de promociones V2 · Editor persistente");
 await has("Catálogo consultado");await set("Sala","wptglobal");await set("Título","QA browser draft");await click("Guardar borrador");await has("Borrador guardado");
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
 await cdp("Page.navigate",{url:route});await has("Centro de promociones V2 · Editor persistente");await has("Catálogo consultado");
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
 }
}finally{
 if(finalQA)gates(false);
 if(socket)socket.close();if(chrome){chrome.kill("SIGTERM");await wait(300);}
 if(vite)await vite.close();if(gateway)await new Promise(r=>gateway.close(()=>r()));
 rmSync(root,{recursive:true,force:true});
}
