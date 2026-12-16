import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "../../lib/supabase";
import { interestEnabled } from "../sharkania-league/interest-section";
import { INTEREST_SEASON, PUBLIC_THRESHOLD } from "../../../supabase/functions/_shared/sharkania-league-interest";

type Interest = { id: string; phone: string; nickname: string | null; status: "pending" | "confirmed"; created_at: string };
const key = ["admin-sharkania-league-interest", INTEREST_SEASON];

function csvCell(value: string) {
  // Force text, preserving leading + and preventing spreadsheet formula execution.
  return '"' + ("'" + value).replace(/"/g, '""') + '"';
}

function exportConfirmed(rows: Interest[]) {
  const lines = ["WhatsApp,Nickname,Fecha de registro",
    ...rows.filter(row=>row.status==="confirmed").map(row=>[row.phone,row.nickname??"",row.created_at].map(csvCell).join(","))];
  const url = URL.createObjectURL(new Blob(["\uFEFF"+lines.join("\r\n")], {type:"text/csv;charset=utf-8;"}));
  const link = document.createElement("a");
  link.href = url; link.download = "sharkania-league-interesados-enero-2027.csv";
  link.click(); URL.revokeObjectURL(url);
}

export function SharkaniaLeagueInterestAdmin() {
  const enabled = interestEnabled();
  const client = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState("");
  const { data, isLoading, isError } = useQuery({
    queryKey: key,
    enabled,
    retry: false, gcTime: 0,
    queryFn: async () => {
      const rows: Interest[] = [];
      for (let offset=0;;offset+=500) {
        const { data, error } = await supabase.from("sharkania_league_interest")
          .select("id,phone,nickname,status,created_at").eq("season", INTEREST_SEASON)
          .order("created_at", { ascending: false }).order("id").range(offset,offset+499);
        if(error) throw new Error("private registry unavailable");
        const batch = (data ?? []) as Interest[];
        rows.push(...batch);
        if(batch.length < 500) return rows;
      }
    },
  });
  async function change(row: Interest, remove = false) {
    if (busy || !enabled) return;
    if (remove && !window.confirm("¿Eliminar definitivamente este contacto de recordatorios? Elimina también cualquier copia exportada.")) return;
    setBusy(row.id); setErrorMessage("");
    try {
      const query = remove ? supabase.from("sharkania_league_interest").delete() :
        supabase.from("sharkania_league_interest").update({ status: row.status==="pending"?"confirmed":"pending" });
      const { error, data } = await query.eq("id",row.id).eq("season",INTEREST_SEASON).select("id").single();
      if (error || !data) throw new Error("not updated");
      await client.invalidateQueries({queryKey:key});
      await client.invalidateQueries({queryKey:["sharkania-league-interest-count", INTEREST_SEASON]});
    } catch { setErrorMessage("No se pudo actualizar el registro."); }
    finally { setBusy(null); }
  }
  const rows = data ?? [];
  const confirmed = rows.filter(row=>row.status==="confirmed").length;
  return <section className="ph-no-capture ph-mask rr-block rounded-lg border border-white/10 bg-slate-900/70 p-4 sm:p-6" data-ph-no-capture data-ph-mask>
    <h2 className="text-xl font-bold">Sharkania League · Interesados enero</h2>
    <p className="mt-2 text-sm text-slate-400">Confirma solicitudes válidas; solo las confirmadas cuentan en el contador público a partir de {PUBLIC_THRESHOLD}. La solicitud no acredita titularidad del teléfono ni participación en el torneo. Usa el CSV exclusivamente para recordatorios consentidos de Sharkania League, incluidos los de futuras temporadas. Conserva los contactos mientras no soliciten la baja; elimina también sus copias exportadas y vuelve a exportar antes de cada envío.</p>
    {!enabled ? <p className="mt-4 text-amber-200">Captación aún no habilitada.</p> : isLoading ? <p role="status" className="mt-4">Cargando registros…</p> : isError ? <p role="alert" className="mt-4 text-amber-200">No se pudo consultar el registro privado.</p> : <>
      <div className="my-4 flex flex-wrap items-center gap-3 text-sm">
        <strong>{rows.length} solicitudes</strong><strong className="text-cyan-300">{confirmed} confirmadas</strong><span>{rows.length-confirmed} pendientes</span>
        <button type="button" disabled={!confirmed} onClick={()=>exportConfirmed(rows)} className="rounded-md bg-cyan-300 p-2 font-bold text-slate-950 disabled:opacity-40">Exportar contactos confirmados (CSV)</button>
      </div>
      {errorMessage && <p role="alert" className="mb-3 text-amber-200">{errorMessage}</p>}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-left text-sm">
          <thead><tr className="text-slate-400"><th className="p-2">WhatsApp</th><th className="p-2">Nickname</th><th className="p-2">Registro</th><th className="p-2">Estado</th><th className="p-2">Acciones</th></tr></thead>
          <tbody>{rows.map(row=><tr key={row.id} className="border-t border-white/10">
            <td className="p-2 whitespace-nowrap">{row.phone}</td><td className="p-2 break-words">{row.nickname??"—"}</td>
            <td className="p-2">{new Date(row.created_at).toLocaleString("es-CL",{timeZone:"America/Santiago"})}</td>
            <td className="p-2">{row.status==="confirmed"?"Confirmada":"Pendiente"}</td>
            <td className="p-2"><div className="flex gap-2"><button disabled={!!busy} type="button" className="rounded border border-cyan-300/30 px-2 py-1 text-cyan-300 disabled:opacity-40" onClick={()=>change(row)}>{row.status==="confirmed"?"Desconfirmar":"Confirmar"}</button><button disabled={!!busy} type="button" className="rounded border border-red-400/30 px-2 py-1 text-red-300 disabled:opacity-40" onClick={()=>change(row,true)}>Eliminar</button></div></td>
          </tr>)}</tbody>
        </table>
      </div>
      {!rows.length && <p className="mt-3 text-slate-400">Aún no hay solicitudes de interés registradas.</p>}
    </>}
  </section>;
}
