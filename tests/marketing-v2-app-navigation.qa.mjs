import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "vite";
import { deflateSync } from "node:zlib";

// Actual application, router, pages, CSS, hooks and gates. All HTTP fixtures
// are synthetic. Browser-level interception forbids real external requests.
const root=mkdtempSync(join(process.env.RUNNER_TEMP || tmpdir(),"marketing-v2-app-"));
const screenshots=process.env.QA_MARKETING_SCREENSHOTS??join(root,"screens");
mkdirSync(screenshots,{recursive:true});
const origin="http://127.0.0.1:5174";
// This virtual origin is fulfilled by CDP, never contacted over the network.
const virtualOrigin="https://sharkania.com";
let publisher=false;
const publisherRequests=[];
const welcomeRequests=[];
const cache="private, no-store, max-age=0";
const publisherHeaders=[{name:"Cache-Control",value:cache},{name:"Cross-Origin-Resource-Policy",value:"same-origin"}];
const uuid=n=>"00000000-0000-4000-8000-"+String(n).padStart(12,"0");
const reviewedPages=[
 ["/tournament/qa-reviewed","QA TORNEO","tournament_info"],
 ["/clubs/qa-reviewed","QA CLUB","club_info"],
 ["/leagues/qa-reviewed","QA LIGA","league_info"],
 ["/glosario","QA TERMINO","education_end"],
 ["/glosario/qa-term","QA TERMINO","education_end"],
 ["/academia","QA MODULO LIBRE","education_end"],
 ["/academia/fundamentos","QA MODULO LIBRE","education_end"],
 ["/academia/fundamentos/qa-lesson","QA LECCION","education_end"],
 ["/sistema-elo","SISTEMA ELO","education_end"],
 ["/promociones/qa-promotion","QA PROMOCION VIGENTE","promotion_detail"]
];
const publisherSlots={"/ranking":"ranking_info","/calendar":"calendar_info","/noticias":"news_directory","/noticias/qa-ordinary":"article_sidebar",...Object.fromEntries(reviewedPages.map(([path,,slot])=>[path,slot]))};
let readinessProbe=null;
const reviewClub={id:uuid(100),slug:"qa-reviewed",name:"QA CLUB",description:"Fixture",country_code:"CL",is_approved:true,club_rooms:[]};
const reviewLeague={id:uuid(101),slug:"qa-reviewed",name:"QA LIGA",description:"Fixture",status:"active",start_date:"2000-01-01",end_date:"2099-12-31",league_clubs:[],league_rooms:[]};
const reviewTournament={id:uuid(102),slug:"qa-reviewed",name:"QA TORNEO",club_id:reviewClub.id,league_id:null,room_id:null,status:"scheduled",start_datetime:new Date(Date.now()+86400000).toISOString(),results_uploaded:false,buy_in:0,game_type:"NLH",tournament_type:"MTT"};
const term={id:uuid(103),slug:"qa-term",term:"QA TERMINO",category:"estrategia",short_definition:"Definición sintética",full_definition:"Contenido educativo sintético",related_terms:[],related_links:[],is_active:true,sort_order:1};
const moduleFixture={id:uuid(104),level:"fundamentos",sort_order:1,title:"QA MODULO LIBRE",subtitle:null,description:"Contenido sintético",icon:"📖",price_coins:0,total_lessons:1,estimated_minutes:3,is_active:true,unlock_message:null};
const paidModule={...moduleFixture,id:uuid(105),level:"pensamiento",title:"QA MODULO PAGO",price_coins:10};
const lesson={id:uuid(106),module_id:moduleFixture.id,slug:"qa-lesson",title:"QA LECCION",sort_order:1,subtitle:null,estimated_minutes:3,xp_reward:0,coins_reward:0,body:[{type:"text",content:"Lección sintética"}],quiz:[],action_challenge:null,glossary_terms:[],is_active:true};
const reviewedFixtures={clubs:[reviewClub,{...reviewClub,id:uuid(107),slug:"qa-unapproved",name:"QA CLUB NO APROBADO",is_approved:false}],leagues:[reviewLeague],tournaments:[reviewTournament],glossary_terms:[term],academy_modules:[moduleFixture,paidModule],academy_lessons:[lesson]};
const publisherPiece=(path,device)=>{
 const placement=publisherSlots[path];
 if(!placement||placement==="article_sidebar"&&device!=="desktop")return null;
 const id=uuid(10+Object.keys(publisherSlots).indexOf(path)*2+(device==="mobile"?1:0));
 const [width,height]=placement==="article_sidebar"?[300,250]:placement==="news_directory"?[720,405]:device==="mobile"?[320,100]:[728,90];
 return {placement,campaignId:uuid(1),partnerId:uuid(2),creativeId:id,title:"QA publisher "+placement,disclosure:"Synthetic full affiliate disclosure",image:{src:"/api/marketing-v2/asset/"+id+"?"+new URLSearchParams({path,device}),width,height,alt:"QA "+path+" "+device},commercial:{destinationUrl:"https://fixture.invalid/affiliate",sourceUrl:"https://fixture.invalid/terms",description:"Synthetic publisher only",customText:"",customCode:""}};
};
function png(width,height){
 const chunk=(type,data)=>{
  const body=Buffer.concat([Buffer.from(type),data]);let crc=0xffffffff;
  for(const byte of body){crc^=byte;for(let bit=0;bit<8;bit++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}
  const head=Buffer.alloc(4),tail=Buffer.alloc(4);head.writeUInt32BE(data.length);tail.writeUInt32BE((crc^0xffffffff)>>>0);
  return Buffer.concat([head,body,tail]);
 };
 const header=Buffer.alloc(13);header.writeUInt32BE(width,0);header.writeUInt32BE(height,4);header[8]=8;header[9]=2;
 const row=Buffer.alloc(1+width*3,110);row[0]=0;
 return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk("IHDR",header),chunk("IDAT",deflateSync(Buffer.concat(Array.from({length:height},()=>row)))),chunk("IEND",Buffer.alloc(0))]);
}
const welcomeAssets = new Map([
 ["sharkania_league_banner.webp",png(1568,404)],
 ["wpt_global_banner_welcome_vertical_1080x1920.webp",png(1080,1920)],
 ["optimus_poker_banner_horizontal.webp",png(1568,404)],
 ["optimus_poker_banner_vertical.webp",png(600,1200)],
]);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function browserIdle(){
 const end=Date.now()+10000;
 while(Date.now()<end){if(!pendingRequests.size&&Date.now()-lastRequestChange>=200)return;await sleep(50);}
 throw Error("Synthetic browser requests did not settle at "+stage);
}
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
const pendingRequests=new Set();
let lastRequestChange=Date.now();
const jsonHeaders=[{name:"Content-Type",value:"application/json"},{name:"Access-Control-Allow-Origin",value:"*"},{name:"Cache-Control",value:"no-store"},{name:"Content-Range",value:"0-0/0"}];
const svg='<svg xmlns="http://www.w3.org/2000/svg" width="970" height="250"><rect width="970" height="250" fill="#222"/><text x="30" y="60" fill="white">Synthetic QA</text></svg>';
const cdp=(method,params={})=>new Promise((resolve,reject)=>{
 const id=++serial,timer=setTimeout(()=>{calls.delete(id);reject(Error("CDP timeout "+method+" at "+stage));},method==="Page.navigate"?60000:20000);
 calls.set(id,{resolve,reject,timer,method});socket.send(JSON.stringify({id,method,params}));
});
async function fulfill(id,data,headers=jsonHeaders,code=200){
 await cdp("Fetch.fulfillRequest",{requestId:id,responseCode:code,responseHeaders:headers,body:Buffer.from(data).toString("base64")});
}
async function intercept(event){
 const id=event.requestId,url=new URL(event.request.url);
 const path=url.pathname;
 // Exact welcome assets and availability are fulfilled in-process, never from a real sponsor.
 if(url.origin==="https://nhpjzywfzljtlqaigzed.supabase.co"&&path.startsWith("/storage/v1/object/public/blog_images/banners/")){
  const data=welcomeAssets.get(path.split("/").at(-1));
  if(data)return fulfill(id,data,[{name:"Content-Type",value:"image/png"},{name:"Cache-Control",value:"no-store"}]);
 }
 if(publisher&&url.origin===virtualOrigin&&path==="/api/wpt-welcome-banner"){
  const scope=url.searchParams.get("path");
  const hdr=Object.fromEntries(Object.entries(event.request.headers).map(([k,v])=>[k.toLowerCase(),v]));
  welcomeRequests.push({scope,method:event.request.method});
  const eligible=["/ranking","/calendar","/noticias","/noticias/qa-ordinary","/glosario","/academia","/sistema-elo"].includes(scope)&&event.request.method==="GET"&&hdr["x-sharkania-age-declaration"]==="18"&&!hdr.authorization;
  const now=Date.now();
  return fulfill(id,JSON.stringify(eligible?{eligible:true,serverNow:now,expiresAt:now+120000}:{eligible:false}),jsonHeaders,eligible?200:404);
 }
 if(publisher&&url.origin===virtualOrigin&&path.startsWith("/api/marketing-v2/")){
  const headers=Object.fromEntries(Object.entries(event.request.headers).map(([k,v])=>[k.toLowerCase(),v]));
  const scope=url.searchParams.get("path"),device=url.searchParams.get("device");
  publisherRequests.push({route:path,scope,device,method:event.request.method});
  if(event.request.method!=="GET"||headers["x-sharkania-contextual"]!=="1"||headers["x-sharkania-age-declaration"]!=="18"||headers.authorization||!["desktop","mobile"].includes(device))
   return fulfill(id,"{}",[...publisherHeaders,{name:"Content-Type",value:"application/json"}],404);
  const piece=publisherPiece(scope,device);
  if(path==="/api/marketing-v2/page")return fulfill(id,JSON.stringify({pieces:piece?[piece]:[],validUntil:piece?new Date(Date.now()+12000).toISOString():null,cacheControl:cache,legacyFallback:false}),[...publisherHeaders,{name:"Content-Type",value:"application/json"}]);
  if(piece&&path==="/api/marketing-v2/asset/"+piece.creativeId)return fulfill(id,png(piece.image.width,piece.image.height),[...publisherHeaders,{name:"Content-Type",value:"image/png"}]);
  return fulfill(id,"{}",[...publisherHeaders,{name:"Content-Type",value:"application/json"}],404);
 }
 if(url.origin===origin&&path.startsWith("/api/marketing-v2")){intercepted.push("V2");return fulfill(id,"{}",jsonHeaders,404);}
 if(path.startsWith("/qa-assets/")&&(url.origin===origin||url.hostname==="assets.invalid"))
  return fulfill(id,svg,[{name:"Content-Type",value:"image/svg+xml"},{name:"Cache-Control",value:"no-store"}]);
 if((url.origin===origin||publisher&&url.origin===virtualOrigin)&&path.startsWith("/rest/v1/")){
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
  }else if(publisher&&Object.hasOwn(reviewedFixtures,table)){
   result=reviewedFixtures[table].filter(row=>{
    for(const [key,value] of params){
     if(value.startsWith("eq.")&&Object.hasOwn(row,key)&&String(row[key])!==value.slice(3))return false;
     if(value.startsWith("in.(")&&Object.hasOwn(row,key)&&!value.slice(4,-1).split(",").includes(String(row[key])))return false;
    }
    return true;
   });
   if((table==="tournaments"||table==="leagues"||table==="clubs")&&!params.has("slug")&&!params.has("id"))result=[];
   if(single&&!result.length)return fulfill(id,JSON.stringify({code:"PGRST116",message:"Synthetic missing row"}),jsonHeaders,406);
   if(readinessProbe&&table==="tournaments"&&params.get("slug")==="eq.qa-reviewed"){
    await sleep(350);
    assert.ok(!publisherRequests.slice(readinessProbe.before).some(r=>r.scope===readinessProbe.path),"reviewed request before content resolved");
    readinessProbe.checked=true;
   }
  }
  if(table.startsWith("rpc/"))result=null;
  return fulfill(id,JSON.stringify(single&&Array.isArray(result)?result[0]??null:result));
 }
 if((url.origin===origin||publisher&&url.origin===virtualOrigin)&&path.startsWith("/auth/v1/"))return fulfill(id,JSON.stringify({error:"synthetic anonymous session"}),jsonHeaders,401);
 if(url.hostname==="get.geojs.io")return fulfill(id,JSON.stringify({country:"ZZ"}));
 if(publisher&&url.origin===virtualOrigin){
  // Serve only the loopback Vite application. Never follow redirects.
  if(event.request.method!=="GET")return cdp("Fetch.failRequest",{requestId:id,errorReason:"BlockedByClient"});
  const local=new URL(origin);local.pathname=path;local.search=url.search;
  const response=await fetch(local,{redirect:"error",signal:AbortSignal.timeout(20000)});
  return fulfill(id,Buffer.from(await response.arrayBuffer()),[{name:"Content-Type",value:response.headers.get("content-type")??"application/octet-stream"},{name:"Cache-Control",value:"no-store"}],response.status);
 }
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
 // Wait for synthetic request completion before unmounting the previous route.
 // Trigger actual BrowserRouter navigation without clicking any commercial link.
 await browserIdle();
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
  if(cb){calls.delete(m.id);clearTimeout(cb.timer);m.error?cb.reject(Error("CDP "+cb.method+" failed: "+m.error.message)):cb.resolve(m.result);}
  if(m.method==="Fetch.requestPaused"){
   lastRequestChange=Date.now();
   const id=m.params.requestId,url=new URL(m.params.request.url);
   pendingRequests.add(id);
   void intercept(m.params).catch(e=>errors.push(String(e)+" at "+stage+" ("+url.hostname+url.pathname+")")).finally(()=>{pendingRequests.delete(id);lastRequestChange=Date.now();});
  }
 });
 await cdp("Page.enable");await cdp("Runtime.enable");await cdp("Network.enable");
 await cdp("Network.setCacheDisabled",{cacheDisabled:true});
 await cdp("Fetch.enable",{patterns:[{urlPattern:"*",requestStage:"Request"}]});
 await cdp("Page.addScriptToEvaluateOnNewDocument",{source:"if(["+JSON.stringify(origin)+","+JSON.stringify(virtualOrigin)+"].includes(location.origin)){localStorage.setItem('sharkania_age_verified','true');}"});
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
  await browserIdle();await cdp("Page.navigate",{url:"about:blank"});await browserIdle();
  await vite.close();vite=null;
 }
 assert.equal(intercepted.filter(x=>x==="V2").length,0,"V2 request must not run before transport");
 // Independent active-transport App run. Real origin guard, App, BrowserRouter and
 // browser fetch are exercised; only HTTP responses are synthetic. No event writes.
 publisher=true;stage="publisher start";
 vite=await createServer({mode:"development",define:{
  "import.meta.env.VITE_MARKETING_V2_SURFACE_MODE":JSON.stringify("v2"),
  "import.meta.env.VITE_MARKETING_V2_PUBLIC_TRANSPORT":JSON.stringify("true"),
  "import.meta.env.VITE_MARKETING_V2_CONTEXTUAL":JSON.stringify("true"),
  "import.meta.env.VITE_MARKETING_V2_GUEST_MEASUREMENT":JSON.stringify("false"),
  "import.meta.env.VITE_SUPABASE_URL":JSON.stringify(virtualOrigin),
  "import.meta.env.VITE_SUPABASE_ANON_KEY":JSON.stringify("synthetic-not-a-real-key")
 },server:{host:"127.0.0.1",port:5174,strictPort:true,hmr:false}});
 await vite.listen();
 await eventually(async()=>{const r=await fetch(origin+"/",{signal:AbortSignal.timeout(2000)});return r.ok;},"publisher Vite");
 const ad="[data-marketing-v2-slot]";
 const loaded=async(path,device)=>{
  const piece=publisherPiece(path,device),sel=ad+"["+ "data-marketing-v2-slot="+JSON.stringify(piece.placement)+"]";
  await eventually(async()=>publisherRequests.some(r=>r.scope===path&&r.device===device&&r.route==="/api/marketing-v2/asset/"+piece.creativeId)&&await evaluate("(()=>{const f=document.querySelector("+JSON.stringify(sel)+"),i=f?.querySelector('img');return location.pathname==="+JSON.stringify(path)+"&&!!i&&i.alt==="+JSON.stringify(piece.image.alt)+"&&i.complete&&i.naturalWidth==="+piece.image.width+"&&i.naturalHeight==="+piece.image.height+"&&i.getBoundingClientRect().width>0&&f.querySelector('a[data-marketing-v2-banner-link]')?.href==='https://fixture.invalid/affiliate'&&f.textContent.includes('Synthetic full affiliate disclosure');})()"),"real App publisher "+path+" "+device);
  assert.equal(await count(ad),1);assert.equal(await count(anyAd),0);
  assert.ok(publisherRequests.some(r=>r.scope===path&&r.device===device&&r.route==="/api/marketing-v2/asset/"+piece.creativeId),path+" "+device+" exact asset");
 };
 for(const device of ["desktop","mobile"]){
  stage="publisher "+device;
  await cdp("Emulation.setDeviceMetricsOverride",{width:device==="desktop"?1440:390,height:device==="desktop"?1000:844,deviceScaleFactor:1,mobile:device==="mobile"});
  await cdp("Page.navigate",{url:virtualOrigin+"/ranking"});
  await eventually(()=>evaluate("location.origin==="+JSON.stringify(virtualOrigin)),"virtual origin");
  await loaded("/ranking",device);
  await eventually(()=>evaluate("(()=>{const w=document.querySelector('[data-league-header-banner=horizontal] img'),o=document.querySelector('[data-optimus-sponsor-banner=horizontal] img');if(!w||!o||!w.complete||!o.complete||!w.naturalWidth||!o.naturalWidth)return false;const a=w.getBoundingClientRect(),b=o.getBoundingClientRect(),n=document.querySelector('.sharkania-navbar').getBoundingClientRect();return Math.abs(a.width-b.width)<1&&Math.abs(a.height-b.height)<1&&" +(device==="desktop"?"a.left<b.left&&Math.abs(a.top-b.top)<1":"a.bottom<=b.top")+"&&b.bottom<=n.top;})()"),"uniform league header "+device);
  assert.equal(await evaluate("document.querySelector('[data-league-header-banner=horizontal] a')?.href"),virtualOrigin+"/sharkania-league");
   assert.equal(await count("[data-wpt-welcome-banner=horizontal]"),0);
   assert.ok(await evaluate("document.querySelector('[data-league-header-banner=horizontal] img')?.src.endsWith('/sharkania_league_banner.webp')"));
  await shot("app-publisher-ranking-"+device);
  for(const path of ["/calendar","/noticias"]){
   await browserIdle();await evaluate("history.pushState({},'',"+JSON.stringify(path)+"); dispatchEvent(new PopStateEvent('popstate')); true");
   await loaded(path,device);await shot("app-publisher-"+publisherSlots[path]+"-"+device);
  }
  await route("/noticias/qa-ordinary","QA ARTICULO ORDINARIO");
  if(device==="desktop"){
   await loaded("/noticias/qa-ordinary",device);
   await eventually(()=>evaluate("(()=>{const w=document.querySelector('[data-wpt-welcome-banner=vertical]'),o=document.querySelector('[data-optimus-sponsor-banner=vertical]');return !!w&&!!o&&w.getBoundingClientRect().bottom<=o.getBoundingClientRect().top;})()"),"welcome above Optimus in desktop sidebar");
   assert.ok(await evaluate("(()=>{const grid=document.querySelector('.blog-grid'),side=document.querySelector('.shark-article-ad-sidebar'),main=grid?.firstElementChild;return !!main&&!!side&&getComputedStyle(grid).display==='grid'&&getComputedStyle(side).display!=='none'&&side.getBoundingClientRect().left>=main.getBoundingClientRect().right&&side.getBoundingClientRect().width>=300;})()"));
  }else{
   await eventually(()=>publisherRequests.some(r=>r.scope==="/noticias/qa-ordinary"&&r.device==="mobile"&&r.route==="/api/marketing-v2/page"),"mobile article requested");
   assert.equal(await count(ad),0);assert.equal(await count("[data-wpt-welcome-banner=vertical]"),0);assert.ok(await evaluate("getComputedStyle(document.querySelector('.shark-article-ad-sidebar')).display==='none'&&getComputedStyle(document.querySelector('.blog-grid')).display!=='grid'"));
  }
  await shot("app-publisher-sidebar-"+device);
  await route("/noticias/"+exclusive.slug,"QA ARTICULO EXCLUSIVO");
  assert.equal(await count(ad),0);assert.equal(await count("[data-wpt-welcome-banner]"),0);assert.equal(await count("[data-league-header-banner]"),0);
  assert.ok(await evaluate("getComputedStyle(document.querySelector('.shark-article-ad-sidebar')).display==='none'&&getComputedStyle(document.querySelector('.blog-grid')).display!=='grid'"));
  for(const [path,marker,slot] of reviewedPages){
   stage="reviewed App "+path+" "+device;
   if(slot==="tournament_info")readinessProbe={before:publisherRequests.length,path,checked:false};
   await route(path,marker);await loaded(path,device);
   if(readinessProbe){assert.equal(readinessProbe.checked,true);readinessProbe=null;}
   await shot("app-reviewed-"+path.slice(1).replaceAll("/","-")+"-"+device);
  }
  for(const [path,marker] of [["/academia/pensamiento","QA MODULO PAGO"],["/academia/pensamiento/qa-lesson","QA LECCION"],["/clubs/qa-unapproved","QA CLUB NO APROBADO"],["/clubs/qa-missing","Club no encontrado"],["/tournament/"+reviewTournament.id,"QA TORNEO"]]){
   const before=publisherRequests.length;await route(path,marker);await sleep(350);
   assert.equal(await count(ad),0,path);
   assert.ok(!publisherRequests.slice(before).some(r=>r.scope===path),"unready/alias route requested "+path);
  }
 }
 console.log("PASS: actual App reviewed ten routes PC/mobile, canonical loaded readiness, paid/wrong module, unapproved/missing club and UUID alias deny, synthetic HTTP only");
 assert.ok(publisherRequests.every(r=>r.method==="GET"),"no event writes in actual App fixture");
 assert.ok(welcomeRequests.length>0&&welcomeRequests.every(r=>r.method==="GET"),"welcome availability GET only");
 assert.ok(!publisherRequests.some(r=>r.scope==="/noticias/qa-ordinary"&&r.device==="mobile"&&r.route.startsWith("/api/marketing-v2/asset/")),"no mobile sidebar asset");
 await browserIdle();await cdp("Page.navigate",{url:"about:blank"});await browserIdle();await vite.close();vite=null;
 console.log("PASS: actual App transport-active publisher guest, real origin guard, three lists PC/mobile, article sidebar layout PC-only, no legacy/fallback or event writes (synthetic HTTP)");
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
