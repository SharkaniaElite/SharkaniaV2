// Hosted HTTP boundary; no public links, no anonymous access, no credentialed CORS.
const PROJECT="https://nhpjzywfzljtlqaigzed.supabase.co";
const ORIGIN="https://sharkania.com";
const BASES=["/functions/v1/marketing-v2-creative","/marketing-v2-creative"];
const ID="[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const readPath=new RegExp("^/(creatives|reconcile)/"+ID+"$");
const headers={"Access-Control-Allow-Origin":ORIGIN,"Vary":"Origin","Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"};
const deny=(status,code,cors=false)=>new Response(JSON.stringify({error:code}),{status,headers:{"Content-Type":"application/json","Cache-Control":"no-store","X-Content-Type-Options":"nosniff",...(cors?headers:{})}});
export function createEdgeHandler({enabled,getGateway}){
 return async request=>{
  if(request.headers.get("origin")!==ORIGIN)return deny(403,"origin_denied");
  if(!enabled())return deny(404,"disabled",true);
  const target=new URL(request.url),base=BASES.find(p=>target.pathname.startsWith(p+"/"));
  if(!base||target.search)return deny(404,"not_found",true);
  const path=target.pathname.slice(base.length);
  const method=path==="/creatives"?"POST":readPath.test(path)?"GET":null;
  if(!method)return deny(404,"not_found",true);
  if(request.method==="OPTIONS"){
   const requested=(request.headers.get("access-control-request-headers")??"").toLowerCase().split(",").map(x=>x.trim()).filter(Boolean);
   if(request.headers.get("access-control-request-method")!==method||!requested.includes("authorization")||requested.some(x=>!["authorization","apikey","content-type"].includes(x)))return deny(403,"preflight_denied",true);
   return new Response(null,{status:204,headers:{...headers,"Vary":"Origin, Access-Control-Request-Method, Access-Control-Request-Headers","Access-Control-Allow-Methods":method,"Access-Control-Allow-Headers":"authorization, apikey, content-type"}});
  }
  if(request.method!==method)return deny(405,"method_denied",true);
  const auth=request.headers.get("authorization")??"";
  if(auth.length>8192||!/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(auth))return deny(401,"authentication_required",true);
  try{
   const gateway=await getGateway();
   const normalized=new Request(PROJECT+path,request);
   const result=await gateway(normalized);
   const h=new Headers(result.headers);for(const [k,v] of Object.entries(headers))h.set(k,v);
   return new Response(result.body,{status:result.status,headers:h});
  }catch{return deny(503,"service_unavailable",true);}
 };
}
