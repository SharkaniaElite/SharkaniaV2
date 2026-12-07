import assert from "node:assert/strict";
import {test} from "node:test";
import {readFileSync} from "node:fs";
import ts from "typescript";
const source=readFileSync(new URL("../src/lib/marketing-v2/core.ts",import.meta.url),"utf8");
const {resolveMarketingPage}=await import("data:text/javascript;base64,"+Buffer.from(ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2023,module:ts.ModuleKind.ESNext}}).outputText).toString("base64"));
test("six hypothetical approved home alternatives cannot expand canonical two-block limit",()=>{
 const startsAt="2026-12-01T00:00:00Z",endsAt="2026-12-31T00:00:00Z";
 const campaigns=Array.from({length:6},(_,i)=>({id:"c"+i,partnerId:"p"+i,status:"approved",title:"Synthetic",disclosure:"Synthetic",sourceUrl:"https://example.test/source",destinationUrl:"https://example.test/dest",startsAt,endsAt,documentedIndefinite:false,verifiedAt:startsAt,reviewDueAt:endsAt,minAge:18}));
 const partners=campaigns.map(c=>({id:c.partnerId,active:true,approvedDestinationHosts:["example.test"]}));
 const permissions=campaigns.map(c=>({campaignId:c.id,countryCode:"CL",advertising:"allowed",operatorEligible:true,evidenceUrl:"https://example.test/evidence",legalReviewedAt:startsAt,legalReviewDueAt:endsAt}));
 for(const device of ["desktop","mobile"]){
  const creatives=campaigns.map((c,i)=>({id:"k"+i,campaignId:c.id,device,format:i<2?"compact":"card",width:i<2?(device==="desktop"?728:320):720,height:i<2?(device==="desktop"?90:100):405,src:"https://example.test/asset",alt:"Synthetic",approved:true}));
  const assignments=campaigns.map((c,i)=>({id:"a"+i,campaignId:c.id,placement:i<2?"home_featured":"home_directory",enabled:true,priority:0,creativeId:"k"+i}));
  const input={enabled:true,emergencyOff:false,context:{family:"home",device,countryCode:"CL",verifiedAgeThreshold:18,now:"2026-12-07T00:00:00Z"},partners,campaigns,permissions,creatives,assignments,enabledPlacements:["home_featured","home_directory","promotion_directory"],requestedPlacements:["home_featured","home_directory","home_directory","promotion_directory"],approvedAssetHosts:["example.test"]};
  const selected=resolveMarketingPage(input).filter(d=>d.selection);
  assert.deepEqual(selected.map(d=>d.placement),["home_featured","home_directory"]);
  assert.ok(resolveMarketingPage({...input,enabled:false}).every(d=>d.selection===null));
  assert.ok(resolveMarketingPage({...input,emergencyOff:true}).every(d=>d.selection===null));
  // Deduplication is still applied even when all private alternatives have the same partner.
  const onePartner=campaigns.map(c=>({...c,partnerId:"p0"}));
  assert.equal(resolveMarketingPage({...input,campaigns:onePartner}).filter(d=>d.selection).length,1);
 }
});
