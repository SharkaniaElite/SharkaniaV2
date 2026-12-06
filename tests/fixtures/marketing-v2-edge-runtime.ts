// CI-only entrypoint. Never staged by release stage.py or deployed.
import {createHostedWasmCreativeGateway} from "./scripts/marketing-v2-local/wasm-gateway.mjs";
import {createEdgeHandler} from "./handler.mjs";
const project="https://nhpjzywfzljtlqaigzed.supabase.co";
const local=Deno.env.get("SUPABASE_URL");
if(Deno.env.get("MARKETING_V2_QA_ONLY")!=="isolated-disposable"||local!=="http://kong:8000")throw Error("QA runtime requires isolated kong");
const anonKey=Deno.env.get("SUPABASE_ANON_KEY"),serviceKey=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
if(!anonKey||!serviceKey||anonKey===serviceKey)throw Error("Missing local runtime configuration");
let gateway:ReturnType<typeof createHostedWasmCreativeGateway>|undefined;
async function getGateway(){
 if(gateway)return gateway;
 const bytes=await Deno.readFile(new URL("./marketing_v2_decoder.wasm",import.meta.url));
 const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");
 if(hash!=="521f63f623280351cc65befa6fd108efe44efa1c83ff4ff284e678d1a81df51a")throw Error("Invalid decoder");
 const transport:typeof fetch=(input,init)=>{
  const u=new URL(input instanceof Request?input.url:String(input));
  if(u.origin!==project||!["/auth/v1/","/rest/v1/","/storage/v1/"].some(p=>u.pathname.startsWith(p)))throw Error("QA transport denied");
  return fetch(local+u.pathname+u.search,init);
 };
 gateway=createHostedWasmCreativeGateway({url:project,anonKey,serviceKey,operationSecret:new Uint8Array(32).fill(93),wasmModule:await WebAssembly.compile(bytes),userFetch:transport,serviceFetch:transport});
 return gateway;
}
Deno.serve(createEdgeHandler({enabled:()=>Deno.env.get("MARKETING_V2_CREATIVE_ENABLED")==="true",getGateway}));
