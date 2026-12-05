import assert from "node:assert/strict";
import {test} from "node:test";
import {readFileSync} from "node:fs";
import {createHash} from "node:crypto";
import {buildLegacyDryRun,STATIC_LEGACY_SOURCES,STATIC_LEGACY_ITEMS} from "../src/lib/marketing-v2/legacy-dry-run.mjs";
test("dry-run preserves all inputs, slots, overrides, promotions and exclusive sources without writes",()=>{
 const input={today:"2026-12-05",banners:{bonusCode:"QA",floatingCta:{active:false,us_link:"https://example.test"},slots:{mid:{enabled:false,desktop:{src:"https://example.test/image",href:"https://example.test",partner_id:"wptglobal",label:"Ignition",width:970,height:250,verified_on:"2026-11-01",review_by:"2026-12-01"}}}},posts:[{id:"p1",slug:"sample",category:"Promociones",published:true,tags:["partner:wptglobal","verified-on:2026-11-01","review-by:2026-12-01"],custom_banner_mid_src:"https://example.test/a",custom_banner_mid_href:"https://example.test/b"},{id:"p2",slug:"bases-oficiales-liga-sharkania-noviembre-2026",category:"Noticias",published:true}]};
 const before=JSON.stringify(input),r=buildLegacyDryRun(input,STATIC_LEGACY_SOURCES);
 assert.equal(JSON.stringify(input),before);assert.deepEqual(r.originalBanners,input.banners);assert.deepEqual(r.originalPosts,input.posts);
 assert.equal(r.counts.site_setting_slot,24);assert.equal(r.counts.article_override,1);assert.equal(r.counts.editorial_promotion,1);assert.equal(r.counts.exclusive_article,1);
 assert.equal(r.writes,0);assert.equal(r.approved,0);assert.equal(r.groups,0);assert.ok(r.rows.every(x=>!x.enabled&&x.permission==="pending"));
 assert.equal(r.rows.find(x=>x.id==="slot:top_global:desktop").suggestedPlacement,null);
 assert.ok(r.rows.find(x=>x.id==="slot:mid:desktop").issues.includes("Label/partner mismatch"));
 assert.ok(r.rows.find(x=>x.id==="slot:mid:desktop").issues.includes("Editorial review missing or expired"));
 assert.equal(r.rows.find(x=>x.id==="floating:configured").legacyEnabled,false);
 assert.equal(r.rows.find(x=>x.id==="ignition:p2").exclusive,true);
});
// Original manifest stays immutable. main advanced independently to a verified Rumble-only
// revision of blog-post.tsx; its exact blob is compatible, not a wildcard for future changes.
// Both historical branch and pull_request merge checkout must pass; all markers/excerpts still checked.
const VERIFIED_COMPATIBLE_SOURCE_BLOBS={
 "src/pages/blog-post.tsx":{original:"e935d54f8d2725caf65d2b0dadb9782ef39674a2",commit:"8d38c27cb53ef201112bba2c42a70aa18396c639",blob:"f80d6f0c878331d9bd5f8568ab9c3186243d769e"}
};
test("static legacy sources exactly match immutable recorded blobs or separately verified compatible revision",()=>{
 for(const s of STATIC_LEGACY_SOURCES){
  const raw=readFileSync(new URL("../"+s.path,import.meta.url)),hash=createHash("sha1").update("blob "+raw.length+"\0").update(raw).digest("hex");
  const compatible=VERIFIED_COMPATIBLE_SOURCE_BLOBS[s.path];
  if(compatible)assert.equal(s.blob,compatible.original,s.path+": historical provenance");
  assert.ok(hash===s.blob||(compatible&&hash===compatible.blob),s.path+": unverified source blob "+hash);
  for(const marker of s.markers)assert.ok(raw.toString("utf8").includes(marker),s.path+":"+marker);
 }
});

test("every hardcoded variant preserves an exact source excerpt and remains blocked",()=>{
 const r=buildLegacyDryRun({today:"2026-12-05",banners:null,posts:[]},STATIC_LEGACY_SOURCES);
 assert.equal(r.counts.code_variant,27);
 assert.ok(r.rows.filter(x=>x.kind==="code_variant").every(x=>x.disposition==="blocked"&&!x.enabled));
 assert.equal(new Set(STATIC_LEGACY_ITEMS.map(x=>x.id)).size,STATIC_LEGACY_ITEMS.length);
 for(const item of STATIC_LEGACY_ITEMS){
  const raw=readFileSync(new URL("../"+item.path,import.meta.url),"utf8");
  assert.ok(raw.includes(item.sourceText),item.id);
  assert.equal(item.blob,STATIC_LEGACY_SOURCES.find(x=>x.path===item.path).blob);
 }
});
