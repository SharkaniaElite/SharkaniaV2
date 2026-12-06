import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
const read=p=>readFileSync(new URL("../"+p,import.meta.url),"utf8");
test("metadata writer gate preserves existing three private writer bodies exactly",()=>{
 const gate=read("docs/marketing-v2-editor-control-candidate.sql");
 assert.match(gate,/enabled boolean not null default false/);
 assert.match(gate,/where singleton and enabled for share/);
 for(const source of ["draft-writer","advanced-editor"]){
  const old=read("docs/marketing-v2-"+source+"-candidate.sql");
  for(const m of old.matchAll(/create function marketing_v2_private\.(?:save_draft|save_advanced_draft|stop_draft)\([\s\S]*?^end \$\$;/gm)){
   assert.ok(gate.includes(m[0].replace("create function","create or replace function").replace("\nbegin\n","\nbegin\n perform marketing_v2_private.require_editor_enabled();\n")));
  }
 }
});
test("metadata-only UI opt-in never enables local creative transport",()=>{
 const client=read("src/lib/marketing-v2/advanced-editor.ts"),ui=read("src/components/admin/marketing-v2-advanced-editor.tsx"),admin=read("src/pages/super-admin.tsx");
 assert.ok(client.includes('!import.meta.env.DEV && import.meta.env.VITE_MARKETING_V2_ADMIN_METADATA === "true"'));
 assert.ok(client.includes('function guard(){if(!CAN_USE_ADVANCED_EDITOR)'));
 assert.ok(client.includes('async function request(path:string,body?:Upload){\n guard();'));
 assert.ok(client.includes('export async function makeUpload(d:EditorDraft,file:File,device:Device,format:Format,alt:string):Promise<Upload>{\n guard();'));
 assert.ok(ui.includes('{!metadataOnly && <div'));
 assert.ok(admin.includes('import { CAN_USE_RELEASE_METADATA } from "../lib/marketing-v2/advanced-editor";'));
 assert.ok(client.includes('window.location.origin==="https://sharkania.com"'));
 assert.ok(client.includes('==="https://nhpjzywfzljtlqaigzed.supabase.co"'));
 const mount='{CAN_USE_RELEASE_METADATA && <MarketingV2AdvancedEditor metadataOnly />}';
 assert.equal(admin.split(mount).length,2);
 assert.ok(admin.indexOf(mount)<admin.indexOf('{!bannersLoading && bannersConfig && ('));
 assert.ok(admin.indexOf(mount)<admin.indexOf('{bannersLoading && (',admin.indexOf(mount)));
});
