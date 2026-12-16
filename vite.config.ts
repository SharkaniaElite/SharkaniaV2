import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig(({command,mode,isPreview})=>{
  const env=loadEnv(mode,process.cwd(),"VITE_");
  const local=command==="serve" && !isPreview && env.VITE_MARKETING_V2_DRAFTS==="true" &&
    env.VITE_MARKETING_V2_ADVANCED==="true" &&
    ["http://127.0.0.1:54321","http://localhost:54321"].includes(env.VITE_SUPABASE_URL);
  return {
    plugins:[react(),tailwindcss(),...(local?[{
      name:"marketing-v2-loopback-only",
      configureServer(server:import("vite").ViteDevServer){
        server.middlewares.use((req,res,next)=>{
          if(!req.url?.startsWith("/__marketing-v2"))return next();
          const host=req.headers.host;
          if(!["127.0.0.1","::1","::ffff:127.0.0.1"].includes(req.socket.remoteAddress??"") ||
             !["127.0.0.1:5173","localhost:5173"].includes(host??"") ||
             (req.headers.origin && req.headers.origin!=="http://"+host) ||
             req.headers["sec-fetch-site"]==="cross-site"){
            res.writeHead(403,{"Cache-Control":"no-store"});res.end("Local only");return;
          }
          next();
        });
      }
    }]:[])],
    ...(local?{server:{host:"127.0.0.1",port:5173,strictPort:true,proxy:{
      "^/__marketing-v2/":{target:"http://127.0.0.1:54323",changeOrigin:true,
        rewrite:(path:string)=>path.replace(/^\/__marketing-v2/,"")}
    }}}:{})
  };
});
