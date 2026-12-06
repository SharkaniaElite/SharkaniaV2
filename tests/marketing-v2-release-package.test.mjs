import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createHash} from "node:crypto";
import {test} from "node:test";
test("incremental release preserves exact reviewed candidate blobs and is not authorized for apply",()=>{
 const root=new URL("../",import.meta.url),base=new URL("supabase/marketing-v2-release/",root);
 const manifest=JSON.parse(readFileSync(new URL("manifest.json",base),"utf8"));
 assert.equal(manifest.production_apply_authorized,false);assert.equal(manifest.files.length,11);
 const digest=(alg,b)=>createHash(alg).update(b).digest("hex");
 for(const [i,f] of manifest.files.entries()){
  assert.equal(f.order,i+1);assert.equal(f.remote_version,null);assert.ok(f.release_id.startsWith("marketing_v2_20261206_"));
  const b=readFileSync(new URL(f.file,base)),source=readFileSync(new URL(f.source,root));
  assert.deepEqual(b,source);assert.equal(b.length,f.bytes);assert.equal(digest("sha256",b),f.sha256);
  assert.equal(digest("sha1",Buffer.concat([Buffer.from("blob "+b.length+"\0"),b])),f.git_blob_sha1);
 }
 assert.equal(new Set(manifest.files.map(f=>f.release_id)).size,manifest.files.length);
});
