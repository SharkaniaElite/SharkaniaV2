import assert from "node:assert/strict";
import {test} from "node:test";
import {readFileSync} from "node:fs";
import ts from "typescript";
const src=readFileSync(new URL("../src/lib/marketing-v2/editorial-draft-contract.ts",import.meta.url),"utf8");
const {parsePieceEditorial,parseRedactedPieceEditorial,parseEditorialProposal,editorialPreviewIntent,fillMissingPieceEditorial,pieceEditorialMissing}=await import("data:text/javascript;base64,"+Buffer.from(ts.transpileModule(src,{compilerOptions:{target:ts.ScriptTarget.ES2023,module:ts.ModuleKind.ESNext}}).outputText).toString("base64"));
const id=n=>"00000000-0000-0000-0000-"+String(n).padStart(12,"0");
const metadata={title:"Pieza",description:"Texto",sourceUrl:"https://example.test/fuente",destinationUrl:"https://example.test/pc",verifiedOn:"2026-12-01",reviewBy:"2026-12-31",customText:"Texto propio",customCode:""};
const generic={id:id(1),campaignId:id(2),partnerId:id(3),placement:"article_mid",contentId:null,priority:100,desktop:id(4),mobile:null,enabled:false};
const exact={...generic,id:id(5),campaignId:id(6),partnerId:id(7),contentId:id(8),priority:0,desktop:id(9)};
const piece=(r)=>({id:r.desktop,campaignId:r.campaignId,device:"desktop",format:"billboard",width:970,height:250,approved:false,editorial:{...metadata}});
const input={contentId:id(8),placement:"article_mid",device:"desktop",exclusivePartnerId:null,proposals:[generic,exact],pieces:[piece(generic),piece(exact)]};
test("preserves distinct per-piece editorial text, dates and empty code",()=>{assert.deepEqual(parsePieceEditorial(metadata),metadata);assert.equal(parsePieceEditorial({...metadata,customCode:"SYNTHETIC"}).customCode,"SYNTHETIC");});
test("rejects invalid metadata, unknown fields and fabricated approval",()=>{for(const patch of [{sourceUrl:"javascript:alert(1)"},{destinationUrl:"javascript:alert(1)"},{destinationUrl:"https://u:p@example.test/"},{sourceUrl:"https://u:p@example.test/"},{verifiedOn:"2026-02-30"},{reviewBy:"2026-11-30"},{customCode:"x".repeat(121)},{approved:true}])assert.throws(()=>parsePieceEditorial({...metadata,...patch}));});
test("only disabled article mid/end proposals with valid ids and priority",()=>{assert.deepEqual(parseEditorialProposal(exact),exact);for(const patch of [{enabled:true},{contentId:"article-slug"},{priority:101},{placement:"home_featured"},{mobile:"x"}])assert.throws(()=>parseEditorialProposal({...exact,...patch}));});
test("article-specific intent precedes generic even at lower priority",()=>{assert.equal(editorialPreviewIntent(input).assignmentId,exact.id);});
test("general only when no article override exists",()=>{assert.equal(editorialPreviewIntent({...input,contentId:id(10)}).assignmentId,generic.id);});
test("exclusive requires exact matching partner; never inherits generic or unrelated partner",()=>{assert.equal(editorialPreviewIntent({...input,exclusivePartnerId:id(7)}).pieceId,exact.desktop);assert.equal(editorialPreviewIntent({...input,exclusivePartnerId:id(3)}).kind,"empty");});
test("missing selected device never substitutes generic or other device",()=>{assert.equal(editorialPreviewIntent({...input,device:"mobile"}).kind,"empty");assert.equal(editorialPreviewIntent({...input,proposals:[generic,{...exact,desktop:null}]}).kind,"empty");});
test("ambiguous priority and duplicate IDs fail closed",()=>{assert.equal(editorialPreviewIntent({...input,proposals:[generic,exact,{...exact,id:id(11)}]}).kind,"blocked");assert.equal(editorialPreviewIntent({...input,proposals:[exact,exact]}).kind,"blocked");});
test("cross-campaign, wrong dimensions, wrong device and approved pieces rejected",()=>{for(const patch of [{campaignId:generic.campaignId},{height:90},{device:"mobile"},{approved:true}])assert.equal(editorialPreviewIntent({...input,pieces:[piece(generic),{...piece(exact),...patch}]}).kind,"blocked");});
test("no code inherited from other piece",()=>{const a=piece(generic);a.editorial.customCode="OTHER-SYNTHETIC";const result=editorialPreviewIntent({...input,pieces:[a,piece(exact)]});assert.equal(result.editorial.customCode,"");});
test("article_end distinct and invalid context rejected",()=>{assert.equal(editorialPreviewIntent({...input,placement:"article_end"}).kind,"empty");assert.equal(editorialPreviewIntent({...input,contentId:"unknown"}).kind,"blocked");});

test("private piece destination is independent of source and never inherited",()=>{const a=piece(generic);a.editorial.destinationUrl="https://example.test/other";const b=piece(exact);b.editorial.destinationUrl="";assert.equal(editorialPreviewIntent({...input,pieces:[a,b]}).editorial.destinationUrl,"");assert.equal(parsePieceEditorial({...metadata,destinationUrl:"https://example.test/mobile"}).destinationUrl,"https://example.test/mobile");});

test("raw snapshot must omit destination even when empty; internal sentinel cannot authorize a link",()=>{const redacted={...metadata};delete redacted.destinationUrl;assert.equal(parseRedactedPieceEditorial(redacted).destinationUrl,"");assert.throws(()=>parseRedactedPieceEditorial(metadata));assert.throws(()=>parseRedactedPieceEditorial({...redacted,destinationUrl:""}));});


test("explicit common metadata fills only empty fields and preserves individual destination and code",()=>{
 const blank={title:"",description:"Individual",sourceUrl:"",destinationUrl:"https://example.test/individual",verifiedOn:"",reviewBy:"",customText:"Own",customCode:"OWN"};
 const common={title:"Campaign",sourceUrl:"https://example.test/source",destinationUrl:"https://example.test/common",verifiedOn:"2026-12-11",reviewBy:"2026-12-29"};
 assert.equal(pieceEditorialMissing(blank),true);
 const result=fillMissingPieceEditorial(blank,common,"2026-12-11");
 assert.deepEqual(result,{...blank,title:"Campaign",sourceUrl:common.sourceUrl,verifiedOn:common.verifiedOn,reviewBy:common.reviewBy});
 assert.equal(pieceEditorialMissing(result),false);
 assert.throws(()=>fillMissingPieceEditorial(blank,{...common,verifiedOn:"2026-12-12"},"2026-12-11"));
 assert.throws(()=>fillMissingPieceEditorial(blank,{...common,reviewBy:"2026-12-11"},"2026-12-11"));
 assert.throws(()=>fillMissingPieceEditorial(blank,{...common,sourceUrl:"javascript:alert(1)"},"2026-12-11"));
 assert.throws(()=>fillMissingPieceEditorial({...blank,reviewBy:"2026-12-10"},common,"2026-12-11"));
});

 test("sidebar editorial rectangle is PC-only and preserves exact partner and proposal priority",()=>{
 const a={...generic,placement:"article_sidebar"},b={...exact,placement:"article_sidebar"};
 const pc=r=>({...piece(r),format:"rectangle",width:300,height:250});
 const i={...input,placement:"article_sidebar",proposals:[a,b],pieces:[pc(a),pc(b)]};
 assert.equal(editorialPreviewIntent(i).pieceId,b.desktop);
 assert.equal(editorialPreviewIntent({...i,device:"mobile"}).kind,"empty");
 assert.equal(editorialPreviewIntent({...i,exclusivePartnerId:a.partnerId}).kind,"empty");
 assert.equal(editorialPreviewIntent({...i,pieces:[pc(a),piece(b)]}).kind,"blocked");
 assert.equal(editorialPreviewIntent({...i,proposals:[a,{...b,desktop:null}]}).kind,"empty");
 assert.throws(()=>parseEditorialProposal({...b,mobile:id(20)}));
 });
