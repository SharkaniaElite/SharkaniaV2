import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createHash} from "node:crypto";
import {test} from "node:test";
test("UX06B delta is exact, separate from thirteen historical release files, unauthorized",()=>{
 const root=new URL("../",import.meta.url),base=new URL("supabase/marketing-v2-release/",root);
 const raw=readFileSync(new URL("manifest.json",base));
 const digest=(alg,b)=>createHash(alg).update(b).digest("hex");
 const blob=b=>digest("sha1",Buffer.concat([Buffer.from("blob "+b.length+"\0"),b]));
 const m=JSON.parse(readFileSync(new URL("ux06b-manifest.json",base),"utf8")),f=m.file;
 assert.equal(m.production_apply_authorized,false);assert.equal(m.previous_release_files,13);
 assert.equal(JSON.parse(raw).files.length,13);assert.equal(blob(raw),m.previous_manifest_blob);
 assert.equal(f.order,14);assert.equal(f.remote_version,null);
 const b=readFileSync(new URL(f.file,base)),source=readFileSync(new URL(f.source,root));
 assert.deepEqual(b,source);assert.equal(b.length,f.bytes);assert.equal(digest("sha256",b),f.sha256);assert.equal(blob(b),f.git_blob_sha1);
 assert.ok(!JSON.parse(raw).files.some(x=>x.release_id===f.release_id));
});
