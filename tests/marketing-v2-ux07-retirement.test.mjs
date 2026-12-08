import assert from "node:assert/strict";
import {test} from "node:test";
import {readFileSync} from "node:fs";
import React from "react";
import {renderToStaticMarkup} from "react-dom/server";
import ts from "typescript";

const source=readFileSync(new URL("../src/pages/super-admin.tsx",import.meta.url),"utf8");
const ast=ts.createSourceFile("super-admin.tsx",source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
function findOne(predicate){
 const found=[];
 function visit(n){if(predicate(n))found.push(n);ts.forEachChild(n,visit);}
 visit(ast);assert.equal(found.length,1);return found[0];
}
const decl=name=>findOne(n=>ts.isVariableDeclaration(n)&&n.name.getText(ast)===name);
const switchSource=decl("LEGACY_BANNER_ADMIN_ENABLED").initializer.getText(ast);
const panel=findOne(n=>ts.isJsxExpression(n)&&n.expression?.getText(ast).startsWith('tab === "banners" && (')).getText(ast);
function compile(body,bindings){
 const js=ts.transpileModule(body.replaceAll("import.meta.env","env"),{
  compilerOptions:{target:ts.ScriptTarget.ES2023,module:ts.ModuleKind.None,jsx:ts.JsxEmit.React}
 }).outputText;
 return new Function(...Object.keys(bindings),js)(...Object.values(bindings));
}
function render({metadata=false,dev=false,read=false,config=null,loading=false,tab="banners"}={}){
 const stub=(name)=>()=>React.createElement("section",{"data-qa":name});
 return compile("const LEGACY_BANNER_ADMIN_ENABLED="+switchSource+";\nreturn renderToStaticMarkup(<>" +panel+"</>);",{
  React,renderToStaticMarkup,tab,CAN_USE_RELEASE_METADATA:metadata,env:{DEV:dev,VITE_MARKETING_V2_ADMIN_READ:read?"true":"false"},
  bannersConfig:config,bannersLoading:loading,bannerExitGuard:{current:null},
  MarketingV2AdvancedEditor:stub("v2"),MarketingV2AdminPreview:stub("dev"),MarketingV2ReleaseStatus:stub("read"),
 });
}
test("UX07 actual Banners JSX: retired legacy UI never mounts or falls back; private V2 and opt-in diagnostics remain separate",()=>{
 assert.equal(switchSource,"false");
 for(const metadata of [false,true])for(const dev of [false,true])for(const read of [false,true]){
  const html=render({metadata,dev,read,config:{bonusCode:"DO-NOT-RENDER"},loading:false});
  assert.equal(html.includes('data-qa="v2"'),metadata);
  assert.equal(html.includes('data-qa="dev"'),dev);
  assert.equal(html.includes('data-qa="read"'),read);
  assert.equal(html.includes("no se habilita el editor antiguo"),!metadata&&!dev);
  assert.doesNotMatch(html,/Administrador antiguo · configuración existente|Guardar todos los cambios|Gestión de Banners|DO-NOT-RENDER|<details/);
 }
 assert.doesNotMatch(render({dev:true,loading:true,config:{}}),/data-qa="dev"/);
 assert.doesNotMatch(render({dev:true,config:null}),/data-qa="dev"/);
 assert.match(render({metadata:true,loading:true,config:null}),/data-qa="v2"/);
 assert.equal(render({metadata:true,dev:true,read:true,config:{},tab:"overview"}),"");
});
test("UX07 actual legacy handlers: hosted load, save, reload, file upload and remote image validation are inert",async()=>{
 const calls=[];
 const forbidden=()=>{throw Error("retired side effect");};
 const bindings={env:{DEV:false},bannersConfig:{bonusCode:"synthetic"},
  getBannersConfig:forbidden,saveBannersConfig:forbidden,setBannersLoading:forbidden,setBannersConfig:forbidden,
  setBannersSaving:forbidden,setBannersSaved:forbidden,queryClient:{invalidateQueries:forbidden},alert:forbidden,
  setUploading:forbidden,window:{get Image(){return forbidden();}},
  isArticleSlot:true,value:{desktop:{src:"https://fixture.invalid/a"}}
 };
 const fn=(name,b={})=>compile("const LEGACY_BANNER_ADMIN_ENABLED="+switchSource+";\nreturn ("+decl(name).initializer.getText(ast)+");",{...bindings,...b});
 await fn("handleLoadBanners",{bannersConfig:null})();
 await fn("handleSaveBanners")();
 await fn("handleReloadBanners")();
 await fn("handleImageUpload")({get target(){return forbidden();}},"desktop","src");
 fn("validateRemoteBanner")("desktop","https://fixture.invalid/a");
 await fn("handleLoadBanners",{env:{DEV:true},bannersConfig:null,
  getBannersConfig:async()=>{calls.push("read");return {synthetic:true};},
  setBannersLoading:x=>calls.push(x),setBannersConfig:x=>calls.push(x)
 })();
 assert.deepEqual(calls,[true,"read",{synthetic:true},false]);
 assert.ok(source.includes('if (t.key === "banners" && (LEGACY_BANNER_ADMIN_ENABLED || import.meta.env.DEV)) handleLoadBanners();'));
 assert.ok(source.includes('if (tab === "banners" && t.key !== tab && CAN_USE_RELEASE_METADATA && !bannerExitGuard.current?.()) return;'));
});
