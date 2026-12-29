import { useEffect, useMemo, useState } from "react";
import { InterestSection } from "../components/sharkania-league/interest-section";
import { PrizeExamples } from "../components/sharkania-league/prize-examples";
import { TOTAL_BUY_IN_USD, TOURNAMENT_BUY_IN_USD, MONTHLY_POOL_PER_ENTRY_USD, ADMIN_FEE_USD } from "../lib/sharkania-league/prize-simulation";
import { Link, useLocation } from "react-router-dom";
import { isLeagueInterestDeepLink, LEAGUE_INTEREST_HASH, LEAGUE_INTEREST_ID, scheduleLeagueInterestScroll } from "../lib/sharkania-league/interest-anchor";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, CalendarDays, ChevronDown, ChevronLeft, ChevronRight, FileText, ShieldCheck, Trophy } from "lucide-react";
import { PageShell } from "../components/layout/page-shell";
import { OptimusSponsorBanner } from "../components/marketing/optimus-sponsor-banner";
import { SEOHead } from "../components/seo/seo-head";
import { useLeagues, useLeagueStandings } from "../hooks/use-leagues";
import { useTournamentsByLeague } from "../hooks/use-tournaments";
import { buildRankingView, findSeason, MONTHS, regularDates } from "../lib/sharkania-league/ranking-view";
import { readPublishedLeagueFinishes } from "../lib/sharkania-league/read-results";
import { BLIND_LEVELS, BLIND_LEVEL_MINUTES, STARTING_STACK } from "../lib/sharkania-league/blind-structure";
import type { DisplayStanding } from "../lib/sharkania-league/ranking-view";

const TZ="America/Santiago";
const PAGE_SIZE=25;
const POINT_ROWS=[["1.º","100"],["2.º","85"],["3.º","75"],["4.º","65"],["5.º","60"],["6.º","55"],["7.º","50"],["8.º","45"],["9.º","40"],["10.º","35"],["11.º","33"],["12.º","31"],["13.º","29"],["14.º","27"],["15.º","25"],["16.º","23"],["17.º","21"],["18.º","19"],["19.º","17"],["20.º","15"],["21–25","12"],["26–30","10"],["31–40","8"],["41–50","6"],["51–60","4"],["61–75","3"],["76–100","2"],["101+","1"]] as const;
const scoreNumber = new Intl.NumberFormat("es-CL",{maximumFractionDigits:2});
function seasonMonth(){
  const date=new Intl.DateTimeFormat("en-CA",{year:"numeric",month:"numeric",timeZone:TZ}).formatToParts(new Date());
  const y=Number(date.find(x=>x.type==="year")?.value);
  const m=Number(date.find(x=>x.type==="month")?.value);
  return y<2027?1:y>2027?12:Math.max(1,Math.min(12,m||1));
}
function regularLabel(date:string){
  return new Intl.DateTimeFormat("es-CL",{weekday:"short",day:"numeric",month:"long",timeZone:"UTC"}).format(new Date(date+"T12:00:00Z"));
}
function actualLabel(date:string){
  const timestamp=new Date(date);
  if(!Number.isFinite(timestamp.getTime())) return "Fecha por confirmar";
  return new Intl.DateTimeFormat("es-CL",{weekday:"short",day:"numeric",month:"short",hour:"2-digit",minute:"2-digit",hourCycle:"h23",timeZone:TZ}).format(timestamp);
}
function RankingRow({row}:{row:DisplayStanding}){
  return <details className="group border-b border-white/10 last:border-0">
    <summary className="grid cursor-pointer list-none grid-cols-[2.5rem_minmax(0,1fr)_4rem_1rem] sm:grid-cols-[4rem_minmax(0,1fr)_6rem_6rem_1.5rem] items-center gap-2 px-3 sm:px-5 py-4 hover:bg-white/[.035] focus-visible:outline-2 focus-visible:outline-cyan-300">
      <span className={row.rank===1?"font-bold text-amber-300":"font-mono text-slate-300"}>{row.rank}º</span>
      <span className="min-w-0"><span className="block truncate font-semibold text-slate-100">{row.name}</span>{row.tie!=="none"&&<span className="text-xs text-amber-300">{row.tie==="playoff"?"Empate deportivo · por resolver":"Posición compartida"}</span>}</span>
      <strong className="text-right text-lg tabular-nums text-cyan-300">{scoreNumber.format(row.points)}</strong>
      <span className="hidden text-right text-slate-400 sm:block">{row.counted.length}/5</span>
      <ChevronDown size={16} className="text-slate-400 transition group-open:rotate-180"/>
    </summary>
    <div className="space-y-3 px-4 pb-4 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-semibold text-slate-200">{row.played} fechas disputadas · {row.counted.length} computadas</span>
        <Link className="text-sm text-cyan-300 underline-offset-4 hover:underline" to={`/ranking/${encodeURIComponent(row.slug)}`}>Perfil de jugador</Link>
      </div>
      {([["Computan en Best 5",row.counted],["Resultados descartados",row.discarded]] as const).map(([label,finishes])=>finishes.length>0&&<div key={label}>
        <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-400">{label}</h4>
        <div className="grid gap-2 sm:grid-cols-2">
          {finishes.map(f=><div key={f.id} className="flex min-w-0 items-center justify-between gap-2 rounded-md border border-white/10 bg-slate-950/50 px-3 py-2 text-sm">
            <span className="min-w-0 truncate text-slate-300" title={f.tournaments.name}>{f.tournaments.name} · {f.position}º</span>
            <span className="shrink-0 font-mono text-slate-100">{scoreNumber.format(Number(f.league_points_earned))} pts</span>
          </div>)}
        </div>
      </div>)}
    </div>
  </details>;
}

export function SharkaniaLeaguePage(){
  const { pathname, hash, key } = useLocation();
  useEffect(() => {
    if (!isLeagueInterestDeepLink(pathname, hash)) return;
    return scheduleLeagueInterestScroll({
      target: () => document.getElementById(LEAGUE_INTEREST_ID),
      blocked: () => !!document.getElementById("age-verification-title") || document.body.style.overflow === "hidden",
      requestFrame: callback => window.requestAnimationFrame(callback),
      cancelFrame: id => window.cancelAnimationFrame(id),
      observe: callback => {
        const observer = new MutationObserver(callback);
        observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["style"] });
        return () => observer.disconnect();
      },
    });
  }, [pathname, hash, key]);
  const [month,setMonth]=useState(seasonMonth);
  const [search,setSearch]=useState("");
  const [page,setPage]=useState(0);
  const leagues=useLeagues();
  const match=findSeason(leagues.data??[],month);
  const league=match.league;
  const isConfigured=!!league&&league.best_dates_to_count===5;
  const tournaments=useTournamentsByLeague(league?.id??"",true);
  const standings=useLeagueStandings(isConfigured?league?.id:undefined);
  const results=useQuery({queryKey:["sharkania-league-published-audit",league?.id],
    queryFn:()=>readPublishedLeagueFinishes(league!.id),enabled:isConfigured});
  const ranking=useMemo(()=>{
    if(!isConfigured||!standings.data||!results.data) return {rows:[] as DisplayStanding[],invalid:false};
    try{return {rows:buildRankingView(standings.data,results.data,5),invalid:false};}
    catch{return {rows:[] as DisplayStanding[],invalid:true};}
  },[isConfigured,standings.data,results.data]);
  const filtered=ranking.rows.filter(row=>row.name.toLocaleLowerCase("es").includes(search.trim().toLocaleLowerCase("es")));
  const pages=Math.max(1,Math.ceil(filtered.length/PAGE_SIZE));
  const safePage=Math.min(page,pages-1);
  const calendar=[...(tournaments.data??[])].sort((a,b)=>Date.parse(a.start_datetime)-Date.parse(b.start_datetime));
  const planned=regularDates(month);
  const completed=calendar.filter(t=>t.results_uploaded&&t.status!=="cancelled").length;
  const next=calendar.find(t=>!t.results_uploaded&&["scheduled","live","late_registration"].includes(t.status)&&Date.parse(t.start_datetime)>=Date.now());
  const rankingLoading=leagues.isLoading||(isConfigured&&(standings.isLoading||results.isLoading));
  const rankingError=leagues.isError||(isConfigured&&(standings.isError||results.isError))||ranking.invalid;

  return <PageShell variant="arena" showMarketing={false}>
    <SEOHead title="Sharkania League 2027 — Calendario y clasificación" description="Consulta las temporadas de Sharkania League, calendario de torneos Freezeout, clasificación mensual Best 5 y reglamento competitivo." path="/sharkania-league" noIndex/>
    <div className="mx-auto w-full max-w-[1220px] px-4 py-5 sm:px-7 sm:py-8 text-slate-100">
      <Link to="/leagues" className="mb-4 inline-flex items-center gap-2 text-sm text-slate-400 hover:text-cyan-300"><ArrowLeft size={16}/> Todas las ligas</Link>
      <section className="relative overflow-hidden rounded-2xl border border-cyan-400/25 bg-[radial-gradient(ellipse_at_top_right,#124158_0%,#0b1827_40%,#070d16_80%)] p-5 sm:p-8">
        <div className="relative grid gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(12rem,18rem)] sm:items-center">
          <div className="order-2 sm:order-1">
            <p className="mb-3 text-sm font-semibold uppercase tracking-[.16em] text-cyan-300">Competición mensual · 2027</p>
            <h1 className="text-4xl font-black uppercase leading-[.98] tracking-tight sm:text-6xl">Sharkania <span className="text-cyan-300">League</span></h1>
            <p className="mt-5 max-w-xl text-lg font-medium leading-relaxed text-slate-200">Una mala fecha no define tu temporada.</p>
            <div className="mt-5 flex flex-wrap gap-2 text-sm">
              {["NLH Freezeout","Best 5", "USD " + TOTAL_BUY_IN_USD + " por fecha","Domingos y lunes · 21:00 Chile"].map(x=><span key={x} className="rounded-full border border-cyan-300/20 bg-black/30 px-3 py-1.5 text-slate-200">{x}</span>)}
            </div>
            <div className="mt-6 flex flex-wrap gap-3">
              <Link to={LEAGUE_INTEREST_HASH} className="inline-flex items-center justify-center rounded-md bg-cyan-300 px-5 py-3 font-bold text-slate-950 hover:bg-cyan-200">Avísame cuando empiece</Link>
              <a href="#como-participar" className="inline-flex items-center justify-center rounded-md border border-cyan-300/30 px-5 py-3 font-bold text-cyan-300 hover:bg-cyan-950/50">Cómo participar</a>
              <a href="#clasificacion" className="inline-flex items-center gap-2 rounded-md border border-cyan-300/30 px-5 py-3 font-bold text-cyan-300 hover:bg-cyan-950/50"><Trophy size={19}/> Ver clasificación</a>
            </div>
          </div>
          <img className="order-1 mx-auto aspect-square w-40 object-contain sm:order-2 sm:w-full" src="/images/sharkania-league/escudo.webp" width={768} height={768} alt="Escudo oficial Sharkania League"/>
        </div>
      </section>

      <section id="sponsor" aria-labelledby="league-sponsor-title" className="mt-6 scroll-mt-28 overflow-hidden rounded-2xl border border-cyan-400/25 bg-slate-900/80">
        <div className="grid gap-5 p-5 sm:p-6 md:grid-cols-[minmax(0,1fr)_minmax(0,1.45fr)] md:items-center md:gap-8">
          <div className="min-w-0">
            <p id="league-sponsor-title" className="mb-3 text-xs font-bold uppercase tracking-[.14em] text-cyan-300">Sponsor oficial de Sharkania League</p>
            <a href={"https://optimuspoker.com/es/pricing?utm_source=sharkania&utm_medium=sponsor&utm_campaign=collab&utm_content=boton_prime_enero2027"} target="_blank" rel="sponsored noopener noreferrer" className="block rounded-xl bg-transparent p-4 transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-cyan-300 sm:p-5">
              <img src="https://nhpjzywfzljtlqaigzed.supabase.co/storage/v1/object/public/blog_images/banners/OptimusPoker_logo_fondo_oscuro.png" alt="OptimusPoker" width={2400} height={774} decoding="async" className="mx-auto h-auto w-full max-w-[19rem] object-contain"/>
            </a>
            <p className="mt-3 text-sm leading-relaxed text-slate-300">Plataforma educativa de póker con inteligencia artificial, análisis de manos y estudio estratégico GTO.</p>
          </div>
          <div className="min-w-0 rounded-xl border border-amber-300/20 bg-slate-950/70 p-4 sm:p-5">
            <p className="flex items-center gap-2 text-sm font-bold text-amber-300"><Trophy size={20} aria-hidden="true"/> Premio adicional · Enero 2027</p>
            <h2 className="mt-2 text-2xl font-black tracking-tight sm:text-3xl">1 año de <span className="text-cyan-300">PRIME</span></h2>
            <p className="mt-3 text-sm leading-relaxed text-slate-200">Además de su parte del pozo mensual acumulado en efectivo, el campeón de Sharkania League de enero de 2027 recibirá, gracias a OptimusPoker, una suscripción PRIME de un año, su plan de mayor acceso al ecosistema de solver GTO.</p>
            <p className="mt-2 text-sm leading-relaxed text-slate-300">Una herramienta de estudio con entrenamiento frente a rivales de IA, análisis de decisiones y solver GTO para cash game 6-max y torneos multimesa (MTT).</p>
            <a href={"https://optimuspoker.com/es/pricing?utm_source=sharkania&utm_medium=sponsor&utm_campaign=collab&utm_content=boton_prime_enero2027"} target="_blank" rel="sponsored noopener noreferrer" className="mt-4 inline-flex items-center gap-2 rounded-md border border-cyan-300/35 px-4 py-2.5 text-sm font-bold text-cyan-300 hover:bg-cyan-950/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300">Conocer el plan PRIME <span aria-hidden="true">↗</span></a>
          </div>
        </div>
      </section>

      <OptimusSponsorBanner className="mt-6" />

      <section id="como-participar" className="mt-6 scroll-mt-28 rounded-xl border border-cyan-300/25 bg-slate-900/80 p-5 sm:p-6">
        <h2 className="text-2xl font-extrabold">Cómo participar</h2>
        <p className="mt-1 text-sm text-slate-300">Primera fecha: domingo 3 de enero · 21:00 Chile.</p>
        <ol className="mt-5 grid gap-3 md:grid-cols-3">
          <li className="rounded-lg border border-white/10 bg-slate-950/60 p-4">
            <p className="text-base font-bold"><span className="mr-2 text-cyan-300">1.</span> Descarga ClubGG</p>
            <p className="mt-2 text-sm text-slate-300">Si todavía no tienes la app, descárgala y crea tu cuenta.</p>
            <a href="https://clubgg.app.link/p8xEUcC2U8b" target="_blank" rel="noopener noreferrer" className="mt-4 inline-block rounded-md bg-cyan-300 px-4 py-2.5 font-bold text-slate-950 hover:bg-cyan-200">Descargar ClubGG</a>
          </li>
          <li className="rounded-lg border border-white/10 bg-slate-950/60 p-4">
            <p className="text-base font-bold"><span className="mr-2 text-cyan-300">2.</span> Únete al club</p>
            <p className="mt-2 text-sm text-slate-300">Busca Sharkania League en ClubGG por ID y solicita ingreso.</p>
            <p className="mt-3 text-2xl font-black tabular-nums tracking-wide text-cyan-300">802592</p>
          </li>
          <li className="rounded-lg border border-white/10 bg-slate-950/60 p-4">
            <p className="text-base font-bold"><span className="mr-2 text-cyan-300">3.</span> Carga tus fichas</p>
            <p className="mt-2 text-sm text-slate-300">Contacta a Clérigo para cargar fichas a tu cuenta y poder participar en la liga.</p>
            <a href="https://wa.me/56977910256" target="_blank" rel="noopener noreferrer" className="mt-4 inline-block rounded-md bg-cyan-300 px-4 py-2.5 font-bold text-slate-950 hover:bg-cyan-200">WhatsApp · +56 9 7791 0256</a>
          </li>
        </ol>
      </section>
      <section id="reglamento" className="mt-6 scroll-mt-28 rounded-xl border border-white/10 bg-slate-900/70 p-5 sm:p-6">
        <h2 className="flex items-center gap-2 text-xl font-extrabold"><ShieldCheck className="text-cyan-300"/> Información de la liga</h2>
        <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {[[`USD ${TOTAL_BUY_IN_USD}`,"Inscripción por fecha"],["7.000","Fichas iniciales"],["9 min","Niveles"],["30 min","Registro tardío"]].map(([value,label])=><div key={label} className="rounded-lg border border-white/10 bg-slate-950/60 p-3"><strong className="block font-black text-lg text-cyan-300">{value}</strong><span className="text-xs text-slate-300">{label}</span></div>)}
        </div>
        <p className="mt-3 text-sm text-slate-300"><strong className="text-white">Desglose:</strong> USD {TOURNAMENT_BUY_IN_USD} al pozo del torneo · USD {MONTHLY_POOL_PER_ENTRY_USD} al pozo mensual · USD {ADMIN_FEE_USD} de comisión.</p>
        <ul className="mt-4 grid gap-3 text-sm leading-relaxed text-slate-300 sm:grid-cols-2">
          <li><strong className="text-white">Best 5.</strong> Solo cuentan tus cinco mejores resultados del mes. Si disputas menos fechas, se suman las disponibles.</li>
          <li><strong className="text-white">Freezeout.</strong> Una entrada por fecha, sin reentradas. <a href="#estructura-ciegas" className="text-cyan-300 hover:underline">Ver ciegas.</a></li>
          <li><strong className="text-white">Desempates.</strong> Se comparan las cinco mejores posiciones; el empate absoluto en puestos premiados se resuelve deportivamente.</li>
          <li><strong className="text-white">Premios mensuales.</strong> El 20% de los participantes únicos obtiene premio, con reparto proporcional por posición.</li>
          <li><strong className="text-white">Resultados.</strong> Publicación después de cada fecha. <a href="#tabla-puntos" className="text-cyan-300 hover:underline">Ver tabla de puntos.</a></li>
        </ul>
        <div className="mt-4 flex flex-wrap items-center gap-4 border-t border-white/10 pt-4">
          <a href="/docs/sharkania-league/SHARKANIA_LEAGUE_2027_Bases.pdf?v=65e3e846" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 font-bold text-cyan-300 hover:underline"><FileText size={19} aria-hidden="true"/> Descargar bases (PDF)</a>
          <a href="#calendario" className="font-semibold text-cyan-300 hover:underline">Ver calendario</a>
          <a href="#simulacion-premios" className="font-semibold text-cyan-300 hover:underline">Ver simulación de premios</a>
        </div>
      </section>

      <InterestSection/>

      <section id="clasificacion" className="mt-8 scroll-mt-28">
        <div className="flex flex-wrap items-end justify-between gap-4 mb-4">
          <div><p className="text-xs font-semibold uppercase tracking-wider text-cyan-300">Temporadas 2027</p><h2 className="mt-1 text-2xl font-extrabold sm:text-3xl">Clasificación mensual</h2></div>
          <label className="flex items-center gap-2 text-sm text-slate-300">Mes
            <select value={month} onChange={e=>{setMonth(Number(e.target.value));setPage(0);setSearch("");}} className="rounded-md border border-cyan-400/30 bg-slate-950 px-3 py-2.5 text-slate-100 focus:outline-2 focus:outline-cyan-300">
              {MONTHS.map((m,i)=><option key={m} value={i+1}>{m} 2027</option>)}
            </select>
          </label>
        </div>
        <div className="mb-4 grid grid-cols-3 gap-2 sm:gap-3">
          {[[String(league?.total_dates??planned.length),"Fechas previstas"],[String(completed),"Resultados visibles"],["5","Mejores fechas"]].map(([value,label])=><div key={label} className="rounded-lg border border-white/10 bg-slate-900/75 p-3 sm:p-4"><strong className="block text-2xl font-black tabular-nums text-cyan-300">{value}</strong><span className="text-xs text-slate-300 sm:text-sm">{label}</span></div>)}
        </div>
        <div className="overflow-hidden rounded-xl border border-white/10 bg-slate-900/70">
          {rankingLoading?<p role="status" className="p-8 text-center text-slate-300">Cargando clasificación…</p>:
          rankingError?<div className="p-8 text-center"><h3 className="font-bold text-amber-300">Clasificación en verificación</h3><p className="mt-2 text-sm text-slate-300">No mostraremos posiciones incompletas o que no coincidan con los resultados publicados.</p></div>:
          match.ambiguous?<p className="p-8 text-center text-amber-200">La temporada debe verificarse antes de mostrar su clasificación.</p>:
          !league?<div className="p-8 text-center sm:p-12"><Trophy size={34} className="mx-auto mb-3 text-cyan-300"/><h3 className="font-bold">La temporada aún no está vinculada al calendario web</h3><p className="mt-2 text-sm text-slate-300">Aquí aparecerán las posiciones cuando se cree la liga y se publiquen los resultados oficiales.</p></div>:
          !isConfigured?<p className="p-8 text-center text-amber-200">La temporada debe configurarse con Best 5 antes de publicar la clasificación.</p>:
          !ranking.rows.length?<div className="p-8 text-center sm:p-12"><Trophy size={34} className="mx-auto mb-3 text-cyan-300"/><h3 className="font-bold">Aún no hay resultados oficiales</h3><p className="mt-2 text-sm text-slate-300">La clasificación aparecerá después de la primera fecha disputada.</p></div>:
          <>
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 p-4">
              <div><strong>{ranking.rows.length} jugadores</strong><p className="text-xs text-slate-400">Clasificación provisional · 20% de posiciones premiables</p></div>
              <input aria-label="Buscar jugador" placeholder="Buscar por nickname" value={search} onChange={e=>{setSearch(e.target.value);setPage(0);}} className="w-full rounded-md border border-white/20 bg-slate-950 px-3 py-2 text-sm text-white sm:w-56"/>
            </div>
            <div className="grid grid-cols-[2.5rem_minmax(0,1fr)_4rem_1rem] sm:grid-cols-[4rem_minmax(0,1fr)_6rem_6rem_1.5rem] gap-2 px-3 py-3 sm:px-5 text-xs font-semibold uppercase text-slate-400 bg-slate-950/60"><span>Pos.</span><span>Jugador</span><span className="text-right">Puntos</span><span className="hidden text-right sm:block">Best 5</span><span/></div>
            {filtered.length?filtered.slice(safePage*PAGE_SIZE,(safePage+1)*PAGE_SIZE).map(row=><RankingRow key={row.playerId} row={row}/>):<p className="p-5 text-center text-sm text-slate-400">Ningún jugador coincide con tu búsqueda.</p>}
            <div className="flex items-center justify-between p-3 border-t border-white/10 text-sm"><button type="button" aria-label="Página anterior" disabled={safePage===0} onClick={()=>setPage(safePage-1)} className="rounded p-2 disabled:opacity-30 hover:bg-white/10"><ChevronLeft size={20}/></button><span>Página {safePage+1} de {pages}</span><button type="button" aria-label="Página siguiente" disabled={safePage+1>=pages} onClick={()=>setPage(safePage+1)} className="rounded p-2 disabled:opacity-30 hover:bg-white/10"><ChevronRight size={20}/></button></div>
          </>}
        </div>
      </section>

      <section id="calendario" className="mt-9 scroll-mt-28">
        <h2 className="mb-1 flex items-center gap-2 text-2xl font-extrabold"><CalendarDays className="text-cyan-300"/> Calendario de {MONTHS[month-1]}</h2>
        <p className="mb-4 text-sm text-slate-400">Horario de Chile · Las reprogramaciones conservan la temporada original.</p>
        {tournaments.isError&&league?<p className="rounded-lg border border-white/10 p-4 text-amber-200">Calendario temporalmente no disponible.</p>:
        tournaments.isLoading&&league?<p role="status" className="p-4 text-slate-300">Cargando fechas…</p>:
        calendar.length? <><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{calendar.map(t=><Link key={t.id} to={`/tournament/${encodeURIComponent(t.slug)}`} className="min-w-0 rounded-lg border border-white/10 bg-slate-900/70 p-4 hover:border-cyan-300/50">
          <span className="block text-xs font-semibold uppercase text-cyan-300">{t.results_uploaded?"Resultados publicados":t.id===next?.id?"Próxima fecha":"Fecha registrada"}</span>
          <strong className="mt-2 block break-words">{t.name}</strong><p className="mt-1 text-sm text-slate-300">{actualLabel(t.start_datetime)}</p>
        </Link>)}</div>{calendar.length<(league?.total_dates??planned.length)&&<p className="mt-3 text-sm text-slate-400">Algunas fechas todavía pueden estar pendientes de registrar o reprogramar.</p>}</>:
        <><p className="mb-3 text-sm text-slate-300">{month===1?"Calendario anunciado en ClubGG; pendiente de vincular en Sharkania.com.":"Calendario regular previsto, sujeto a confirmación de la organización."}</p><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{planned.map((date,i)=><div key={date} className="rounded-lg border border-white/10 bg-slate-900/70 p-4"><span className="text-xs font-semibold uppercase text-slate-400">Fecha {i+1}</span><p className="mt-1 capitalize font-bold">{regularLabel(date)}</p><p className="text-sm text-cyan-300">21:00 Chile</p></div>)}</div></>}
      </section>

      <section id="tabla-puntos" className="mt-9 rounded-xl border border-white/10 bg-slate-900/70 p-5 sm:p-6">
          <h2 className="text-xl font-extrabold">Tabla de puntos por posición</h2>
          <div className="mt-4 grid grid-cols-2 gap-x-5">{POINT_ROWS.map(([position,points])=><div key={position} className="flex justify-between gap-2 border-b border-white/10 py-2 text-sm"><span className="text-slate-300">{position}</span><strong className="text-cyan-300 tabular-nums">{points}</strong></div>)}</div>
      </section>

      <section id="estructura-ciegas" className="mt-9 scroll-mt-28 rounded-xl border border-white/10 bg-slate-900/70 p-4 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-2xl font-extrabold">Estructura de ciegas</h2>
            <p className="mt-1 text-sm text-slate-300">Niveles 1–24 · Antes y duración según ClubGG.</p>
          </div>
          <span className="rounded-md border border-cyan-300/20 bg-cyan-950/35 px-3 py-2 text-sm font-semibold text-cyan-300">{BLIND_LEVEL_MINUTES} min por nivel</span>
        </div>
        <div className="my-4 grid grid-cols-1 gap-2 sm:grid-cols-3">
          <div className="rounded-lg border border-white/10 bg-slate-950/60 p-3"><span className="block text-xs text-slate-400">Fichas iniciales</span><strong className="text-lg text-cyan-300">{scoreNumber.format(STARTING_STACK)}</strong></div>
          <div className="rounded-lg border border-white/10 bg-slate-950/60 p-3"><span className="block text-xs text-slate-400">Stack inicial</span><strong className="text-lg text-cyan-300">140 BB</strong></div>
          <div className="rounded-lg border border-white/10 bg-slate-950/60 p-3"><span className="block text-xs text-slate-400">Descansos</span><strong className="text-lg text-cyan-300">5 min cada 55 min</strong></div>
        </div>
        <div className="grid gap-4 xl:grid-cols-2">
          {[BLIND_LEVELS.slice(0,12),BLIND_LEVELS.slice(12)].map((levels,i)=>
            <div key={i} className="min-w-0 overflow-x-auto rounded-lg border border-white/10">
              <table className="w-full text-left text-xs sm:text-sm">
                <caption className="bg-slate-950/60 px-3 py-3 text-left font-semibold text-slate-200">Niveles {i===0?"1–12":"13–24"}</caption>
                <thead className="border-y border-white/10 bg-slate-950/80 text-slate-400">
                  <tr><th scope="col" className="px-2 py-2 sm:px-3">Nivel</th><th scope="col" className="px-2 py-2 sm:px-3">Ciegas (SB/BB)</th><th scope="col" className="px-2 py-2 text-right sm:px-3">Ante</th><th scope="col" className="px-2 py-2 text-right sm:px-3">Duración</th></tr>
                </thead>
                <tbody>{levels.map(([level,sb,bb,ante])=>
                  <tr key={level} className="border-b border-white/10 last:border-0 hover:bg-white/[.03]">
                    <th scope="row" className="px-2 py-2.5 font-semibold text-slate-200 sm:px-3">{level}</th>
                    <td className="whitespace-nowrap px-2 py-2.5 tabular-nums text-slate-100 sm:px-3">{scoreNumber.format(sb)} / {scoreNumber.format(bb)}</td>
                    <td className="whitespace-nowrap px-2 py-2.5 text-right tabular-nums text-cyan-300 sm:px-3">{scoreNumber.format(ante)}</td>
                    <td className="whitespace-nowrap px-2 py-2.5 text-right tabular-nums text-slate-300 sm:px-3">{BLIND_LEVEL_MINUTES} min</td>
                  </tr>)}</tbody>
              </table>
            </div>)}
        </div>
        <p className="mt-3 text-xs leading-relaxed text-slate-400">La tabla muestra los primeros 24 niveles de la estructura configurada. El torneo puede finalizar antes o continuar en niveles posteriores.</p>
      </section>
      <PrizeExamples/>
    </div>
  </PageShell>;
}

