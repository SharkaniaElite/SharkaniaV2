import { supabase } from "../supabase";
import type { PublicFinish } from "./ranking-view";

// No new table, RPC or write path: query the same published results used by the existing leagues.
export async function readPublishedLeagueFinishes(leagueId: string): Promise<PublicFinish[]> {
  const rows: PublicFinish[]=[];
  const PAGE=500;
  for(let offset=0;offset<=20000;offset+=PAGE){
    const { data,error }=await supabase.from("tournament_results")
      .select("id,tournament_id,player_id,position,league_points_earned,tournaments!inner(name,start_datetime,league_id,results_uploaded,status,is_demo)")
      .eq("tournaments.league_id",leagueId)
      .eq("tournaments.results_uploaded",true)
      .neq("tournaments.status","cancelled")
      .eq("tournaments.is_demo",false)
      .order("id",{ascending:true}).range(offset,offset+PAGE-1);
    if(error) throw error;
    const page=(data??[]) as unknown as PublicFinish[];
    rows.push(...page);
    if(page.length<PAGE) return rows;
  }
  throw new Error("Demasiados resultados: no se publicará una clasificación parcial");
}
