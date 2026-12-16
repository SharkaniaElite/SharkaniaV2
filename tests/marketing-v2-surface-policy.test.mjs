import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import ts from "typescript";
const js=ts.transpileModule(readFileSync(new URL("../src/lib/marketing-v2/surface-policy.ts",import.meta.url),"utf8"),{compilerOptions:{target:ts.ScriptTarget.ES2023,module:ts.ModuleKind.ESNext}}).outputText;
const {isolatedSurfacePolicy,LEGACY_SURFACES}=await import("data:text/javascript;base64,"+Buffer.from(js).toString("base64"));
test("migration surface arbitration never falls back on blocked V2, off or unknown modes",()=>{
 assert.equal(LEGACY_SURFACES.length,12);
 for(const mode of ["v2","off",undefined,null,"unknown","legacy"]){
  const p=isolatedSurfacePolicy(mode);assert.equal(p.fallback,false);assert.ok(Object.values(p.legacy).every(x=>x===false));assert.equal(p.v2,mode==="v2");
 }
 assert.ok(Object.values(isolatedSurfacePolicy("legacy",true).legacy).every(Boolean));
 assert.ok(Object.values(isolatedSurfacePolicy("v2",true).legacy).every(x=>!x));
});
