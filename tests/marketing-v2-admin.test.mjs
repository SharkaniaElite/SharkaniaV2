import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";
const source=readFileSync(new URL("../src/lib/marketing-v2/admin-model.ts",import.meta.url),"utf8");
const js=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2023,module:ts.ModuleKind.ESNext}}).outputText;
const {inspectLegacy,newDraft,draftIssues,LEGACY_MAP,CREATIVE_SIZES}=await import("data:text/javascript;base64,"+Buffer.from(js).toString("base64"));
const day="2026-12-05";
const fixture=()=>({bonusCode:"",slots:Object.fromEntries(Object.keys(LEGACY_MAP).map(k=>[k,{desktop:null,mobile:null,enabled:true}]))});
test("all 12 legacy placements and both devices mapped without publishing",()=>{
 const rows=inspectLegacy(fixture(),day);assert.equal(rows.length,24);assert.ok(rows.every(r=>r.disposition==="empty"));
 assert.equal(rows.filter(r=>r.exclusive).length,4);assert.equal(LEGACY_MAP.top_global,null);
});
test("legacy reviewed piece remains draft and input is unchanged",()=>{
 const i=fixture();i.slots.mid.desktop={src:"https://asset.example/x",href:"https://example.test/x",width:970,height:250,
 label:"Old Ignition label",partner_id:"wptglobal",verified_on:"2026-11-28",review_by:"2026-12-30",source_url:"https://example.test/terms"};
 const before=JSON.stringify(i);const r=inspectLegacy(i,day).find(x=>x.slot==="mid"&&x.device==="desktop");
 assert.equal(r.disposition,"draft");assert.ok(r.issues.includes("Permiso legal y vigencia oficial sin confirmar"));
 assert.ok(r.issues.includes("Nombre no coincide con sala"));assert.equal(JSON.stringify(i),before);
});
test("expired review, invalid dimensions, disabled and legacy geo variant stay blocked",()=>{
 const i=fixture();i.slots.super_left={enabled:false,mobile:{src:"https://asset.example/x",href:"https://example.test",width:720,height:405,
 label:"Legacy",verified_on:"2026-11-02",review_by:"2026-12-02",us_href:"https://example.test/us"},desktop:null};
 const r=inspectLegacy(i,day).find(x=>x.slot==="super_left"&&x.device==="mobile");
 for(const issue of ["Revisión pendiente o vencida","Formato por revisar","Desactivado en legacy","Variante territorial histórica: no importar automáticamente"]) assert.ok(r.issues.includes(issue));
});
test("new local drafts cannot inherit approval",()=>{
 const d=newDraft("synthetic");assert.equal(d.status,"draft");assert.equal(d.marketPermission,"pending");
 assert.ok(draftIssues(d).includes("Permiso territorial y revisión jurídica pendientes"));assert.deepEqual(CREATIVE_SIZES.billboard.mobile,[640,200]);
});
test("candidate SQL remains outside migration path and denies browser writes",()=>{
 const sql=readFileSync(new URL("../docs/marketing-v2-schema-candidate.sql",import.meta.url),"utf8");
 assert.equal((sql.match(/create table public\.marketing_/g)||[]).length,7);
 assert.match(sql,/enable row level security/);assert.match(sql,/revoke all on table public\.%I from public, anon, authenticated, service_role/);
 assert.match(sql,/using \(\(select public\.is_super_admin\(\)\)\)/);assert.doesNotMatch(sql,/grant (insert|update|delete|all)/i);
});
