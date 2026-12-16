import assert from "node:assert/strict";
import {test} from "node:test";
import {readFileSync} from "node:fs";
import ts from "typescript";
const load=async path=>{const src=readFileSync(new URL("../"+path,import.meta.url),"utf8");return import("data:text/javascript;base64,"+Buffer.from(ts.transpileModule(src,{compilerOptions:{target:ts.ScriptTarget.ES2023,module:ts.ModuleKind.ESNext}}).outputText).toString("base64"));};
const {chileLocal,chileInstants,PLACEMENT_LABELS}=await load("src/lib/marketing-v2/admin-ux.ts");
const {PLACEMENTS}=await load("src/lib/marketing-v2/core.ts");
test("all placement keys remain exact, display labels distinct",()=>{
 assert.deepEqual(Object.keys(PLACEMENT_LABELS).sort(),Object.keys(PLACEMENTS).sort());
 assert.equal(new Set(Object.values(PLACEMENT_LABELS)).size,14);
});
test("Chile time is independent of device zone, summer and winter, invalid and empty",()=>{
 assert.deepEqual(chileInstants("2026-12-07T21:00"),["2026-12-08T00:00:00.000Z"]);
 assert.deepEqual(chileInstants("2026-07-07T21:00"),["2026-07-08T01:00:00.000Z"]);
 assert.equal(chileLocal("2026-12-08T00:00:37.123Z"),"2026-12-07T21:00");
 assert.deepEqual(chileInstants("2026-02-30T12:00"),[]);
 assert.deepEqual(chileInstants(""),[]);assert.equal(chileLocal(""),"");
});
test("Chile DST gap rejected, repeated time requires explicit choice",()=>{
 assert.deepEqual(chileInstants("2026-09-06T00:30"),[]);
 assert.deepEqual(chileInstants("2026-04-04T23:30"),["2026-04-05T02:30:00.000Z","2026-04-05T03:30:00.000Z"]);
});
