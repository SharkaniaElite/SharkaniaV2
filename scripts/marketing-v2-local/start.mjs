// Explicit local-only entrypoint. Supply the local keys and stable operation secret outside the browser.
import {startLocalCreativeServer} from "./http.mjs";
if(process.env.MARKETING_V2_LOCAL_GATEWAY!=="true")throw new Error("Explicit local gateway flag required");
const secret=process.env.MARKETING_V2_OPERATION_SECRET??"";
if(!/^[0-9a-f]{64}$/.test(secret))throw new Error("A 32-byte local hex operation secret is required");
const server=await startLocalCreativeServer({url:process.env.QA_SUPABASE_URL,anonKey:process.env.QA_SUPABASE_ANON_KEY,
 serviceKey:process.env.QA_SUPABASE_SERVICE_ROLE_KEY,operationSecret:Buffer.from(secret,"hex"),python:process.env.QA_MARKETING_PYTHON});
console.log("Marketing V2 private gateway listening on 127.0.0.1:54323 (local only)");
for(const sig of ["SIGINT","SIGTERM"])process.on(sig,()=>server.close(()=>process.exit(0)));
