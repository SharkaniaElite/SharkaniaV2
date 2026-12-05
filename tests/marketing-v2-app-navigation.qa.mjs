import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "vite";

// Actual application, router, pages, CSS, hooks and gates. All HTTP fixtures
// are synthetic. Browser-level interception forbids real external requests.
const root=mkdtempSync(join(process.env.RUNNER_TEMP || tmpdir(),"marketing-v2-app-"));
const screenshots=process.env.QA_MARKETING_SCREENSHOTS??join(root,"screens");
mkdirSync(screenshots,{recursive:true});
const origin="http://127.0.0.1:5174";
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function eventually(fn,label,ms=45000){
 const end=Date.now()+ms;
 while(Date.now()<end){try{if(await fn())return;}catch{}await sleep(100);}
 throw Error("Timeout: "+label);
}
const dates={verified_on:"2000-01-01",review_by:"2099-12-31",source_url:"https://fixture.invalid/terms"};
function creative(name,width,height,partner_id){
 return {...dates,src:"/qa-assets/"+name+".svg",href:"https://fixture.invalid/"+name,width,height,label:"QA "+name,editorial_title:"QA "+name,...(partner_id?{partner_id}:{})};
}
const slots={
 top_global:{desktop:creative("top-desktop",1200,150),mobile:creative("top-mobile",600,200)},
 super_left:{desktop:creative("strip",728,90),mobile:creative("strip-mobile",320,100)},
 mid:{desktop:creative("mid-desktop",970,250),mobile:creative("mid-mobile",640,200)},
 final:{desktop:creative("end-desktop",970,250),mobile:creative("end-mobile",640,200)},
 sidebar:{desktop:creative("sidebar",300,250),mobile:null}
};
const banners={slots,floatingCta:{active:true,delay:0,scrollTrigger:0,image:"/qa-assets/floating.svg",link:"https://fixture.invalid/floating",title:"QA FLOATING",description:"Synthetic QA only"}};
const body=[1,2,3].flatMap(n=>[{type:"h2",content:"QA bloque "+n},{type:"p",content:"Texto editorial sintético "+n}]);
function post(slug,title,category="Noticias",extra={}){
 return {id:slug,slug,title,category,excerpt:"QA editorial",read_time:3,body,
 image_og:null,image_hero:null,image_thumbnail:null,image_inline:null,
 custom_banner_mid_src:null,custom_banner_mid_href:null,custom_banner_final_src:null,custom_banner_final_href:null,
 published:true,published_at:"2026-11-01T12:00:00Z",created_at:"2026-11-01T12:00:00Z",unique_views:0,tags:[],...extra};
}
const ordinary=post("qa-ordinary","QA ARTICULO ORDINARIO");
const override=post("qa-override","QA ARTICULO OVERRIDE","Noticias",{
 custom_banner_mid_src:"https://assets.invalid/qa-assets/override-mid.svg",custom_banner_mid_href:"https://fixture.invalid/override-mid",
 custom_banner_final_src:"https://assets.invalid/qa-assets/override-final.svg",custom_banner_final_href:"https://fixture.invalid/override-final"});
const exclusive=post("bases-oficiales-liga-sharkania-noviembre-2026","QA ARTICULO EXCLUSIVO");
const promo=post("qa-promotion","QA PROMOCION VIGENTE","Promociones",{
 tags:["verified-on:2000-01-01","review-by:2099-12-31","official-end:2099-12-31","partner:wptglobal"],
 body:[...body,{type:"button",content:"QA enlace editorial (afiliado)",value:"https://tracking.wptpartners.com/qa-synthetic-never-open"}]});
const archive=post("qa-archive","QA ARCHIVO HISTORICO","Promociones");
const posts=[ordinary,override,exclusive,promo,archive];
let chrome,socket,vite,serial=0,stage="startup";
const calls=new Map();
const intercepted=[];
const errors=[];
const jsonHeaders=[{name:"Content-Type",value:"application/json"},{name:"Access-Control-Allow-Origin",value:"*"},{name:"Cache-Control",value:"no-store"},{name:"Content-Range",value:"0-0/0"}];
const svg='<svg xmlns="http://www.w3.org/2000/svg" width="970" height="250"><rect width="970" height="250" fill="#222"/><text x="30" y="60" fill="white">Synthetic QA</text></svg>';
const cdp=(method,params={})=>new Promise((resolve,reject)=>{
 const id=++serial,timer=setTimeout(()=>{calls.delete(id);reject(Error("CDP timeout "+method+" at "+stage));},method==="Page.navigate"?60000:20000);
 calls.set(id,{resolve,reject,timer});socket.send(JSON.stringify({id,method,params}));
});
async function fulfill(id,data,headers=jsonHeaders,code=200){
 await cdp("Fetch.fulfillRequest",{requestId:id,responseCode:code,responseHeaders:headers,body:Buffer.from(data).toString("base64")});
}
async function intercept(event){
 const id=event.requestId,url=new URL(event.request.url);
 const path=url.pathname;
 if(url.origin===origin&&path.startsWith("/api/marketing-v2")){intercepted.push("V2");return fulfill(id,"{}",jsonHeaders,404);}
 if(path.startsWith("/qa-assets/")&&(url.origin===origin||url.hostname==="assets.invalid"))
  return fulfill(id,svg,[{name:"Content-Type",value:"image/svg+xml"},{name:"Cache-Control",value:"no-store"}]);
 if(url.origin===origin&&path.startsWith("/rest/v1/")){
  const table=path.slice("/rest/v1/".length);
  const params=url.searchParams;
  const single=Object.entries(event.request.headers).some(([k,v])=>k.toLowerCase()==="accept"&&String(v).includes("vnd.pgrst.object"));
  let result=[];
  if(table==="site_settings"){
   const key=params.get("key");
   if(key==="eq.banners")result=[{value:banners}];
   else if(key==="eq.latin_club_stats")result=[{value:{bbjClp:100,lastUpdate:"QA"}}];
  }else if(table==="blog_posts"){
   result=posts.filter(p=>(!params.get("slug")||params.get("slug")==="eq."+p.slug)&&(!params.get("category")||params.get("category")==="eq."+p.category));
  }
  if(table.startsWith("rpc/"))result=null;
  return fulfill(id,JSON.stringify(single&&Array.isArray(result)?result[0]??null:result));
 }
 if(url.origin===origin&&path.startsWith("/auth/v1/"))return fulfill(id,JSON.stringify({error:"synthetic anonymous session"}),jsonHeaders,401);
 if(url.hostname==="get.geojs.io")return fulfill(id,JSON.stringify({country:"ZZ"}));
 if(url.origin===origin)return cdp("Fetch.continueRequest",{requestId:id});
 // Never reach external providers, assets, affiliate destinations or analytics.
 intercepted.push("blocked:"+url.hostname);
 return cdp("Fetch.failRequest",{requestId:id,errorReason:"BlockedByClient"});
}
async function evaluate(expression){
 const r=await cdp("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true});
 if(r.exceptionDetails)throw Error("Browser evaluation failed");
 return r.result?.value;
}
const present=selector=>evaluate("!!document.querySelector("+JSON.stringify(selector)+")");
const count=selector=>evaluate("document.querySelectorAll("+JSON.stringify(selector)+").length");
const hasText=s=>evaluate("document.body.innerText.includes("+JSON.stringify(s)+")");
async function route(path,marker){
 // Trigger actual BrowserRouter navigation without clicking any commercial link.
 await evaluate("history.pushState({},'',"+JSON.stringify(path)+"); dispatchEvent(new PopStateEvent('popstate')); true");
 if(path.startsWith("/noticias/")||path.startsWith("/promociones/")){
  await eventually(()=>evaluate("document.querySelector(\"h1.shark-article-title\")?.textContent?.trim()==="+JSON.stringify(marker)),"article heading "+path);
 }else await eventually(()=>hasText(marker),"route "+path);
}
async function shot(name){
 const png=await cdp("Page.captureScreenshot",{format:"png"});
 writeFileSync(join(screenshots,name+".png"),Buffer.from(png.data,"base64"));
}
const selector={
 top:'img[alt="Destacado Principal"]',strip:'[data-promotion-banner-layout="compact"] [data-banner-order]',
 grid:'[data-promotion-banner-layout="midpage"] [data-banner-order]',
 floating:'img[src="/qa-assets/floating.svg"]',
 mid:'aside[aria-label="Anuncio intermedio"]',end:'aside[aria-label="Anuncio al final del artículo"]',
 overrides:'a[aria-label="Publicidad editorial intermedia"],a[aria-label="Publicidad editorial final"]',
 exclusive:'aside[aria-label="Publicidad informativa de Ignition Poker y SHARKANIA"]'
};
const anyAd=Object.values(selector).join(",");
try{
 chrome=spawn("google-chrome",["--headless=new","--no-sandbox","--disable-dev-shm-usage","--disable-background-networking","--no-first-run","--remote-debugging-address=127.0.0.1","--remote-debugging-port=9223","--user-data-dir="+join(root,"profile"),"--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1","about:blank"],{stdio:"ignore",detached:true});
 let tab;
 await eventually(async()=>{tab=(await (await fetch("http://127.0.0.1:9223/json/list")).json()).find(t=>t.type==="page");return tab;},"Chrome debugger");
 assert.equal(new URL(tab.webSocketDebuggerUrl).hostname,"127.0.0.1");
 socket=new WebSocket(tab.webSocketDebuggerUrl);
 await new Promise((resolve,reject)=>{socket.addEventListener("open",resolve,{once:true});socket.addEventListener("error",reject,{once:true});});
 socket.addEventListener("message",e=>{
  const m=JSON.parse(e.data),cb=calls.get(m.id);
  if(cb){calls.delete(m.id);clearTimeout(cb.timer);m.error?cb.reject(Error("CDP failed")):cb.resolve(m.result);}
  if(m.method==="Fetch.requestPaused")void intercept(m.params).catch(e=>errors.push(String(e)));
 });
 await cdp("Page.enable");await cdp("Runtime.enable");await cdp("Network.enable");
 await cdp("Network.setCacheDisabled",{cacheDisabled:true});
 await cdp("Fetch.enable",{patterns:[{urlPattern:"*",requestStage:"Request"}]});
 await cdp("Page.addScriptToEvaluateOnNewDocument",{source:"if(location.origin==="+JSON.stringify(origin)+"){localStorage.setItem('sharkania_age_verified','true');}"});
 for(const mode of ["legacy","off","v2"]){
  stage="start Vite "+mode;console.log("QA App: "+stage);
  const legacy=mode==="legacy";
  vite=await createServer({mode:"development",define:{
   "import.meta.env.VITE_MARKETING_V2_SURFACE_MODE":JSON.stringify(mode),
   "import.meta.env.VITE_SUPABASE_URL":JSON.stringify(origin),
   "import.meta.env.VITE_SUPABASE_ANON_KEY":JSON.stringify("synthetic-not-a-real-key")
  },server:{host:"127.0.0.1",port:5174,strictPort:true}});
  await vite.listen();
  await eventually(async()=>{const r=await fetch(origin+"/",{signal:AbortSignal.timeout(2000)});return r.ok;},"Vite HTTP "+mode);
  stage="load home "+mode;console.log("QA App: "+stage);
  await cdp("Emulation.setDeviceMetricsOverride",{width:1440,height:1000,deviceScaleFactor:1,mobile:false});
  await cdp("Page.navigate",{url:origin+"/"});
  await eventually(()=>present("#home-news-title"),"actual home "+mode);
  if(legacy){
   for(const name of ["top","strip","grid","floating"])await eventually(()=>present(selector[name]),"legacy "+name);
  }else{
   await sleep(1200);
   assert.equal(await count(anyAd),0,mode+" home");
  }
  await shot("app-"+mode+"-desktop");
  stage="directory "+mode;
  await route("/promociones","Publicaciones anteriores");
  assert.equal(await hasText("QA ARCHIVO HISTORICO"),true);
  assert.equal(await hasText("Promociones destacadas de SHARKANIA"),legacy);
  assert.equal(await hasText("QA PROMOCION VIGENTE"),legacy);
  await route("/noticias/qa-ordinary","QA ARTICULO ORDINARIO");
  assert.equal(await hasText("Texto editorial sintético 3"),true);
  if(legacy){
   await eventually(()=>present(selector.mid),"legacy ordinary mid");
   await eventually(()=>present(selector.end),"legacy ordinary final");
  }else assert.equal(await count(anyAd),0);
  stage="override "+mode;
  await route("/noticias/qa-override","QA ARTICULO OVERRIDE");
  assert.equal(await count(selector.overrides),legacy?2:0,mode+" custom overrides after article heading");
  assert.equal(await count(selector.mid+","+selector.end),0,"custom overrides must retain priority");
  stage="exclusive "+mode;
  await route("/noticias/"+exclusive.slug,"QA ARTICULO EXCLUSIVO");
  assert.equal(await count(selector.exclusive),legacy?2:0,mode+" exclusive article");
  assert.equal(await count([selector.top,selector.strip,selector.floating,selector.mid,selector.end].join(",")),0,"exclusive article must not inherit competitors");
  await route("/promociones/qa-promotion","QA PROMOCION VIGENTE");
  assert.equal(await evaluate("document.body.textContent.includes(\"Colaboración comercial\")"),legacy);
  assert.equal(await hasText("Texto editorial sintético 3"),true);
  await cdp("Emulation.setDeviceMetricsOverride",{width:390,height:844,deviceScaleFactor:1,mobile:true});
  await route("/noticias/qa-ordinary","QA ARTICULO ORDINARIO");
  if(legacy)await eventually(()=>present('img[src="/qa-assets/mid-mobile.svg"]'),"native mobile variant");
  else assert.equal(await count(anyAd),0,mode+" mobile");
  await shot("app-"+mode+"-mobile");
  await route("/","Entiende el póker.");
  assert.equal(await present("#arena-hero-title"),true);
  if(!legacy)assert.equal(await count(anyAd),0,"return navigation must not resurrect legacy");
  stage="unload "+mode;console.log("QA App: "+stage);
  await cdp("Page.navigate",{url:"about:blank"});
  await vite.close();vite=null;
 }
 assert.equal(intercepted.filter(x=>x==="V2").length,0,"V2 request must not run before transport");
 assert.deepEqual(errors,[]);
 console.log("PASS: all actual App navigation assertions before teardown");
 }finally{
 // The Chrome launcher may exit before its descendants finish writing the
 // disposable profile. Signal only the process group created by this test.
 const group=chrome?.pid;
 function signalGroup(signal){
  if(!group)return false;
  try{process.kill(-group,signal);return true;}
  catch(e){if(e.code==="ESRCH")return false;throw e;}
 }
 try{
  try{socket?.close();}catch{}
  if(signalGroup("SIGTERM")){
   const end=Date.now()+5000;
   while(Date.now()<end&&signalGroup(0))await sleep(100);
   if(signalGroup(0)){signalGroup("SIGKILL");await sleep(250);}
  }
 }finally{
  try{if(vite)await vite.close();}
  finally{
   try{await rm(root,{recursive:true,force:true,maxRetries:20,retryDelay:150});}
   catch(e){
    // Only on a disposable GitHub-hosted runner, a remaining directory
    // race is a cleanup warning, not a failed navigation assertion.
    // No real credentials or data are in this profile. Never suppress
    // permission errors, other I/O errors, or errors outside CI.
    if(process.env.GITHUB_ACTIONS!=="true"||process.env.RUNNER_ENVIRONMENT!=="github-hosted"||
      !process.env.RUNNER_TEMP||!root.startsWith(process.env.RUNNER_TEMP+"/marketing-v2-app-")||
      !["ENOTEMPTY","EBUSY"].includes(e.code))throw e;
    console.warn("QA cleanup warning: disposable Chromium directory retained for runner teardown ("+e.code+")");
   }
  }
 }
}
console.log("PASS: actual App BrowserRouter legacy/OFF/unsupported V2, home/directory/archive/article overrides/exclusivity/partner panel, desktop/mobile, no external traffic or V2 request; teardown attempted");
