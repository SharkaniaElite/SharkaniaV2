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
test("static legacy sources still exactly match immutable recorded blobs",()=>{
 for(const s of STATIC_LEGACY_SOURCES){const raw=readFileSync(new URL("../"+s.path,import.meta.url));const hash=createHash("sha1").update("blob "+raw.length+"\0").update(raw).digest("hex");assert.equal(hash,s.blob,s.path);for(const marker of s.markers)assert.ok(raw.toString("utf8").includes(marker),s.path+":"+marker);}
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
