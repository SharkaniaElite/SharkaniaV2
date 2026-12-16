import { Trophy } from "lucide-react";
import { EXAMPLE_FIELDS, JANUARY_DATES, MONTHLY_POOL_PER_ENTRY_USD, monthlyScenario } from "../../lib/sharkania-league/prize-simulation";

const scenarios = EXAMPLE_FIELDS.map(monthlyScenario);
const number = new Intl.NumberFormat("es-CL", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const amount = (cents: number) => "USD " + number.format(cents / 100);

export function PrizeExamples() {
  return <section id="simulacion-premios" className="mt-8 scroll-mt-28 rounded-xl border border-cyan-300/20 bg-slate-900/70 p-4 sm:p-6">
    <h2 className="flex items-center gap-2 text-xl font-extrabold sm:text-2xl"><Trophy className="text-cyan-300"/> Simulación de premios finales de enero</h2>
    <p className="mt-2 max-w-3xl text-sm leading-relaxed text-slate-300">Ejemplos para enero: los mismos 30, 50 o 100 jugadores disputan las {JANUARY_DATES} fechas; USD {MONTHLY_POOL_PER_ENTRY_USD} por inscripción al fondo mensual. Se premia al 20% de los participantes únicos, redondeado hacia arriba.</p>
    <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-3 sm:gap-3">
      {scenarios.map(s => <div key={s.players} className="min-w-0 rounded-lg border border-white/10 bg-slate-950/60 p-2.5 sm:p-4">
        <p className="text-xs text-slate-300 sm:text-sm">{s.players} jugadores</p>
        <strong className="mt-1 block text-sm font-black tabular-nums text-cyan-300 sm:text-xl">{amount(s.poolCents)}</strong>
        <p className="mt-1 text-xs text-slate-400">{s.paid} posiciones · {s.entries} entradas</p>
      </div>)}
    </div>
    <div className="mt-4 overflow-x-auto rounded-lg border border-white/10">
      <table className="w-full min-w-[460px] text-xs sm:text-sm">
        <caption className="sr-only">Distribución mensual estimada por posición y escenario, en USD</caption>
        <thead className="bg-slate-950/80 text-slate-300"><tr><th scope="col" className="px-2 py-3 text-left sm:px-4">Pos.</th>{scenarios.map(s => <th key={s.players} scope="col" className="px-2 py-3 text-right sm:px-4">{s.players} jugadores</th>)}</tr></thead>
        <tbody>{Array.from({ length: Math.max(...scenarios.map(s => s.paid)) }, (_, i) => <tr key={i} className={i === 0 ? "bg-cyan-950/50 font-bold text-cyan-300" : "border-t border-white/10 text-slate-200"}><th scope="row" className="px-2 py-2.5 text-left sm:px-4">{i+1}.º</th>{scenarios.map(s => { const value = s.cents[i]; return <td key={s.players} className="whitespace-nowrap px-2 py-2.5 text-right tabular-nums sm:px-4">{value === undefined ? "—" : amount(value)}</td>; })}</tr>)}</tbody>
        <tfoot className="border-t border-cyan-300/25 bg-slate-950/80 font-bold"><tr><th scope="row" className="px-2 py-3 text-left sm:px-4">Total</th>{scenarios.map(s => <td key={s.players} className="whitespace-nowrap px-2 py-3 text-right tabular-nums sm:px-4">{amount(s.poolCents)}</td>)}</tr></tfoot>
      </table>
    </div>
    <p className="mt-3 text-xs leading-relaxed text-slate-400">Los importes son estimaciones: el fondo final se calcula con las inscripciones efectivas del mes y la cantidad de jugadores únicos. Distribución proporcional decreciente, con premios mínimos agrupados cuando corresponde.</p>
  </section>;
}

