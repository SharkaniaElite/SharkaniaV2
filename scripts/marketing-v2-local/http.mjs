// Local-only transport for the isolated candidate. No Cloudflare/Supabase deployment.
import {createServer} from "node:http";
import {createLocalCreativeGateway} from "./gateway.mjs";
const HOST="127.0.0.1:54323",BASE="http://"+HOST,MAX_BODY=2800000;
const origins=new Set(["http://127.0.0.1:5173","http://localhost:5173",BASE]);
function send(res,status,code){
 if(res.headersSent){res.destroy();return;}
 res.writeHead(status,{"Content-Type":"application/json","Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Connection":"close"});
 res.end(JSON.stringify({error:code}));
}
export async function startLocalCreativeServer(config){
 const handler=createLocalCreativeGateway(config);
 const server=createServer({maxHeaderSize:16384,requestTimeout:15000,headersTimeout:5000,keepAliveTimeout:1000},async(req,res)=>{
  try{
   if(req.socket.remoteAddress!=="127.0.0.1"||req.headers.host!==HOST||!req.url?.startsWith("/")||req.url.startsWith("//"))return send(res,403,"local_only");
   if(req.headers.origin&&!origins.has(req.headers.origin))return send(res,403,"origin_denied");
   if(req.headers["sec-fetch-site"]==="cross-site")return send(res,403,"origin_denied");
   if(!["GET","POST"].includes(req.method??""))return send(res,405,"method_not_allowed");
   if(req.headers["content-encoding"]&&req.headers["content-encoding"]!=="identity")return send(res,415,"encoding_not_supported");
   const declared=req.headers["content-length"];
   if(declared!==undefined&&(!/^\d+$/.test(declared)||Number(declared)>MAX_BODY))return send(res,413,"body_too_large");
   if(req.method==="GET"&&(Number(declared)>0||req.headers["transfer-encoding"]))return send(res,400,"unexpected_body");
   // Buffer at most the gateway's request budget. Never collect arbitrary HTTP payloads.
   const chunks=[];let size=0;
   for await(const chunk of req){
    size+=chunk.length;
    if(size>MAX_BODY){send(res,413,"body_too_large");return;}
    chunks.push(chunk);
   }
   const h=new Headers();
   for(const name of ["authorization","content-type"]){const value=req.headers[name];if(typeof value==="string")h.set(name,value);}
   const request=new Request(BASE+req.url,{method:req.method,headers:h,body:req.method==="POST"?Buffer.concat(chunks):undefined});
   const response=await handler(request);
   const headers=Object.fromEntries(response.headers.entries());
   headers["Connection"]="close";
   res.writeHead(response.status,headers);
   res.end(Buffer.from(await response.arrayBuffer()));
  }catch{send(res,503,"service_unavailable");}
 });
 server.maxConnections=8;server.maxRequestsPerSocket=1;
 server.on("clientError",(_err,socket)=>socket.destroy());
 await new Promise((resolve,reject)=>{server.once("error",reject);server.listen(54323,"127.0.0.1",()=>{server.off("error",reject);resolve();});});
 return server;
}
