// Test harness only, never registered in the production router.
import {useEffect,useRef,useState} from "react";
import type {BannerExitGuard} from "../../src/lib/marketing-v2/banner-exit-guard";
import {createRoot} from "react-dom/client";
import {MemoryRouter,Routes,Route,useNavigate} from "react-router-dom";
import {supabase} from "../../src/lib/supabase";
import {useAuthStore} from "../../src/stores/auth-store";
import {ProtectedRoute} from "../../src/components/layout/protected-route";
import {MarketingV2AdvancedEditor} from "../../src/components/admin/marketing-v2-advanced-editor";
import {MarketingV2AdminPreview} from "../../src/components/admin/marketing-v2-admin-preview";
import {DEFAULT_BANNERS} from "../../src/lib/api/site-settings";
import {CAN_USE_ADVANCED_EDITOR} from "../../src/lib/marketing-v2/advanced-editor";
import "../../src/index.css";
function Login(){
 const nav=useNavigate(),[email,setEmail]=useState(""),[password,setPassword]=useState(""),[error,setError]=useState("");
 return <form className="space-y-3 p-4" onSubmit={async e=>{e.preventDefault();const r=await supabase.auth.signInWithPassword({email,password});if(r.error)setError("Login rejected");else nav("/admin",{replace:true});}}>
 <label>QA email<input aria-label="QA email" value={email} onChange={e=>setEmail(e.target.value)} /></label>
 <label>QA password<input aria-label="QA password" type="password" value={password} onChange={e=>setPassword(e.target.value)} /></label>
 <button type="submit">QA login</button><p role="alert">{error}</p></form>;
}
// Same ref contract and fail-closed tab boundary as SuperAdminPage; no production router.
function ExitGuardHarness(){
 const [tab,setTab]=useState<"banners"|"other">("banners");
 const guard:BannerExitGuard=useRef(null);
 const change=(next:typeof tab)=>{if(tab==="banners"&&next!==tab&&!guard.current?.())return;setTab(next);};
 return <><button onClick={()=>change("banners")}>QA Banners</button><button onClick={()=>change("other")}>QA Other tab</button>
 {tab==="banners"?<MarketingV2AdvancedEditor exitGuard={guard}/>:<p>QA other tab visible</p>}</>;
}
function Harness(){
 useEffect(()=>useAuthStore.getState().initialize(),[]);
 const logout=useAuthStore(s=>s.logout),authenticated=useAuthStore(s=>s.isAuthenticated);
 return <main className="mx-auto max-w-[1280px] p-3 sm:p-6">
 {authenticated&&<button type="button" onClick={()=>void logout()}>QA logout</button>}
 <Routes><Route path="/admin" element={<ProtectedRoute requiredRole={["super_admin"]}>{import.meta.env.VITE_MARKETING_V2_SELECTION==="true"&&new URLSearchParams(location.search).get("mode")==="partners"?<MarketingV2AdvancedEditor metadataOnly/>:import.meta.env.VITE_MARKETING_V2_SELECTION==="true"&&new URLSearchParams(location.search).get("mode")==="exit-guard"?<ExitGuardHarness/>:<MarketingV2AdminPreview legacy={DEFAULT_BANNERS}/>}</ProtectedRoute>}/>
 <Route path="/login" element={<Login/>}/><Route path="/" element={<p data-testid="denied">QA access denied</p>}/></Routes>
 </main>;
}
if(!CAN_USE_ADVANCED_EDITOR)throw new Error("Isolated browser flags required");
const root=document.getElementById("root");
if(!root)throw new Error("Missing QA root");
createRoot(root).render(<MemoryRouter initialEntries={["/admin"]}><Harness/></MemoryRouter>);
