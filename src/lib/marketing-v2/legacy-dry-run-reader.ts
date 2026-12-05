import {supabase} from "../supabase";
import {CAN_USE_ADVANCED_EDITOR} from "./advanced-editor";
import {buildLegacyDryRun,STATIC_LEGACY_SOURCES} from "./legacy-dry-run.mjs";
import type {DryRunReport} from "./legacy-dry-run.mjs";
export async function readDryRun():Promise<DryRunReport>{
 if(!CAN_USE_ADVANCED_EDITOR)throw new Error("Simulación disponible únicamente en desarrollo local.");
 const {data:auth,error:authError}=await supabase.auth.getUser();
 if(authError||!auth.user)throw new Error("Acceso denegado.");
 const {data:role,error:roleError}=await supabase.from("profiles").select("role").eq("id",auth.user.id).maybeSingle();
 if(roleError||role?.role!=="super_admin")throw new Error("Acceso denegado.");
 const {data:config,error}=await supabase.from("site_settings").select("value").eq("key","banners").maybeSingle();
 if(error)throw new Error("No se pudo consultar la configuración original.");
 const {data:posts,error:postError}=await supabase.from("blog_posts").select("id,slug,title,excerpt,category,published,published_at,tags,image_thumbnail,image_hero,custom_banner_mid_src,custom_banner_mid_href,custom_banner_final_src,custom_banner_final_href,body")
 .or("category.eq.Promociones,custom_banner_mid_src.not.is.null,custom_banner_mid_href.not.is.null,custom_banner_final_src.not.is.null,custom_banner_final_href.not.is.null,slug.in.(liga-sharkania-noviembre-2026-fechas-puntos-premios-ignition,bases-oficiales-liga-sharkania-noviembre-2026)").limit(501);
 if(postError||(posts??[]).length>500)throw new Error("Fuentes no disponibles o límite superado; no se genera informe parcial.");
 const safe=(posts??[]).map(({body,...post})=>({...post,buttons:Array.isArray(body)?body.filter((b:unknown)=>typeof b==="object"&&b!==null&&(b as {type?:unknown}).type==="button"):[]}));
 const date=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Santiago",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
 return buildLegacyDryRun({today:date,banners:config?.value??null,posts:safe},STATIC_LEGACY_SOURCES);
}
