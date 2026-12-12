// Reproducible preactivation-only PR141 SQL pair, NO GO. No DB/network/CLI access.
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFileSync,mkdirSync,writeFileSync} from "node:fs";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
const root=fileURLToPath(new URL("../../",import.meta.url));
const rows=[
 ["simple-surfaces","8377d6e179f8c6246174a2b215c6ff1a126e9c0f","fc542a1192e9253889a1a74af55363a398e6e31b"],
 ["reviewed-contexts","6d4fdc35fffb37c0f51d53d99e5af5f0722d3d93","e5df3b98a19f5a1596576c9457501f84849b54a0"],
 ["reviewed-contexts-admin","f2a187793595af0822f42d1eef4099598b71626c","a289e0969865080af597b4ef232fd11b11622edd"],
 ["reviewed-publisher","b2303e38ba7130a240441938da452474de707460","555330c31040939cf91123b4d9ae494dc278be93"],
 ["surface-proposals","a658f1a7e7b6f94f424d4015abf1288a22b19cd2","71fade7c9e8600579149b6796b29264a8bc75296"],
 ["surface-approval","7f7d523743640cb0835c0f805b6b173e270ea705","10311592936b37f4f4092bee16cfc30b4de5d989"],
 ["reviewed-measurement","27428e6ef8375151a70f33af517e3c03369634cd","4b78542748efcced337a5d45288c10cd4a97ce79"]
];
const hash=(algorithm,data)=>createHash(algorithm).update(data).digest("hex");
const manifest={format:1,release:"PR141",authorization:"NO GO — review only; rollback before activation/history only",sourceBase:"35c3d5eca293b57d640d3818c9570be353c688ab",apply:[],rollback:[]};
const render=(direction,list)=>{
 const reverse=direction==="rollback";
 const parts=list.map(([name,forward,down])=>{
  const path="docs/marketing-v2-"+name+(reverse?"-rollback.NO-GO.sql":"-candidate.sql");
  const expected=reverse?down:forward,bytes=readFileSync(join(root,path));
  const actual=hash("sha1",Buffer.concat([Buffer.from("blob "+bytes.length+"\0"),bytes]));
  assert.equal(actual,expected,"Source drift: "+path);
  const source=bytes.toString("utf8");
  assert.deepEqual(Buffer.from(source),bytes,"UTF-8 source required");
  assert.ok(!source.includes("\r"),"Use exact LF sources");
  const lines=source.split("\n");
  assert.deepEqual(lines.filter(l=>/^[ \t]*(BEGIN|COMMIT|ROLLBACK);[ \t]*$/i.test(l)),["BEGIN;","COMMIT;"],"Unexpected transaction boundary: "+path);
  const begin=lines.indexOf("BEGIN;"),end=lines.indexOf("COMMIT;");
  assert.ok(begin>=0&&lines.slice(0,begin).every(l=>l===""||l.startsWith("--"))&&end>begin&&lines.slice(end+1).every(l=>l===""),"Unexpected outer statements: "+path);
  // Keep every source line except its two exact outer transaction delimiters.
  const body=lines.filter((_,i)=>i!==begin&&i!==end).join("\n");
  manifest[direction].push({path,gitBlob:actual,sha256:hash("sha256",bytes),bytes:bytes.length});
  return "-- BEGIN EXACT SOURCE "+path+" "+actual+"\n"+body+"\n-- END EXACT SOURCE "+path+"\n";
 });
 return "-- SHARKANIA PR141 "+direction.toUpperCase()+" — NO GO, review only.\n-- Single transaction; preserves all source guards. No activation authorized.\nBEGIN;\n"+parts.join("\n")+"COMMIT;\n";
};
assert.equal(process.argv.length,3,"Usage: node assemble-pr141-release.mjs <new-output-directory>");
const out=resolve(process.argv[2]);mkdirSync(out,{recursive:false});
const forward=render("apply",rows),rollback=render("rollback",[...rows].reverse());
const files={"SHARKANIA_PR141_APPLY.NO-GO.sql":forward,"SHARKANIA_PR141_ROLLBACK.NO-GO.sql":rollback,"SOURCE-MANIFEST.json":JSON.stringify(manifest,null,2)+"\n"};
for(const [name,content] of Object.entries(files))writeFileSync(join(out,name),content,{flag:"wx"});
writeFileSync(join(out,"SHA256SUMS"),Object.entries(files).map(([name,content])=>hash("sha256",content)+"  "+name).join("\n")+"\n",{flag:"wx"});
console.log("PASS: exact seven source pairs assembled as two single-transaction SQL files; NO GO");
