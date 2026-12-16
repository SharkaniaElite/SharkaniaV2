import test from "node:test";
import assert from "node:assert/strict";
import { calculateSeasonStandings, pointsForPosition, prizePlacesForPlayers } from "../src/lib/sharkania-league/scoring.ts";

const january = "2027-01";
const date = (dateNumber, names, status = "official", season = january) => ({
  season, dateNumber, status, results: names.map((playerId, index) => ({ playerId, position: index + 1 })),
});
const rank = (events, season = january) => calculateSeasonStandings(season, events);
const get = (table, id) => table.standings.find(player => player.playerId === id);

test("fixed score table covers every first-place and grouped-position boundary", () => {
  assert.deepEqual(Array.from({length:20}, (_,i) => pointsForPosition(i+1)),
    [100,85,75,65,60,55,50,45,40,35,33,31,29,27,25,23,21,19,17,15]);
  for (const [start,end,points] of [[21,25,12],[26,30,10],[31,40,8],[41,50,6],[51,60,4],[61,75,3],[76,100,2],[101,1000,1]]) {
    assert.equal(pointsForPosition(start), points);
    assert.equal(pointsForPosition(end), points);
  }
  for (const invalid of [0,-1,1.5,NaN,Infinity]) assert.throws(() => pointsForPosition(invalid));
});

test("Best 5 discards additional results and caps at 500", () => {
  const events = Array.from({length:8}, (_,i) => date(i+1, ["A","B","C","D","E"]));
  const table = rank(events);
  assert.equal(get(table,"A").points,500);
  assert.equal(get(table,"A").counted.length,5);
  assert.equal(get(table,"A").discarded.length,3);
  assert.equal(table.uniquePlayers,5);
});

test("count all available results below five and replace a weak result", () => {
  const events = [date(1,["B","C","D","E","A"]),date(2,["A","B","C","D","E"])];
  assert.equal(get(rank(events),"A").points,160);
  for(let i=3;i<=6;i++) events.push(date(i,["A","B","C","D","E"]));
  const player=get(rank(events),"A");
  assert.equal(player.points,500);
  assert.deepEqual(player.discarded.map(x=>x.dateNumber),[1]);
});

test("attendance cannot break an absolute Best 5 tie", () => {
  const events = Array.from({length:5}, (_,i) => date(i+1, i%2===0?["A","B","C","D","E"]:["B","A","C","D","E"]));
  // Sixth date: B gets his third win; A has an identical five best positions.
  events.push(date(6,["B","C","D","E","F"]));
  events.push(date(7,["C","D","E","F","A"])); // A has an extra low score, discarded
  events.push(date(8,["C","D","E","F","B"])); // B's extra participation is also discarded
  const table=rank(events);
  assert.equal(get(table,"A").points,470);
  assert.equal(get(table,"B").points,470);
  assert.equal(get(table,"A").rank,get(table,"B").rank);
  assert.equal(get(table,"A").tiebreak,"playoff_required");
});

test("equal points use actual individual positions (including within grouped tiers)", () => {
  const participants=Array.from({length:25},(_,i)=>"P"+i);
  const event=date(1,participants);
  const table=rank([event]);
  const a=get(table,"P20"), b=get(table,"P21");
  assert.equal(a.points,b.points);
  assert.ok(a.rank<b.rank);
});

test("exact non-prize ties share position", () => {
  const table=rank([date(1,["A","B","C","D","E"]),date(2,["A","B","D","C","E"])]);
  assert.equal(get(table,"C").rank,3);
  assert.equal(get(table,"D").rank,3);
  assert.equal(get(table,"C").tiebreak,"shared");
  assert.equal(get(table,"E").rank,5);
});

test("only official events in assigned season count, not invalidated or postponed events", () => {
  const table=rank([date(9,["A","B","C","D","E"]),date(1,["X","Y","Z","Q","R"],"official","2027-02"),
    date(2,["X","Y","Z","Q","R"],"invalidated"),date(3,[],"postponed"),date(4,[],"scheduled")]);
  assert.equal(table.officialDates,1);
  assert.equal(table.pendingDates,3);
  assert.equal(table.uniquePlayers,5);
  assert.equal(get(table,"A").points,100);
  assert.equal(get(table,"X"),undefined);
});

test("prize places count unique official players and round upwards", () => {
  for(const [count,paid] of [[0,0],[1,1],[10,2],[21,5],[35,7],[48,10],[76,16],[100,20],[151,31]])
    assert.equal(prizePlacesForPlayers(count),paid);
  const table=rank([date(1,["A","B","C","D","E"]),date(2,["A","B","C","D","F"])]);
  assert.equal(table.uniquePlayers,6);
  assert.equal(table.prizePlaces,2);
});

test("reject duplicate events, duplicate players, invalid ranks and incomplete official events", () => {
  assert.throws(()=>rank([date(1,["A","B","C","D","E"]),date(1,[],"postponed")]));
  assert.throws(()=>rank([date(1,["A","A","C","D","E"])]));
  assert.throws(()=>rank([date(1,["A","B","C","D"])]));
  const malformed=date(1,["A","B","C","D","E"]); malformed.results[4].position=1;
  assert.throws(()=>rank([malformed]));
  assert.throws(()=>rank([],"2027-13"));
});

test("empty season has no fabricated participants, prizes or ranks", () => {
  assert.deepEqual(rank([]),{season:january,uniquePlayers:0,prizePlaces:0,officialDates:0,pendingDates:0,standings:[]});
});
