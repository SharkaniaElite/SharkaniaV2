// Local isolated fixture transport only. No deployed routes or real eligibility provider.
import {createServer} from "node:http";
const HOST="127.0.0.1:54324",BASE="http://"+HOST;
const origins=new Set(["http://127.0.0.1:5173","http://localhost:5173",BASE]);
const headers={"Cache-Control":"private, no-store, max-age=0","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer","Vary":"Authorization","Connection":"close"};
const json=(res,status,value)=>{res.writeHead(status,{...headers,"Content-Type":"application/json"});res.end(JSON.stringify(value));};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export async function startLocalProjectionServer({resolveSession,resolvePage,readAsset}){
 if(process.env.GITHUB_ACTIONS!=="true"||process.env.QA_SUPABASE_URL!=="http://127.0.0.1:54321")throw Error("Disposable CI only");
 const server=createServer({maxHeaderSize:8192,requestTimeout:10000,headersTimeout:5000,keepAliveTimeout:1000},async(req,res)=>{
  try{
   if(req.socket.remoteAddress!=="127.0.0.1"||req.headers.host!==HOST||!req.url?.startsWith("/")||req.url.startsWith("//")||req.url.length>1400||
      (req.headers.origin&&!origins.has(req.headers.origin))||req.headers["sec-fetch-site"]==="cross-site")return json(res,403,{error:"local_only"});
   if(req.method!=="GET"||req.headers["transfer-encoding"]||Number(req.headers["content-length"]??0)!==0)return json(res,405,{error:"method"});
   const u=new URL(BASE+req.url);
   if([...u.searchParams.keys()].length!==2||u.searchParams.getAll("path").length!==1||u.searchParams.getAll("device").length!==1)return json(res,400,{error:"query"});
   const path=u.searchParams.get("path"),device=u.searchParams.get("device");
   if(!path||path.length>512||!["desktop","mobile"].includes(device))return json(res,400,{error:"scope"});
   const auth=req.headers.authorization;
   if(typeof auth!=="string"||!/^Bearer [a-f0-9-]{36}$/.test(auth))return json(res,403,{error:"denied"});
   const handle=await resolveSession(auth.slice(7));
   if(!handle)return json(res,403,{error:"denied"});
   if(u.pathname==="/page")return json(res,200,await resolvePage(path,device,handle));
   const id=u.pathname.startsWith("/asset/")?u.pathname.slice(7):"";
   if(!uuid.test(id))return json(res,404,{error:"missing"});
   const asset=await readAsset(path,device,handle,id);
   if(!asset||!["image/png","image/jpeg","image/webp"].includes(asset.mime)||!(asset.bytes instanceof Uint8Array)||asset.bytes.byteLength<1||asset.bytes.byteLength>2097152)return json(res,404,{error:"missing"});
   res.writeHead(200,{...headers,"Content-Type":asset.mime,"Content-Length":asset.bytes.byteLength});res.end(Buffer.from(asset.bytes));
  }catch{if(!res.headersSent)json(res,503,{error:"unavailable"});else res.destroy();}
 });
 server.maxConnections=12;server.maxRequestsPerSocket=1;server.on("clientError",(_e,s)=>s.destroy());
 await new Promise((resolve,reject)=>{server.once("error",reject);server.listen(54324,"127.0.0.1",()=>{server.off("error",reject);resolve();});});
 return server;
}
