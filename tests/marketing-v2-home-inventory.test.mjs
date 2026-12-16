import assert from "node:assert/strict";
import {test} from "node:test";
import {readFileSync} from "node:fs";
import ts from "typescript";
const load=(name,replacements={})=>{
 let source=readFileSync(new URL("../src/lib/marketing-v2/"+name+".ts",import.meta.url),"utf8");
 for(const [from,to] of Object.entries(replacements))source=source.replaceAll('"./'+from+'"',JSON.stringify(to));
 return "data:text/javascript;base64,"+Buffer.from(ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2023,module:ts.ModuleKind.ESNext}}).outputText).toString("base64");
};
const core=load("core"),admin=load("admin-model");
const {homeGroups,homeFormat,homeCompatible,homeSelection}=await import(load("home-inventory",{core,"admin-model":admin}));
const {resolveMarketingPage}=await import(core);
const campaign=(id,placements,status="draft")=>({id,persistedId:id,title:id,partner:"same-partner",status,placements});
const pair=(placement,desktop,mobile,explicitDeviceSelection=true)=>({placement,desktop,mobile,explicitDeviceSelection});
const piece=(id,device,format,width,height)=>({id,device,format,width,height,alt:id,version:1,checksum:"synthetic"});
test("one compact and four independent card proposals remain distinct even for one partner; unassigned card retained separately",()=>{
 const entries=[campaign("left",[]),campaign("right",["home_featured"]),...Array.from({length:4},(_,i)=>campaign("grid"+i,["home_directory"]))];
 const groups=homeGroups([...entries,{...campaign("local",["home_directory"]),persistedId:undefined}]);
 assert.deepEqual(groups.map(g=>g.campaigns.map(c=>c.id)),[["right"],["grid0","grid1","grid2","grid3"]]);
 assert.equal(entries.length,6);
 assert.equal(homeGroups([campaign("both",["home_featured","home_directory"],"archived")]).flatMap(g=>g.campaigns).length,2);
});
test("exact format/dimensions and device; legacy left card is not compact",()=>{
 assert.deepEqual(homeFormat("home_featured","desktop"),{format:"compact",width:728,height:90});
 assert.deepEqual(homeFormat("home_featured","mobile"),{format:"compact",width:320,height:100});
 for(const device of ["desktop","mobile"]){
  assert.deepEqual(homeFormat("home_directory",device),{format:"card",width:720,height:405});
  const p=piece("left",device,"card",720,405);
  assert.equal(homeCompatible(p,"home_featured",device),false);
  assert.equal(homeCompatible(p,"home_directory",device),true);
 }
 assert.equal(homeCompatible(piece("bad","mobile","compact",728,90),"home_featured","mobile"),false);
 assert.equal(homeCompatible(piece("bad","desktop","card",720,405),"home_directory","mobile"),false);
});
test("explicit device empty, implicit and missing proposal do not select any other piece",()=>{
 const p=piece("pc","desktop","card",720,405),m=piece("mobile","mobile","card",720,405);
 assert.equal(homeSelection("home_directory","desktop",[pair("home_directory","pc",null)],[p,m]).piece.id,"pc");
 assert.equal(homeSelection("home_directory","mobile",[pair("home_directory","pc",null)],[p,m]).kind,"empty");
 assert.equal(homeSelection("home_directory","mobile",[pair("home_directory",null,null,false)],[p,m]).kind,"implicit");
 assert.equal(homeSelection("home_directory","mobile",[],[p,m]).kind,"no_proposal");
 assert.equal(homeSelection("home_directory","desktop",[pair("home_directory","mobile",null)],[p,m]).kind,"unavailable");
 assert.equal(homeSelection("home_featured","desktop",[pair("home_featured","pc",null)],[p,m]).kind,"unavailable");
 assert.equal(homeSelection("home_directory","desktop",[pair("home_directory","pc",null),pair("home_directory","pc",null)],[p,m]).kind,"unavailable");
});
test("existing public resolver OFF never publishes home inventory, rejects non-home directory even if requested",()=>{
 const input={enabled:false,emergencyOff:true,context:{family:"home",device:"desktop",countryCode:"CL",verifiedAgeThreshold:18,now:"2026-12-07T00:00:00Z"},partners:[],campaigns:[],permissions:[],creatives:[],assignments:[],enabledPlacements:["home_featured","home_directory","promotion_directory"],requestedPlacements:["home_featured","home_directory","promotion_directory"],approvedAssetHosts:[]};
 assert.ok(resolveMarketingPage(input).every(d=>d.selection===null&&d.reasons.includes("disabled")));
 assert.equal(resolveMarketingPage({...input,enabled:true,emergencyOff:false}).find(d=>d.placement==="promotion_directory").reasons[0],"placement_incompatible");
});
