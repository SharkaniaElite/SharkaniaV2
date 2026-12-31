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
// Exact candidate wrappers; preserve the original manifest and excerpts.
// blog-post has two exact variants, including independent main Rumble edit.
const VERIFIED_CUTOVER_SOURCE_BLOBS={
  "src/components/blog/wpt-banner.tsx": [
    "41a6e5f5d151a058748a200476d458492473e6c5"
  ],
  "src/components/layout/page-shell.tsx": [
    "cd849075721b20fa20d4dcca331fc81a35d79d08",
    // PR #163: add isolated educational sponsor only; reverse exact delta restores original blob.
    "acd336555b4393fb075253adac7557a349457fd2",
    // Exact reviewed responsive header and independent availability provider; legacy mounts preserved.
    "4875a196bcd8516df8c359eecf4648b760246d51",
    // Exact first-party league horizontal replacement; legacy gates and WPT provider preserved.
    "a61ef0b1f9437030d9d24553311d08e339328879"
  ],
  "src/components/marketing/partner-promotion-panel.tsx": [
    "c297f365885a69e2107dfd93ad3c4ecdb5a2c599"
  ],
  "src/components/marketing/promotion-artwork.tsx": [
    "5881e56dbac47ea7d5eb1dcefc5260c4bb459d1d"
  ],
  "src/pages/arena-home.tsx": [
    "7c74c6113daabe40a453f299c9a0d4613fbc042a",
    "ed9c8a5645a4c1a46a790113e06af120472ca04d",
    // PR #154: exact editorial capacity and skeleton delta; reverse delta restores prior blob byte-for-byte.
    "13b6c371b2147422f450619b18d7455206c619e2",
    // Exact editorial-only category expansion on 19/12/2026; no promotion validity or marketing mount changes.
    "de36b78b973e197ab15d401ce51bd3c51ab3c0e6"
  ],
  "src/pages/blog-post.tsx": [
    "83c0c82986b5b0b0076dbaa3da36304c354645cd",
    "29fa446cb29b390fec908d1927e9ffa3ba422c0a",
    "e8de9209abbcd5579f77ad6badfab0a88032205f",
    // Exact verified sidebar-only CSS/mount delta; removing those restores the preceding blob.
    "79d210441076d99343978995088bea95523d30ea",
    // Exact reviewed promotion mount and route-loading guard; reverse delta checked.
    "885fb7e9c48097bcce6d07f6a7e6f186d62206c1",
    // PR #142: exact editorial-only Shorts import and renderer branch; reverse delta restores preceding blob byte-for-byte.
    "cdb6e4440c5ad0e537c72ba017c6043921d09a37",
    // PR #163: responsive educational sponsor only; all previous marketing mounts/excerpts preserved.
    "8e4993ec5a00c68de0f71e83e9558c90e84fb123",
    // Exact sponsor layout and sidebar ordering; all original legacy excerpts preserved.
    "3afa785387dbaf2749611e2f61f8498fa62b17e2"
  ],
  "src/pages/promotions.tsx": [
    "40fa13c58ff7cc0214a5b80989ecbe306b25d3ea",
    "f87ac3116ade3f3b090fdfdb0f706b1adafc31ac"
  ]
};
test("static legacy sources exactly match immutable recorded blobs or separately verified compatible revision",()=>{
 for(const s of STATIC_LEGACY_SOURCES){
  const raw=readFileSync(new URL("../"+s.path,import.meta.url)),hash=createHash("sha1").update("blob "+raw.length+"\0").update(raw).digest("hex");
  const compatible=VERIFIED_COMPATIBLE_SOURCE_BLOBS[s.path];
  if(compatible)assert.equal(s.blob,compatible.original,s.path+": historical provenance");
  assert.ok(hash===s.blob||(compatible&&hash===compatible.blob)||VERIFIED_CUTOVER_SOURCE_BLOBS[s.path]?.includes(hash),s.path+": unverified source blob "+hash);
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
