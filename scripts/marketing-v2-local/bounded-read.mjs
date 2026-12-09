/** QA-only loopback transport. Never import from production. */
export async function boundedRead(origin,path,{headers,signal,body,limit,timeoutMs=3000}){
 const u=new URL(origin);
 if(u.protocol!=="http:"||u.hostname!=="127.0.0.1"||u.origin!==origin||!u.port||!/^\/(?:auth\/v1\/user|rest\/v1\/rpc\/marketing_read_page_snapshot|rest\/v1\/rpc\/marketing_read_asset_proof|rest\/v1\/rpc\/marketing_read_declared_page_snapshot|rest\/v1\/rpc\/marketing_read_declared_asset_proof|rest\/v1\/rpc\/marketing_read_consent|storage\/v1\/object\/authenticated\/marketing-v2-drafts\/[a-f0-9-]{36}\/[a-f0-9-]{36}\.png)$/.test(path))throw Error("invalid isolated target");
 if(!Number.isInteger(limit)||limit<1||limit>2097152||!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>3000)throw Error("invalid read budget");
 const deadline=AbortSignal.any([signal,AbortSignal.timeout(timeoutMs)]);
 deadline.throwIfAborted();
 const response=await fetch(origin+path,{method:body===undefined?"GET":"POST",headers:{...headers,"Content-Type":"application/json"},body:body===undefined?undefined:JSON.stringify(body),redirect:"error",cache:"no-store",signal:deadline});
 const binary=path.startsWith("/storage/");
 const expected=binary?"image/png":"application/json";
 if(!response.ok||response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase()!==expected||!response.body){await response.body?.cancel();throw Error("local upstream denied");}
 const length=response.headers.get("content-length");
 if(length!==null&&(!/^\d+$/.test(length)||Number(length)>limit)){await response.body.cancel();throw Error("local upstream size");}
 const chunks=[],stream=response.body.getReader();let size=0;
 try{
  while(true){const {done,value}=await stream.read();if(done)break;size+=value.byteLength;if(size>limit)throw Error("local upstream size");chunks.push(value);}
  deadline.throwIfAborted();
  const bytes=Buffer.concat(chunks,size);
  if(length!==null&&Number(length)!==size)throw Error("local upstream size mismatch");
  return binary?new Uint8Array(bytes):JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
 }finally{await stream.cancel().catch(()=>{});stream.releaseLock();}
}
