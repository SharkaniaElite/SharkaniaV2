import assert from "node:assert/strict";
import {test} from "node:test";
import {createServer} from "node:http";
import {boundedRead} from "../scripts/marketing-v2-local/bounded-read.mjs";
const path="/auth/v1/user";
async function fixture(handler,work){
 let closedResolve;
 const closed=new Promise(r=>closedResolve=r);
 const server=createServer((req,res)=>{res.once("close",closedResolve);handler(req,res);});
 await new Promise(r=>server.listen(0,"127.0.0.1",r));
 try{await work("http://127.0.0.1:"+server.address().port,closed);}finally{server.closeAllConnections();await new Promise(r=>server.close(r));}
}
const opts=(signal=new AbortController().signal,patch={})=>({headers:{},signal,limit:64,timeoutMs:1000,...patch});
async function closedSoon(closed){let timer;try{await Promise.race([closed,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error("socket not released")),2000);})]);}finally{clearTimeout(timer);}}
test("bounded local JSON accepts exact data and rejects foreign targets before fetch",async()=>{
 await fixture((req,res)=>{res.setHeader("Content-Type","application/json");res.end('{"ok":true}');},async(origin)=>{
  assert.deepEqual(await boundedRead(origin,path,opts()),{ok:true});
  await assert.rejects(boundedRead(origin,"/other",opts()),/invalid isolated target/);
  await assert.rejects(boundedRead("https://example.test",path,opts()),/invalid isolated target/);
 });
});
test("stalled real response headers time out and close the socket",async()=>{
 await fixture(()=>{},async(origin,closed)=>{await assert.rejects(boundedRead(origin,path,opts(undefined,{timeoutMs:100})));await closedSoon(closed);});
});
test("stalled real response body is cancelled by parent signal",async()=>{
 const c=new AbortController();let started;const ready=new Promise(r=>started=r);
 await fixture((req,res)=>{res.writeHead(200,{"Content-Type":"application/json"});res.write('{"x":');started();},async(origin,closed)=>{
  const pending=boundedRead(origin,path,opts(c.signal));await ready;c.abort();await assert.rejects(pending);await closedSoon(closed);
 });
});
test("streaming cap closes oversized chunked response and rejects claimed length",async()=>{
 await fixture((req,res)=>{res.writeHead(200,{"Content-Type":"application/json"});res.write("x".repeat(128));},async(origin,closed)=>{await assert.rejects(boundedRead(origin,path,opts()),/size/);await closedSoon(closed);});
 await fixture((req,res)=>{res.writeHead(200,{"Content-Type":"application/json","Content-Length":1000});res.flushHeaders();},async(origin,closed)=>{await assert.rejects(boundedRead(origin,path,opts()),/size/);await closedSoon(closed);});
});
test("redirect never reaches second server; invalid UTF8 and wrong MIME denied",async()=>{
 let hit=0;await fixture((req,res)=>{hit++;res.end("unexpected");},async(target)=>{
  await fixture((req,res)=>{res.writeHead(302,{Location:target+path});res.end();},async(origin)=>{await assert.rejects(boundedRead(origin,path,opts()));});assert.equal(hit,0);
 });
 await fixture((req,res)=>{res.setHeader("Content-Type","application/json");res.end(Buffer.from([0xff]));},async(origin)=>{await assert.rejects(boundedRead(origin,path,opts()));});
 await fixture((req,res)=>{res.setHeader("Content-Type","text/plain");res.end("{}");},async(origin)=>{await assert.rejects(boundedRead(origin,path,opts()),/denied/);});
});
