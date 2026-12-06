// Staged by stage.py with the exact tested WASM and existing gateway modules.
import {createHostedWasmCreativeGateway} from "./scripts/marketing-v2-local/wasm-gateway.mjs";
import {createEdgeHandler} from "./handler.mjs";
const URL_EXPECTED="https://nhpjzywfzljtlqaigzed.supabase.co";
const HASH="521f63f623280351cc65befa6fd108efe44efa1c83ff4ff284e678d1a81df51a";
let gateway:ReturnType<typeof createHostedWasmCreativeGateway>|undefined;
async function getGateway(){
 if(gateway)return gateway;
 const url=Deno.env.get("SUPABASE_URL"),anonKey=Deno.env.get("SUPABASE_ANON_KEY"),serviceKey=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
 const secret=Deno.env.get("MARKETING_V2_OPERATION_SECRET_HEX")??"";
 if(url!==URL_EXPECTED||!anonKey||!serviceKey||!/^[a-f0-9]{64}$/.test(secret))throw Error("Invalid configuration");
 const bytes=await Deno.readFile(new URL("./marketing_v2_decoder.wasm",import.meta.url));
 const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");
 if(hash!==HASH)throw Error("Invalid decoder");
 const operationSecret=Uint8Array.from(secret.match(/../g)!,v=>parseInt(v,16));
 gateway=createHostedWasmCreativeGateway({url,anonKey,serviceKey,operationSecret,wasmModule:await WebAssembly.compile(bytes)});
 return gateway;
}
Deno.serve(createEdgeHandler({enabled:()=>Deno.env.get("MARKETING_V2_CREATIVE_ENABLED")==="true",getGateway}));
