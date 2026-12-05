import {useState} from "react";
import {readDryRun} from "../../lib/marketing-v2/legacy-dry-run-reader";
import type {DryRunReport} from "../../lib/marketing-v2/legacy-dry-run.mjs";
export function MarketingLegacyDryRun(){
 const [report,setReport]=useState<DryRunReport|null>(null),[busy,setBusy]=useState(false),[message,setMessage]=useState("");
 async function load(){setBusy(true);setMessage("");setReport(null);try{setReport(await readDryRun());setMessage("Simulación terminada. No se escribió ni activó ningún registro.");}catch(e){setMessage(e instanceof Error?e.message:"Error de lectura.");}finally{setBusy(false);}}
 function download(){if(!report)return;const url=URL.createObjectURL(new Blob([JSON.stringify(report,null,2)],{type:"application/json"}));const a=document.createElement("a");a.href=url;a.download="sharkania-marketing-v2-dry-run.json";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
 return <section className="min-w-0 space-y-3 rounded-xl border border-sk-border-2 bg-sk-bg-2 p-4" aria-label="Importación simulada legacy">
 <h3 className="font-bold text-sk-text-1">Importación simulada · solo lectura</h3>
 <p className="text-sm text-sk-text-3">Conserva cada origen y su evidencia. No agrupa, renueva fechas, descarga imágenes ni crea campañas.</p>
 <div className="flex flex-wrap gap-2"><button type="button" disabled={busy} onClick={()=>void load()} className="rounded-lg border border-sk-border-2 p-2 text-sk-accent">{busy?"Consultando…":"Simular importación"}</button>{report&&<button type="button" onClick={download} className="rounded-lg border border-sk-border-2 p-2 text-sk-accent">Exportar informe JSON</button>}</div>
 <p role="status" className="text-sm text-sk-text-1">{message}</p>
 {report&&<><p className="text-sm text-sk-text-1">{report.rows.length} referencias · 0 escrituras · 0 aprobadas</p><div className="max-h-96 overflow-auto"><table className="w-full text-left text-xs text-sk-text-1"><thead><tr><th>Origen</th><th>Estado</th><th>Diagnóstico</th></tr></thead><tbody>{report.rows.map(r=><tr key={r.id} className="border-t border-sk-border-2"><td className="break-all p-2">{r.id}</td><td className="p-2">{r.disposition==="empty"?"Vacío":"Bloqueado"}</td><td className="p-2">{r.issues.join(" · ")}</td></tr>)}</tbody></table></div></>}
 </section>;
}
