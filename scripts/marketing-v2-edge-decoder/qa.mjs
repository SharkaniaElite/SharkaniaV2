import assert from "node:assert/strict";
import {readFileSync,writeFileSync,mkdirSync,copyFileSync} from "node:fs";
import {spawn} from "node:child_process";
import {join,dirname} from "node:path";
import {fileURLToPath} from "node:url";
import {sanitizeRaster} from "./adapter.mjs";
const [wasmPath,fixtures,tmp]=process.argv.slice(2);
assert.ok(process.env.GITHUB_ACTIONS==="true"&&wasmPath&&fixtures&&tmp,"isolated CI only");
const module=await WebAssembly.compile(readFileSync(wasmPath));
assert.deepEqual(WebAssembly.Module.imports(module),[]);
const cases=JSON.parse(readFileSync(join(fixtures,"manifest.json"),"utf8"));
for(const c of cases){
 const data=readFileSync(join(fixtures,c.name));
 if(c.ok){
  const out=await sanitizeRaster(module,data,c.w,c.h,c.mime);
  assert.equal(out.mime,"image/png");assert.match(out.sha256,/^[0-9a-f]{64}$/);
  assert.equal(out.sha256,Buffer.from(await crypto.subtle.digest("SHA-256",out.bytes)).toString("hex"));
  writeFileSync(join(fixtures,"node-"+c.name+".png"),out.bytes);
 }else await assert.rejects(()=>sanitizeRaster(module,data,c.w,c.h,c.mime),/invalid_creative/,c.name);
}
// Reproduce the exact constructor replacement used by Supabase Edge Runtime.
const NativeMemory=WebAssembly.Memory;
try{
 WebAssembly.Memory=function patchedMemory(opts){if(typeof opts==="object"&&opts.shared===true)throw TypeError("Creating a shared memory is not supported");return new NativeMemory(opts);};
 const nativeExport=(await WebAssembly.instantiate(module)).exports.memory;
 assert.equal(nativeExport instanceof WebAssembly.Memory,false);
 for(const mime of ["image/png","image/webp"]){
  const c=cases.find(x=>x.ok&&x.mime===mime);assert.ok(c);
  const out=await sanitizeRaster(module,readFileSync(join(fixtures,c.name)),c.w,c.h,c.mime);
  assert.deepEqual(Buffer.from(out.bytes),readFileSync(join(fixtures,"node-"+c.name+".png")));
 }
 const bad=cases.find(x=>!x.ok&&x.mime==="image/png");assert.ok(bad);
 await assert.rejects(()=>sanitizeRaster(module,readFileSync(join(fixtures,bad.name)),bad.w,bad.h,bad.mime),/invalid_creative/);
 console.log("PASS: native WASM memory brand and bounds with Edge Runtime patched constructor");
}finally{WebAssembly.Memory=NativeMemory;}
// Check denial at the raw WASM ABI independently of the JS MIME allowlist.
for(const c of cases.filter(c=>c.mime==="image/jpeg"||c.name.startsWith("jpeg-disguised-"))){
 const data=readFileSync(join(fixtures,c.name));
 if(data.length>2*1024*1024)continue;
 for(const format of [1,2,3]){
  const {memory,input_ptr,sanitize,output_ptr}=(await WebAssembly.instantiate(module)).exports;
  const ptr=input_ptr(data.length);assert.ok(ptr>0,c.name);
  new Uint8Array(memory.buffer,ptr,data.length).set(data);
  // With code 2 every input is denied; disguised JPEG is also denied under PNG/WebP codes.
  // A valid PNG intentionally mislabeled as JPEG is allowed only under its true PNG code.
  if(c.name==="mime-mismatch"&&format===1)continue;
  assert.equal(sanitize(data.length,c.w,c.h,format),0,c.name+" raw ABI "+format);
  assert.equal(output_ptr(),0,c.name);
 }
}
console.log("PASS: JPEG disabled in raw WASM ABI and adapter, including forged EOI and MIME disguises");
console.log("PASS: wasm pixel decoding and sanitization in Node, "+cases.length+" synthetic cases");
const project=join(tmp,"pages-decoder-qa");mkdirSync(join(project,"functions"),{recursive:true});mkdirSync(join(project,"public"));mkdirSync(join(project,"lib"));
copyFileSync(wasmPath,join(project,"lib/decoder.wasm"));
copyFileSync(join(dirname(fileURLToPath(import.meta.url)),"adapter.mjs"),join(project,"lib/adapter.mjs"));
writeFileSync(join(project,"public/index.html"),"isolated QA only");
writeFileSync(join(project,"wrangler.toml"),'name = "marketing-v2-decoder-qa"\ncompatibility_date = "2024-01-01"\npages_build_output_dir = "public"\n');
writeFileSync(join(project,"functions/decode.js"),[
 'import wasm from "../lib/decoder.wasm";',
 'import {sanitizeRaster} from "../lib/adapter.mjs";',
 'export async function onRequest({request}) {',
 ' if(new URL(request.url).hostname!=="127.0.0.1"||request.method!=="POST")return new Response(null,{status:404});',
 ' try {',
 '  const limit=2*1024*1024, reader=request.body?.getReader();if(!reader)throw Error();',
 '  let size=0, parts=[];while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>limit){await reader.cancel();throw Error()}parts.push(value)}',
 '  const data=new Uint8Array(size);let pos=0;for(const part of parts){data.set(part,pos);pos+=part.length}',
 '  const out=await sanitizeRaster(wasm,data,Number(request.headers.get("x-qa-w")),Number(request.headers.get("x-qa-h")),request.headers.get("content-type"));',
 '  return new Response(out.bytes,{headers:{"content-type":out.mime,"x-qa-sha256":out.sha256,"cache-control":"no-store","x-content-type-options":"nosniff"}});',
 ' }catch{return new Response(null,{status:422,headers:{"cache-control":"no-store"}})}',
 '}'
].join("\n"));
const env={...process.env,WRANGLER_SEND_METRICS:"false"};
delete env.CLOUDFLARE_API_TOKEN;delete env.CLOUDFLARE_API_KEY;delete env.CLOUDFLARE_ACCOUNT_ID;
const child=spawn("npx",["--yes","wrangler@4.171.0","pages","dev","public","--ip","127.0.0.1","--port","54325"],{cwd:project,env,stdio:["ignore","pipe","pipe"],detached:true});
let log="";
for(const stream of [child.stdout,child.stderr])stream.on("data",v=>{log=(log+v.toString()).slice(-12000)});
const origin="http://127.0.0.1:54325";
try{
 const deadline=Date.now()+120000;let ready=false;
 while(Date.now()<deadline){
  if(child.exitCode!==null)throw Error("local Pages exited: "+log);
  try{const r=await fetch(origin+"/",{signal:AbortSignal.timeout(1000)});if(r.ok&&(await r.text()).includes("isolated QA only")){ready=true;break}}catch{}
  await new Promise(r=>setTimeout(r,250));
 }
 assert.ok(ready,"local Pages did not start: "+log);
 for(const c of cases){
  const r=await fetch(origin+"/decode",{method:"POST",headers:{"content-type":c.mime,"x-qa-w":String(c.w),"x-qa-h":String(c.h)},body:readFileSync(join(fixtures,c.name)),signal:AbortSignal.timeout(15000)});
  assert.equal(r.status,c.ok?200:422,c.name);
  if(c.ok){
   assert.equal(r.headers.get("content-type"),"image/png");
   const b=Buffer.from(await r.arrayBuffer());
   assert.deepEqual(b,readFileSync(join(fixtures,"node-"+c.name+".png")),c.name);
   assert.equal(r.headers.get("x-qa-sha256"),Buffer.from(await crypto.subtle.digest("SHA-256",b)).toString("hex"));
   writeFileSync(join(fixtures,"edge-"+c.name+".png"),b);
  }else assert.equal((await r.arrayBuffer()).byteLength,0);
 }
 console.log("PASS: actual local Pages Functions/workerd wasm decoder, all "+cases.length+" cases");
}finally{
 try{process.kill(-child.pid,"SIGTERM")}catch(e){if(e.code!=="ESRCH")throw e}
}
