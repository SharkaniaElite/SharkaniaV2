import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";
const source = readFileSync(new URL("../src/lib/marketing-v2/core.ts", import.meta.url), "utf8");
const js = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.ESNext } }).outputText;
const { resolveMarketingPage, MARKETING_V2_DEFAULT_ENABLED } = await import("data:text/javascript;base64," + Buffer.from(js).toString("base64"));
const now = "2026-12-05T12:00:00Z", earlier = "2026-12-01T00:00:00Z", later = "2026-12-10T00:00:00Z";
const fixture = () => ({
  enabled: true, emergencyOff: false, context: { family:"article", device:"desktop", countryCode:"XY",
    verifiedAgeThreshold:21, now, contentId:"synthetic-article", articleLength:"long" },
  partners:[{id:"a",active:true,approvedDestinationHosts:["partner.example"]}],
  campaigns:[{id:"c",partnerId:"a",status:"approved",title:"Synthetic fixture",disclosure:"Commercial disclosure",
    sourceUrl:"https://source.example/terms",destinationUrl:"https://partner.example/details",startsAt:earlier,
    endsAt:later,documentedIndefinite:false,verifiedAt:earlier,reviewDueAt:later,minAge:18}],
  permissions:[{campaignId:"c",countryCode:"XY",advertising:"allowed",operatorEligible:true,
    evidenceUrl:"https://legal.example/evidence",legalReviewedAt:earlier,legalReviewDueAt:later}],
  creatives:[{id:"i",campaignId:"c",device:"desktop",format:"billboard",src:"https://assets.example/i.webp",
    width:970,height:250,alt:"Synthetic fixture",approved:true}],
  assignments:[{id:"x",campaignId:"c",placement:"article_mid",enabled:true,priority:10}],
  enabledPlacements:["article_mid","article_end","article_sidebar"],requestedPlacements:["article_mid"],
  approvedAssetHosts:["assets.example"]
});
const result = i => resolveMarketingPage(i)[0];
const blocked = (mutate, reason) => { const i=fixture();mutate(i);assert.equal(result(i).selection,null);assert.ok(result(i).reasons.includes(reason), JSON.stringify(result(i))); };
test("marketing V2 default is OFF and emergency switch wins",()=>{
  assert.equal(MARKETING_V2_DEFAULT_ENABLED,false);
  blocked(i=>delete i.enabled,"disabled");blocked(i=>i.emergencyOff=true,"disabled");blocked(i=>delete i.emergencyOff,"disabled");
});
test("valid synthetic approved record can be resolved in isolated preview",()=>assert.deepEqual(result(fixture()).selection,{placement:"article_mid",campaignId:"c",partnerId:"a",creativeId:"i"}));
test("private and unknown routes deny publication",()=>{
  for (const family of ["private","account","legal","responsible_gaming","tools","unknown","constructor","toString"]) blocked(i=>i.context.family=family,"route_excluded");
});
test("unknown country, age, or timestamp fails closed",()=>{
  blocked(i=>i.context.countryCode=null,"ineligible_audience");blocked(i=>i.context.verifiedAgeThreshold=null,"ineligible_audience");
  blocked(i=>i.context.verifiedAgeThreshold=17,"ineligible_audience");blocked(i=>i.context.verifiedAgeThreshold=NaN,"ineligible_audience");
  blocked(i=>i.context.now="2026-02-30T00:00:00Z","ineligible_audience");
});
test("market permission requires explicit unique approval and operator eligibility",()=>{
  blocked(i=>i.permissions=[],"market_blocked");blocked(i=>i.permissions[0].advertising="pending","market_blocked");
  blocked(i=>i.permissions[0].advertising="denied","market_blocked");blocked(i=>i.permissions[0].operatorEligible=false,"market_blocked");
  blocked(i=>i.permissions[0].legalReviewDueAt=now,"market_blocked");blocked(i=>i.permissions.push({...i.permissions[0]}),"market_blocked");
  blocked(i=>i.permissions[0].evidenceUrl="http://legal.example","market_blocked");
});
test("campaign status and exact time boundaries",()=>{
  for(const status of ["draft","paused","archived"]) blocked(i=>i.campaigns[0].status=status,"campaign_not_approved");
  blocked(i=>i.campaigns[0].startsAt=later,"invalid_campaign");
  blocked(i=>{i.campaigns[0].startsAt="2026-12-06T00:00:00Z"},"not_started");
  blocked(i=>i.campaigns[0].endsAt=now,"expired");blocked(i=>i.campaigns[0].reviewDueAt=now,"review_required");
  blocked(i=>i.campaigns[0].endsAt=null,"invalid_campaign");
  const i=fixture();i.campaigns[0].startsAt=now;assert.ok(result(i).selection);
});
test("HTTPS and exact host allowlists reject unsafe destinations and assets",()=>{
  for(const url of ["javascript:alert(1)","https://partner.example.evil.example","https://user@partner.example","https://partner.example:8443"])
    blocked(i=>i.campaigns[0].destinationUrl=url,"invalid_campaign");
  blocked(i=>i.creatives[0].src="https://evil.example/x","creative_missing");
  blocked(i=>i.creatives[0].width=969,"creative_missing");
  blocked(i=>i.creatives[0].approved=false,"creative_missing");
  blocked(i=>i.context.device="mobile","creative_missing");
});
test("resolved content, exclusivity and article length are mandatory",()=>{
  blocked(i=>delete i.context.contentId,"unresolved_context");
  blocked(i=>i.context.exclusivePartnerId="other","exclusive_partner");
  blocked(i=>i.context.articleLength="short","placement_incompatible");
  blocked(i=>delete i.context.articleLength,"unresolved_context");
  blocked(i=>i.assignments[0].contentId="other","assignment_ineligible");
});
test("placement disable, assignment pause and assignment time limits are binding",()=>{
  blocked(i=>i.enabledPlacements=[],"placement_disabled");
  blocked(i=>i.assignments[0].enabled=false,"assignment_ineligible");
  blocked(i=>i.assignments[0].endsAt=now,"assignment_ineligible");
});
test("one page resolution deduplicates and caps blocks",()=>{
  const i=fixture();i.requestedPlacements=["article_mid","article_end","article_sidebar","article_mid"];
  i.assignments.push({...i.assignments[0],id:"y",placement:"article_end"});
  const d=resolveMarketingPage(i);assert.equal(d.length,3);assert.ok(d[0].selection);assert.ok(d[1].reasons.includes("duplicate"));
  for(const [id,placement,format,w,h] of [["b","article_end","billboard",970,250],["z","article_sidebar","rectangle",300,250]]) {
    i.partners.push({...i.partners[0],id});i.campaigns.push({...i.campaigns[0],id,partnerId:id});
    i.permissions.push({...i.permissions[0],campaignId:id});i.creatives.push({...i.creatives[0],id,campaignId:id,format,width:w,height:h});
    i.assignments.push({id,campaignId:id,placement,enabled:true,priority:1});
  }
  const capped=resolveMarketingPage(i);assert.ok(capped[0].selection);assert.ok(capped[1].selection);assert.deepEqual(capped[2].reasons,["page_limit"]);
});
test("mobile sidebar and unresolved sponsor detail cannot publish",()=>{
  blocked(i=>{i.context.device="mobile";i.requestedPlacements=["article_sidebar"]},"placement_incompatible");
  blocked(i=>{i.context.family="promotion_detail";i.requestedPlacements=["promotion_detail"]},"unresolved_context");
});
test("content scope wins over generic priority and ordering is deterministic",()=>{
  const i=fixture();
  i.partners.push({...i.partners[0],id:"b"});
  i.campaigns.push({...i.campaigns[0],id:"b",partnerId:"b"});
  i.permissions.push({...i.permissions[0],campaignId:"b"});
  i.creatives.push({...i.creatives[0],id:"b",campaignId:"b"});
  i.assignments.push({id:"b",campaignId:"b",placement:"article_mid",enabled:true,priority:0,contentId:"synthetic-article"});
  assert.equal(result(i).selection.campaignId,"b");i.assignments.reverse();assert.equal(result(i).selection.campaignId,"b");
});

test("publisher declaration requires exact campaign-market approval and never asserts verified age",()=>{
 const i=fixture();i.context.verifiedAgeThreshold=null;i.context.declaredAgeThreshold=18;
 assert.equal(result(i).selection,null);
 i.permissions[0].ageControlMethod="declared_18";assert.ok(result(i).selection);
 i.campaigns[0].minAge=21;assert.equal(result(i).selection,null);
 i.campaigns[0].minAge=18;i.permissions[0].advertising="pending";assert.equal(result(i).selection,null);
 i.permissions[0].advertising="allowed";i.context.countryCode="US";assert.equal(result(i).selection,null);
 i.context.countryCode="XY";i.context.verifiedAgeThreshold=18;assert.equal(result(i).selection,null,"ambiguous evidence");
 i.context.verifiedAgeThreshold=null;i.context.declaredAgeThreshold=21;assert.equal(result(i).selection,null);
 i.context.declaredAgeThreshold=18;i.permissions[0].ageControlMethod="unknown";assert.equal(result(i).selection,null);
 delete i.context.declaredAgeThreshold;i.context.verifiedAgeThreshold=21;delete i.permissions[0].ageControlMethod;assert.ok(result(i).selection,"strict baseline retained");
});

test("unknown network risk is a WPT-only declared-age per-market exception, not a site access decision",()=>{
 const i=fixture();i.context.verifiedAgeThreshold=null;i.context.declaredAgeThreshold=18;i.context.networkRisk="unknown";
 i.permissions[0].ageControlMethod="declared_18";i.partners[0].slug="wptglobal";
 // Only the exact existing persisted WPT partner slug is eligible; no aliases.
 assert.equal(result(i).selection,null);
 i.permissions[0].networkRiskMethod="wpt_location_only";assert.ok(result(i).selection);
 i.partners[0].slug="another-room";assert.equal(result(i).selection,null);
 i.partners[0].slug="wptglobal";i.context.networkRisk="suspected";assert.equal(result(i).selection,null);
 i.context.networkRisk="unknown";i.permissions[0].advertising="denied";assert.equal(result(i).selection,null);
 i.permissions[0].advertising="allowed";i.context.countryCode=null;assert.equal(result(i).selection,null);
 i.context.countryCode="XY";delete i.context.declaredAgeThreshold;i.context.verifiedAgeThreshold=21;assert.equal(result(i).selection,null);
 i.context.networkRisk="clear";assert.ok(result(i).selection);
});
