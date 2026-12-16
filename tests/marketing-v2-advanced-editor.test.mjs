import assert from "node:assert/strict";
import {test} from "node:test";
import {readFileSync} from "node:fs";
const read=p=>readFileSync(new URL("../"+p,import.meta.url),"utf8");
test("advanced editor remains explicit local DEV with no public Storage access",()=>{
 const a=read("src/lib/marketing-v2/advanced-editor.ts");
 assert.match(a,/CAN_PERSIST_LOCAL_DRAFTS && import.meta.env.VITE_MARKETING_V2_ADVANCED==="true"/);
 assert.match(a,/credentials:"omit",cache:"no-store",redirect:"error"/);
 assert.match(a,/Authorization:"Bearer "\+data.session.access_token/);
 assert.doesNotMatch(a,/service_role|getPublicUrl|createSignedUrl/);
 const v=read("vite.config.ts");assert.match(v,/command==="serve" && !isPreview/);assert.match(v,/target:"http:\/\/127\.0\.0\.1:54323"/);
 const ui=read("src/components/admin/marketing-v2-advanced-editor.tsx");assert.match(ui,/URL.revokeObjectURL/);assert.match(ui,/Conservar copia y recargar revisión/);assert.match(ui,/Reintentar la misma subida/);
});
