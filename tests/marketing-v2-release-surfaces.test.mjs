import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
import {test} from "node:test";
import React from "react";
import {renderToStaticMarkup} from "react-dom/server";
import ts from "typescript";
const read=p=>readFileSync(new URL("../"+p,import.meta.url),"utf8");
const require=createRequire(import.meta.url);
function load(path,dependencies={}){
 const js=ts.transpileModule(read(path),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
 const module={exports:{}};
 new Function("require","module","exports",js)(id=>Object.hasOwn(dependencies,id)?dependencies[id]:require(id),module,module.exports);
 return module.exports;
}
const policy=load("src/lib/marketing-v2/surface-policy.ts");
const {releaseSurfacePolicy,LEGACY_SURFACES}=policy;
const {MarketingV2ReleaseBoundary,LegacySurfaceGate}=load("src/components/marketing/marketing-v2-release-boundary.tsx",{"../../lib/marketing-v2/surface-policy":policy});
test("pre-cutover legacy baseline, explicit off, unsupported v2 and malformed mode fail closed",()=>{
 for(const mode of [undefined,"legacy"]) {
  const p=releaseSurfacePolicy(mode);assert.equal(p.v2,false);assert.equal(p.fallback,false);assert.ok(Object.values(p.legacy).every(Boolean));
 }
 for(const mode of ["off","v2",null,"","LEGACY",true,"unknown"]){
  const p=releaseSurfacePolicy(mode);assert.equal(p.v2,false);assert.equal(p.fallback,false);assert.ok(Object.values(p.legacy).every(x=>x===false));
 }
});
test("actual React release boundary renders legacy children only in baseline; unknown context fails closed",()=>{
 let renders=0;
 function Child({surface}){renders++;return React.createElement("span",{"data-surface":surface},surface);}
 const children=()=>LEGACY_SURFACES.map(s=>React.createElement(LegacySurfaceGate,{surface:s,key:s},React.createElement(Child,{surface:s})));
 for(const mode of [undefined,"legacy","off","v2","unexpected"]){
  renders=0;const html=renderToStaticMarkup(React.createElement(MarketingV2ReleaseBoundary,{configuredMode:mode},React.createElement("main",null,React.createElement("p",null,"Editorial retained"),children())));
  const expected=mode===undefined||mode==="legacy"?12:0;
  assert.equal(renders,expected);assert.equal((html.match(/data-surface=/g)||[]).length,expected);assert.ok(html.includes("Editorial retained"));
 }
 renders=0;assert.equal(renderToStaticMarkup(React.createElement(React.Fragment,null,children())),"");assert.equal(renders,0);
});
test("all twelve known surfaces are connected to actual mount sites; archive remains outside gates",()=>{
 const paths=["src/App.tsx","src/components/layout/page-shell.tsx","src/pages/arena-home.tsx","src/pages/promotions.tsx","src/pages/blog-post.tsx","src/components/blog/wpt-banner.tsx","src/components/marketing/partner-promotion-panel.tsx","src/components/marketing/promotion-artwork.tsx"];
 const source=paths.map(read).join("\n");
 for(const surface of LEGACY_SURFACES)assert.ok(source.includes('"'+surface+'"'),surface);
 const app=read(paths[0]);assert.ok(app.includes("MarketingV2ReleaseBoundary configuredMode={import.meta.env.VITE_MARKETING_V2_SURFACE_MODE}"));
 assert.ok(app.includes('<LegacySurfaceGate surface="floating_cta"><FloatingCTA /></LegacySurfaceGate>'));
 const shell=read(paths[1]);assert.ok(shell.includes('<LegacySurfaceGate surface="top_global">'));assert.ok(shell.includes('<LegacySurfaceGate surface="verified_strip">'));
 const home=read(paths[2]);assert.ok(home.includes('<LegacySurfaceGate surface="home_grid"><VerifiedSecondaryBannerStrip /></LegacySurfaceGate>'));
 const directory=read(paths[3]);assert.match(directory,/<\/LegacySurfaceGate>\s*\{!loading && archivePromos\.length > 0/);
 const blog=read(paths[4]);assert.equal((blog.match(/surface="article_override"/g)||[]).length,3);assert.equal((blog.match(/surface="ignition_exclusive"/g)||[]).length,4);
 const boundary=read("src/components/marketing/marketing-v2-release-boundary.tsx");assert.ok(!boundary.includes("fetch("));
});
