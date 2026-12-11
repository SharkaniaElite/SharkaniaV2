// Bundle with the existing lock-pinned Vite/esbuild toolchain; do not deploy from source checkout.
import {createPublisherEdgeHandler} from "./runtime.ts";
const env=(name:string)=>Deno.env.get(name)??"";
Deno.serve(createPublisherEdgeHandler({url:env("SUPABASE_URL"),anonKey:env("SUPABASE_ANON_KEY"),contextualAnonSha256:Deno.env.get("MARKETING_V2_CONTEXTUAL_ANON_SHA256"),serviceKey:env("SUPABASE_SERVICE_ROLE_KEY"),
 relaySecret:env("MARKETING_V2_PUBLIC_RELAY_SECRET_HEX"),enabled:()=>env("MARKETING_V2_PUBLIC_ENABLED")==="true",contextualEnabled:()=>env("MARKETING_V2_CONTEXTUAL_ENABLED")==="true",guestMeasurementEnabled:()=>env("MARKETING_V2_GUEST_MEASUREMENT_ENABLED")==="true"}));
