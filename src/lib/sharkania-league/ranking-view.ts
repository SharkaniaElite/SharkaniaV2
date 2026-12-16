// Public display adapter: existing standings remain the authoritative points source.
export const SHARKANIA_CLUB_ID = "7b5e4040-53af-4885-bc76-4c0d77c15b92";
export const MONTHS = ["Enero","Febrero","Marzo","Abril","Mayo","Junio","Julio","Agosto","Septiembre","Octubre","Noviembre","Diciembre"] as const;

export interface SeasonRecord {
  id: string; slug: string; start_date: string | null; best_dates_to_count: number | null;
  league_clubs: { is_primary: boolean; clubs: { id: string } | null }[];
  is_demo?: boolean;
}
export function findSeason<T extends SeasonRecord>(leagues: readonly T[], month: number) {
  const key = `2027-${String(month).padStart(2,"0")}`;
  const matches = leagues.filter(l => !l.is_demo && /^sharkania-league(?:-|$)/i.test(l.slug)
    && l.start_date?.slice(0,7) === key
    && l.league_clubs.some(c => c.is_primary && c.clubs?.id === SHARKANIA_CLUB_ID));
  return { league: matches.length === 1 ? matches[0] : undefined, ambiguous: matches.length > 1 };
}
export function regularDates(month: number): string[] {
  if (!Number.isInteger(month) || month < 1 || month > 12) return [];
  const result: string[] = [];
  for (let day=1;day<=31;day++) {
    const d = new Date(Date.UTC(2027,month-1,day));
    if (d.getUTCMonth() !== month-1) break;
    if ([0,1].includes(d.getUTCDay())) result.push(d.toISOString().slice(0,10));
  }
  return result;
}
export interface OfficialStanding {
  player_id: string; total_points: number; tournaments_played: number;
  players: { nickname: string; slug: string } | null;
}
export interface PublicFinish {
  id: string; tournament_id: string; player_id: string; position: number; league_points_earned: number;
  tournaments: { name: string; start_datetime: string };
}
export interface DisplayStanding {
  playerId: string; name: string; slug: string; points: number; rank: number;
  played: number; counted: PublicFinish[]; discarded: PublicFinish[];
  tie: "none" | "shared" | "playoff";
}
function compare(a: DisplayStanding, b: DisplayStanding) {
  if (a.points !== b.points) return b.points-a.points;
  for(let i=0;i<5;i++){
    const ap=a.counted[i]?.position, bp=b.counted[i]?.position;
    if(ap===bp) continue;
    if(ap===undefined) return 1;
    if(bp===undefined) return -1;
    return ap-bp;
  }
  return 0;
}
/** Refuse inconsistent snapshots instead of overriding official sums with a parallel score table. */
export function buildRankingView(standings: readonly OfficialStanding[], finishes: readonly PublicFinish[], bestDates: number): DisplayStanding[] {
  if(bestDates!==5) throw new Error("Best 5 no configurado");
  const byPlayer=new Map<string,PublicFinish[]>();
  const pairs=new Set<string>();
  for(const finish of finishes) {
    const key=JSON.stringify([finish.player_id,finish.tournament_id]);
    if(pairs.has(key) || !Number.isInteger(finish.position) || finish.position<1 ||
      !Number.isFinite(Number(finish.league_points_earned)) || Number(finish.league_points_earned)<=0)
      throw new Error("Resultados no verificables");
    pairs.add(key);
    const group=byPlayer.get(finish.player_id)??[]; group.push(finish); byPlayer.set(finish.player_id,group);
  }
  const seen=new Set<string>();
  const rows:DisplayStanding[]=standings.map(s=>{
    if(seen.has(s.player_id) || !s.players?.nickname || !s.players.slug) throw new Error("Identidad no verificable");
    seen.add(s.player_id);
    const all=[...(byPlayer.get(s.player_id)??[])].sort((a,b)=>
      Number(b.league_points_earned)-Number(a.league_points_earned)||a.position-b.position||
      a.tournaments.start_datetime.localeCompare(b.tournaments.start_datetime)||a.id.localeCompare(b.id));
    const counted=all.slice(0,bestDates), points=Number(s.total_points);
    const audit=counted.reduce((sum,f)=>sum+Number(f.league_points_earned),0);
    if(!counted.length || all.length!==s.tournaments_played || !Number.isFinite(points) || Math.abs(points-audit)>1e-8)
      throw new Error("Clasificación y resultados aún no coinciden");
    return {playerId:s.player_id,name:s.players.nickname,slug:s.players.slug,points,rank:0,
      played:s.tournaments_played,counted,discarded:all.slice(bestDates),tie:"none"};
  });
  if(byPlayer.size!==seen.size) throw new Error("Clasificación incompleta");
  rows.sort((a,b)=>compare(a,b)||a.playerId.localeCompare(b.playerId));
  const paid=Math.ceil(rows.length/5);
  for(let start=0;start<rows.length;){
    let end=start+1;
    while(end<rows.length&&compare(rows[start]!,rows[end]!)===0) end++;
    for(let i=start;i<end;i++){
      rows[i]!.rank=start+1;
      rows[i]!.tie=end-start===1?"none":start+1<=paid?"playoff":"shared";
    }
    start=end;
  }
  return rows;
}
