import test from "node:test";
import assert from "node:assert/strict";
import {buildRankingView,findSeason,regularDates,SHARKANIA_CLUB_ID} from "../src/lib/sharkania-league/ranking-view.ts";
const league={id:"one",slug:"sharkania-league-enero-2027",start_date:"2027-01-01",best_dates_to_count:5,league_clubs:[{is_primary:true,clubs:{id:SHARKANIA_CLUB_ID}}]};
const f=(player,i,position,points)=>({id:player+i,tournament_id:String(i),player_id:player,position,league_points_earned:points,tournaments:{name:"Fecha "+i,start_datetime:"2027-01-"+String(i).padStart(2,"0")}});
const s=(id,total,count)=>({player_id:id,total_points:total,tournaments_played:count,players:{nickname:id,slug:id}});
test("only owner league slug and assigned month match; ambiguous and demo seasons excluded",()=>{
 assert.equal(findSeason([league],1).league.id,"one");
 assert.equal(findSeason([league],2).league,undefined);
 assert.equal(findSeason([{...league,slug:"ignition-league"}],1).league,undefined);
 assert.equal(findSeason([{...league,league_clubs:[{is_primary:false,clubs:{id:SHARKANIA_CLUB_ID}}]}],1).league,undefined);
 assert.equal(findSeason([{...league,is_demo:true}],1).league,undefined);
 assert.equal(findSeason([league,{...league,id:"two"}],1).ambiguous,true);
});
test("all 104 regular 2027 dates are Sundays/Mondays and January is correct",()=>{
 assert.deepEqual(regularDates(1),[3,4,10,11,17,18,24,25,31].map(x=>"2027-01-"+String(x).padStart(2,"0")));
 assert.equal(Array.from({length:12},(_,i)=>regularDates(i+1)).flat().length,104);
});
test("existing points are authoritative, stored low result discarded",()=>{
 const finishes=[1,2,3,4,5].map(i=>f("a",i,1,100)).concat(f("a",6,8,45));
 const [row]=buildRankingView([s("a",500,6)],finishes,5);
 assert.equal(row.points,500);assert.equal(row.counted.length,5);assert.equal(row.discarded[0].position,8);
});
test("volume does not break equal sporting results; required playoff",()=>{
 const a=[f("a",1,1,100), f("a",2,2,85),f("a",3,3,75),f("a",4,4,65),f("a",5,5,60)];
 const b=[f("b",6,1,100), f("b",7,2,85),f("b",8,3,75),f("b",9,4,65),f("b",10,5,60),f("b",11,30,10)];
 const rows=buildRankingView([s("b",385,6),s("a",385,5)],[...a,...b],5);
 assert.equal(rows[0].rank,1); assert.equal(rows[1].rank,1);assert.equal(rows[0].tie,"playoff");
});
test("same points within grouped tier compare actual positions",()=>{
 const rows=buildRankingView([s("b",12,1),s("a",12,1)],[f("b",1,24,12),f("a",1,21,12)],5);
 assert.equal(rows[0].name,"a");assert.equal(rows[1].rank,2);
});
test("do not publish conflicting snapshots or unsupported configuration",()=>{
 assert.throws(()=>buildRankingView([s("a",99,1)],[f("a",1,1,100)],5));
 assert.throws(()=>buildRankingView([s("a",100,2)],[f("a",1,1,100)],5));
 assert.throws(()=>buildRankingView([s("a",100,1)],[f("a",1,1,100),f("b",1,2,85)],5));
 assert.throws(()=>buildRankingView([],[],4));
 assert.deepEqual(buildRankingView([],[],5),[]);
});
