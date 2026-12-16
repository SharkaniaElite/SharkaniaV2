import { useEffect, useRef, useState } from "react";
import { supabase } from "../../lib/supabase";

const states = ["draft", "paused", "archived", "approved"] as const;
type Status = Record<typeof states[number], number>;
const labels: Record<typeof states[number], string> = { draft: "Borradores", paused: "Pausadas", archived: "Archivadas", approved: "Aprobadas" };
function valid(value: unknown): value is {mode:"read-only"; publicTransport:"disabled"; counts:Status} {
  if (!value || typeof value !== "object" || !("mode" in value) || value.mode !== "read-only" ||
      !("publicTransport" in value) || value.publicTransport !== "disabled" || !("counts" in value) ||
      !value.counts || typeof value.counts !== "object") return false;
  const counts = value.counts as Record<string, unknown>;
  return states.every(key => typeof counts[key] === "number" && Number.isSafeInteger(counts[key]) && Number(counts[key]) >= 0);
}
/** Read-only production integration candidate; default build does not mount or request it. */
export function MarketingV2ReleaseStatus() {
  const [status, setStatus] = useState<Status | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  async function check() {
    if (pending.current) return;
    const c = new AbortController();
    pending.current = c;
    setBusy(true); setMessage(""); setStatus(null);
    try {
      if (window.location.origin !== "https://sharkania.com") throw new Error("host");
      const {data, error} = await supabase.auth.getSession();
      if (error || !data.session?.access_token || c.signal.aborted) throw new Error("session");
      const response = await fetch("/api/marketing-v2/admin/status", {
        headers: { Authorization: "Bearer " + data.session.access_token },
        method: "GET", credentials: "omit", cache: "no-store", redirect: "error", signal: c.signal,
      });
      if (!response.ok) throw new Error("unavailable");
      const result: unknown = await response.json();
      if (!valid(result)) throw new Error("invalid");
      if (!c.signal.aborted) { setStatus(result.counts); setMessage("Consulta de lectura completada. No se modificaron campañas."); }
    } catch {
      if (!c.signal.aborted) setMessage("Consulta no disponible o acceso no autorizado. V2 no se ha activado.");
    } finally {
      if (pending.current === c) pending.current = null;
      if (!c.signal.aborted) setBusy(false);
    }
  }
  return <section className="space-y-3 rounded-xl border border-sk-border-2 bg-sk-bg-2 p-4 ph-no-capture ph-no-recording" data-clarity-mask="true">
    <h3 className="text-sk-md font-bold text-sk-text-1">Centro de promociones V2 · Preparación</h3>
    <p className="text-sm text-sk-text-2">Solo lectura. El transporte público, las subidas y las acciones de publicación no están habilitados en esta integración.</p>
    <button type="button" className="rounded-lg border border-sk-border-2 px-3 py-2 text-sm text-sk-text-1" disabled={busy} onClick={() => void check()}>{busy ? "Consultando…" : "Consultar estado de borradores"}</button>
    <p role="status" className="text-sm text-sk-text-2">{message}</p>
    {status && <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">{states.map(key => <div key={key}><dt className="text-xs text-sk-text-2">{labels[key]}</dt><dd className="text-lg font-bold text-sk-text-1">{status[key]}</dd></div>)}</dl>}
  </section>;
}
