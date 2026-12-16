import assert from "node:assert/strict";
import {test} from "node:test";
import {readFileSync} from "node:fs";
import ts from "typescript";
const read=p=>readFileSync(new URL("../"+p,import.meta.url),"utf8");
const source=read("src/lib/marketing-v2/banner-exit-guard.ts");
const {bannerExitDecision,allowBannerExit}=await import("data:text/javascript;base64,"+Buffer.from(ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2023,module:ts.ModuleKind.ESNext}}).outputText).toString("base64"));
test("UX06E all eight exit states: operation and retry take precedence over unsaved changes",()=>{
 for(const busy of [false,true])for(const pending of [false,true])for(const dirty of [false,true]){
  assert.equal(bannerExitDecision({busy,pending,dirty}),busy||pending?"blocked":dirty?"confirm":"allow");
 }
});
test("UX06E clean exits, cancel preserves editor, explicit discard permits exit, operation cannot be overridden",()=>{
 for(const answer of [false,true]){
  let confirms=0,alerts=0;
  const ask=()=>{confirms++;return answer;},notify=()=>{alerts++;};
  assert.equal(allowBannerExit("allow",ask,notify),true);
  assert.equal(allowBannerExit("confirm",ask,notify),answer);
  assert.equal(allowBannerExit("blocked",ask,notify),false);
  assert.equal(confirms,1);assert.equal(alerts,1);
 }
});
test("UX06E guard is wired before parent tab change and covers private editor state, with cleanup",()=>{
 const parent=read("src/pages/super-admin.tsx"),editor=read("src/components/admin/marketing-v2-advanced-editor.tsx");
 assert.ok(parent.includes('tab === "banners" && t.key !== tab && CAN_USE_RELEASE_METADATA && !bannerExitGuard.current?.()) return;\\n                  setTab(t.key);'.replace("\\n","\n")));
 assert.ok(parent.includes("<MarketingV2AdvancedEditor metadataOnly exitGuard={bannerExitGuard} />"));
 assert.ok(editor.includes("dirty||editorialDirty||partnerDirty||!!file||!!alt||!!reason||catalog.some(c=>!c.persistedId)"));
 assert.ok(editor.includes('locked.current?"blocked":exitDecision'));
 assert.ok(editor.includes("if(exitGuard.current===guard)exitGuard.current=null"));
 assert.ok(editor.includes('window.removeEventListener("beforeunload",warn)'));
 assert.ok(editor.includes('if(event==="SIGNED_OUT")'));
 assert.doesNotMatch(source,/localStorage|sessionStorage|fetch\(|supabase|rpc\(/);
});
