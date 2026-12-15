/* FGTA engine — the arithmetic the whole site is read from.

   Every region between ==== NAME-START / NAME-END sentinels below is copied
   unchanged from the 2026 app (2026.html), and test/extract.js reads them
   out of THIS file, so CI tests the code the site actually runs. The one
   deliberate edit: the race's tuning constants are `let` rather than
   `const`, so raceTune() can apply the admin's published values.

   No DOM, no network. Globals the regions expect are declared here. */
"use strict";
const K = 32;
let DIVISOR = 400;
const START = 500;
function eloNow(){ return Date.now(); }
let matches = [];
let tournaments = [];

/* ==== ELO-SCOPE-START ==== */
function tournamentCountsElo(t){
  if(!t) return true;              // no event = a plain ladder game
  return t.counts_elo !== false;
}

/* does this match count toward the Elo ladder? */
function countsForElo(m){
  if(!m.tournament_id) return true;
  return tournamentCountsElo(tournaments.find(t=>t.id===m.tournament_id));
}

/* ============================================================
   WHAT AN EVENT DOES TO EVERYTHING ELSE

   Not the same question, and for most of this app's life it was
   answered as though it were: one flag decided both what a game
   was worth on the ladder AND whether the game had happened at
   all. An exhibition therefore vanished — no form, no streak, no
   head-to-head, no rivalry, nothing in the records, and no data
   for any of the models. The FF Cup is three weeks of the year's
   best-attended tennis, and the app was throwing all of it away.

   So the two questions are now asked separately:

     countsForElo(m)      does this move the ladder?
     countsForAnalysis(m) did this happen?

   The ladder keeps its old, narrow answer, because a rating is a
   reward and the cup was deliberately made exhibition. Everything
   that is a DESCRIPTION of what happened — form, streaks, h2h,
   rivalries, records, activity, the fixture list — and every
   PREDICTIVE model that is not the ladder itself now reads the
   wider set, because a cup game is a real game between two real
   players and dropping it makes every one of those worse.

   The line between the two is "is this the ladder's own rating?".
   computeStandings, the rating timeline, the reigns, the dynamic
   K, ratingSeries and the two tools that rewrite ladder history
   (butterfly, alternate timelines) stay on countsForElo — they
   have to reproduce the ladder to the point, or a profile and a
   chart of the same player disagree. Everything else moved.

   counts_stats is the escape hatch for an event that genuinely
   should not be described either — a handicap night, a joke
   format, a testing event. It is optional: no column, no flag,
   and every event counts, which is the behaviour anybody would
   expect. See docs/tournament-stats.sql to add it.
   ============================================================ */
/* what an event is worth, in one phrase, wherever it is shown */
function tournEloLabel(t){
  if(tournamentCountsElo(t)) return "games count toward the ladder";
  return tournamentCountsStats(t)
    ? "exhibition \u2014 no Elo, but it counts for stats and predictions"
    : "exhibition \u2014 no Elo, and kept out of the stats";
}

function tournamentCountsStats(t){
  if(!t) return true;              // no event = a plain ladder game
  return t.counts_stats !== false;
}

/* does this match count toward stats, records and the models? */
function countsForAnalysis(m){
  if(!m.tournament_id) return true;
  const t = tournaments.find(x=>x.id===m.tournament_id);
  /* an event that has been deleted out from under its games leaves the
     games behind; they were still played, so they still count here */
  return t ? tournamentCountsStats(t) : true;
}

/* ==== ELO-SCOPE-END ==== */

/* ==== ELO-STANDINGS-START ====
   The replay. Every rating in the app comes out of this loop and
   nowhere else — there is no stored rating to drift away from it,
   which is what makes "re-file a game and the ladder corrects
   itself on the next paint" true rather than aspirational.

   Paired with ELO-ENGINE below in test/elo.test.js, because the
   property worth checking is one neither half has on its own:
   replaying the same history twice has to produce the same table,
   to the point. ==== */
/* ---- the memo ----

   computeStandings() replays every approved game in the league through the
   Elo engine, and it is called SIXTY-FOUR times from this file. That was
   fine when it was cheap. It is no longer cheap — a 420-game season costs
   about 1.2 ms a replay on a desktop and several times that on a phone, and
   a single paint of the Analytics view does that replay over and over for
   answers it has already had.

   Measured on a 420-game season, in a browser: 1.15 ms a call before, and a
   pointer comparison after. The heaviest render in the app, renderPro(),
   goes from a 59 ms median to 45 ms — a real win, and a smaller one than the
   call count suggests, because most of what that render costs is not this.
   The honest summary is that this removes a needless quadratic-ish habit
   from sixty-four call sites; it does not by itself make Analytics fast.

   Caching it is safe for one specific reason, and it is worth writing down
   because it is what the cache rests on: `matches` is NEVER mutated in
   place. Every path that changes it — load(), the optimistic layer's
   optAdd/optDrop/optPatch, the offline-cache restore — builds a NEW array,
   because those three helpers are pure by contract. So array identity is a
   sound "has anything changed" test, and it costs a pointer comparison
   rather than a hash of every row.

   The other two inputs are keyed the same way: `tournaments`, because
   countsForElo() reads a tournament's counts_elo flag, and DIVISOR, because
   the admin can move it live from the divisor preview.

   What the cache does NOT protect against is a caller mutating what it is
   handed. Nothing does today — the test asserts it — and the array itself is
   copied out so a stray .sort() cannot reorder everybody's cached table. The
   row objects are shared: they carry a per-player rating history that is the
   bulk of the memory here, and copying those on every one of sixty-four
   calls would cost more than the replay this exists to avoid. */
let _standCache = null;
function invalidateStandings(){ _standCache = null; }

function computeStandings(){
  /* the tax makes the table depend on the date as well as the rows — but
     only in fortnightly steps, so the number of checks passed is a complete key
     for it, and between checks this is still a pointer comparison */
  const now = eloNow(), checks = taxChecks(now).length;
  if(_standCache && _standCache.m === matches && _standCache.t === tournaments
     && _standCache.divisor === DIVISOR && _standCache.checks === checks){
    return _standCache.value.slice();
  }
  const out = _computeStandings(now);
  _standCache = {m: matches, t: tournaments, divisor: DIVISOR, checks, value: out};
  return out.slice();
}

function _computeStandings(now){
  /* name -> {rating, w, l, d, games, ...}. `history` is one entry per GAME
     (callers index it that way), so a tax shows in `rating` and `taxed`,
     not as a point of its own; `lastTax` is the latest check that charged
     and `taxLog` every one, which is the central bank's ledger. */
  const P = {};
  const ensure = n => P[n] || (P[n] = {name:n, rating:START, w:0, l:0, d:0, games:0, peak:START, history:[START],
                                       taxed:0, lastTax:null, taxLog:[]});
  const approved = matches
    .filter(m => m.status === "approved" && countsForElo(m))
    .sort((a,b) => new Date(a.created_at) - new Date(b.created_at));

  eloEvents(approved, now, m => {
    const a = ensure(m.p1), b = ensure(m.p2);
    const Ea = 1 / (1 + Math.pow(10, (b.rating - a.rating) / DIVISOR));
    const Eb = 1 - Ea;
    const Sa = Number(m.outcome);        // 1 / 0.5 / 0  (from p1's view)
    const Sb = 1 - Sa;
    const {kA, kB} = matchKPair(m, a.rating, b.rating);
    a.rating += kA * (Sa - Ea);
    b.rating += kB * (Sb - Eb);
    a.games++; b.games++;
    if (Sa === 1){a.w++; b.l++;} else if (Sa === 0){a.l++; b.w++;} else {a.d++; b.d++;}
    // track peak + rating history snapshot after this game
    a.peak = Math.max(a.peak, a.rating);
    b.peak = Math.max(b.peak, b.rating);
    a.history.push(a.rating);
    b.history.push(b.rating);
  }, (t, owing) => {
    owing.forEach(n => {
      const p = P[n], c = taxCharge(p.rating);
      if(c > 0){ p.rating -= c; p.taxed += c; p.lastTax = {t, points:c}; p.taxLog.push({t, points:c}); }
    });
  });
  return Object.values(P).sort((x,y) => y.rating - x.rating);
}
/* ==== ELO-STANDINGS-END ==== */

/* ==== ELO-ENGINE-START ====
   The rating engine: margin of victory, the per-player K, and the
   replay that turns a list of matches into a table.

   Everything from here to ELO-ENGINE-END is pure arithmetic over
   rows plus the `matches` array itself, which is why the whole
   thing loads into test/elo.test.js with nothing stubbed but that
   array and the two event filters. There is no DOM in it, no
   Supabase in it, and no clock in it that the caller cannot set.

   That matters more here than anywhere else in the file: this is
   the one piece of code whose output people argue about. A bug in
   the feed loses a post; a bug in here silently rewrites who is
   winning, and does it consistently enough that nobody notices.
   ============================================================ */
/* ============================================================
   READING A SET SCORE THAT IS NOT A SET

   The sets column is free text, and deliberately: the first two
   sets are always full ones, and whatever settles a one-set-all
   match is whatever the two of them agreed to on the day — a
   10-point breaker, a first-to-3 win-by-2, or a third full set.

   Only one of those lies about its own size. "3-1" is small and
   reads small. "10-7" has the shape of a set won ten games to
   seven and is the SHORTEST thing anybody plays, so every sum
   over the sets column reads it about ten times too big unless it
   is told otherwise: a breaker match becomes the longest ever
   played, and a 10-2 finish out-dominates a bagel.

   What identifies it is that it is not a legal set score. Nobody
   wins a set with more than seven games — 6-0 to 6-4, 7-5, 7-6,
   and that is the whole list — so a pair above that ceiling can
   only be a breaker written in the sets column. There is nothing
   else it could be.

   That test alone is not quite enough, because a single pair is
   not necessarily a decider: a group game played to 11 is a whole
   match written as one pair ("11-8"), not a breaker bolted onto
   two real sets. So there are two readings here and they answer
   different questions:

     setOversized(p)     is this pair too big to be a set at all?
                         The right question for "how much tennis
                         was this" — a to-11 group game is short
                         too, and should read short.

     breakerIndex(pairs) which pair, if any, is a DECIDER played
                         as a breaker — the last pair of a
                         multi-set score, above the ceiling. The
                         right question when a pair has to stand
                         in for a set: only that shape gets a
                         games count invented for it.
   ============================================================ */
const SET_MAX_GAMES = 7;             // 7-6 is the longest set anyone wins

/* "6-4, 3-6, 10-7" -> [{a:6,b:4},{a:3,b:6},{a:10,b:7}], p1 first.
   Unreadable pairs drop out rather than arriving as NaN, because every
   caller below sums or compares what comes back. */
function setPairs(sets){
  return String(sets || "").split(",").map(str => {
    const [a, b] = str.trim().split("-").map(n => parseInt(n, 10));
    return (isNaN(a) || isNaN(b)) ? null : {a, b};
  }).filter(Boolean);
}
/* a score no set could legally have finished on */
function setOversized(p){ return p && Math.max(p.a, p.b) > SET_MAX_GAMES; }
/* index of a decider played as a breaker, or -1 for a match without one */
function breakerIndex(pairs){
  if(!pairs || pairs.length < 2) return -1;
  const last = pairs.length - 1;
  return setOversized(pairs[last]) ? last : -1;
}

/* ============================================================
   MARGIN OF VICTORY (from MOV_START onward only)
   A dominant win counts for more — but the bonus is suppressed
   when the winner was already favoured, so blowing out a weaker
   opponent earns almost nothing while an underdog demolition
   earns a lot. History before MOV_START is untouched.
   ============================================================ */
const MOV_ENABLED   = true;
const MOV_START     = "2026-07-23";  // games on/after this date use margin scaling
const MOV_SUPPRESS  = 0.012;         // how hard favouritism damps the bonus
const MOV_BASELINE  = 1.6;           // dominant blowout caps near here
const MOV_MIN       = 1.0;           // a win is never worth LESS than a routine K — floor, not clamp
const MOV_MAX       = 1.6;           // cap so one game can't swing wildly
/* a near-perfect sweep (opponent averaged ≤1 game per set) always earns at least this
   multiplier, even against a heavy underdog — fans are still surprised by a bagel, favourite
   or not. Gated to games on/after BLOWOUT_FLOOR_START only, so it never re-scores history. */
const BLOWOUT_FLOOR_START = "2026-08-08";
const BLOWOUT_FLOOR_MULT  = 1.25;
/* A decider played as a 10-point breaker used to be summed into the game
   count at face value, which reads a 10-2 finish as a ten-games-to-two set
   and hands it more dominance than a bagel. From this date it is counted as
   the one decisive game it stands in for instead. Date-gated for the same
   reason everything else here is: the table is recomputed from the match
   rows on every load, so changing how a score is READ moves published
   ratings unless the change starts on a day. */
const MOV_BREAKER_START = "2026-09-19";

/* effective K multiplier for a match; 1 = plain Elo, always >= MOV_MIN.
   Dominance is read straight off the score (game differential vs total
   games played), so a bagel-heavy blowout and a razor-thin 3-setter map
   to the same multiplier every time regardless of who was favoured.
   Favouritism only ever damps the bonus toward 1 — it can't push a
   result below the floor the way the old hard clamp could. */
function movMultiplier(m, rWinner, rLoser){
  if(!MOV_ENABLED) return 1;
  if(!m.created_at || new Date(m.created_at) < new Date(MOV_START)) return 1;
  const o = Number(m.outcome);
  if(o === 0.5) return 1;            // draws have no margin
  if(!m.sets) return 1;              // no set data, no margin info
  const p1Won = o === 1;
  const pairs = setPairs(m.sets);
  /* a breaker decider is worth the single game it replaced, not its own
     point score — see READING A SET SCORE THAT IS NOT A SET */
  const brk = new Date(m.created_at) >= new Date(MOV_BREAKER_START)
              ? breakerIndex(pairs) : -1;
  let gw = 0, gl = 0, setsPlayed = 0;
  pairs.forEach((p, i) => {
    setsPlayed++;
    const a = i === brk ? (p.a > p.b ? 1 : 0) : p.a;
    const b = i === brk ? (p.b > p.a ? 1 : 0) : p.b;
    if(p1Won){ gw += a; gl += b; } else { gw += b; gl += a; }
  });
  if(setsPlayed === 0) return 1;
  const diff = gw - gl;
  if(diff <= 0) return 1;            // won on paper but lost more games overall — no bonus

  // dominance: 0 (razor-thin) → 1 (near-total blowout), scaled by how much
  // of the total games played the margin represents
  const dominance = Math.min(1, Math.log(diff + 1) / Math.log(gw + gl + 1));

  const eloDiff  = rWinner - rLoser;  // + = favourite won, - = upset
  const suppress = eloDiff > 0
    ? Math.max(0, 1 - eloDiff * MOV_SUPPRESS)      // favourite: bonus damps toward 0 as expectation rises
    : 1 + Math.min(0.5, -eloDiff * MOV_SUPPRESS * 0.5); // underdog: gets a little extra credit

  const mult = 1 + dominance * (MOV_BASELINE - 1) * suppress;
  const clamped = Math.max(MOV_MIN, Math.min(MOV_MAX, mult));

  // guaranteed floor for a near-perfect sweep, going forward only
  if(new Date(m.created_at) >= new Date(BLOWOUT_FLOOR_START) && (gl / setsPlayed) <= 1){
    return Math.max(clamped, BLOWOUT_FLOOR_MULT);
  }
  return clamped;
}

/* ============================================================
   ELO K — flat and symmetric. Every game moves both players by the
   same K (margin of victory still scales it, equally, for both
   sides — see movMultiplier above), so a game always transfers
   points one-for-one and the ladder's rating pool never drifts from
   players x START.
   ============================================================ */

/* the K each side of a match plays for — always equal, so results
   are zero-sum. Margin of victory (above) scales it symmetrically. */
function matchKPair(m, rA, rB){
  const o = Number(m.outcome);
  const mov = movMultiplier(m, o === 1 ? rA : rB, o === 1 ? rB : rA);
  const k = K * mov;
  return {kA: k, kB: k};
}

/* ============================================================
   THE DUCKING TAX — the one thing in this engine that is not a game

   A rating only moves when you play, so once you are near the top
   the safest thing you can do with it is nothing. With five players
   and two dozen games that is not hypothetical: a handful of wins
   can hold a podium place for months against people playing twice
   as often.

   So: every two weeks, anybody who has played fewer than TAX_MIN_GAMES
   ladder games in the last TAX_WINDOW_DAYS pays TAX_RATE of their
   rating — a rate, not a fixed number of points, so the higher the
   rating being sat on, the more sitting on it costs. Three
   limits keep it a nudge rather than a second rating system:

     - it never takes anybody below START. Sitting on a rating is
       only worth doing when it is above average, so that is the
       only rating it touches — a player below 500 who is not
       playing is not protecting anything.
     - nobody pays until their first game is a full window old, so
       someone who has just joined cannot owe for games they have
       not had a chance to play.
     - the first check is TAX_START and nothing before it is ever
       charged, the same promise MOV_START makes: turning this on
       does not rewrite a single rating that was already published.

   The points are not handed to another player: they are deposited
   in the central bank (centralBank() below), so the players' pool
   is players x START less the bank's balance, and players + bank is
   still exactly players x START.

   The checks are real events on the same timeline as the games, so
   every replay that walks this through eloEvents() sees a tax in
   the same place, and a check landing on the same instant as a game
   runs after it: the game counts towards the window it is in.
   ============================================================ */
/* Off from 2026-10-07: the TS Race (RACE-ENGINE) is the headline now, and
   a race where losing costs nothing has nothing to sit on. Elo is only
   the strength reading underneath, so taxing it would punish a number
   nobody is ranked by. Flip back to true to bring it back; the first
   check would still be TAX_START. */
const TAX_ENABLED     = false;
const TAX_START       = "2026-10-12";  // first check (UTC midnight); nothing earlier is charged. Pushed back a week from 2026-10-05
const TAX_EVERY_DAYS  = 14;            // every other Monday; it was weekly before the first check ran
const TAX_WINDOW_DAYS = 30;
const TAX_MIN_GAMES   = 2;             // fewer than this in the window, and you pay
const TAX_RATE        = 0.035;         // share of the rating taken (3.5%); it was a flat 8 points
const ELO_DAY_MS      = 86400000;

/* the check instants that have happened by `now`, oldest first */
function taxChecks(now){
  if(!TAX_ENABLED) return [];
  const out = [], step = TAX_EVERY_DAYS * ELO_DAY_MS;
  for(let t = new Date(TAX_START).getTime(); t <= now; t += step) out.push(t);
  return out;
}

/* does a player with these game times (oldest first) owe at check `t`? */
function owesTax(times, t){
  if(!times || !times.length) return false;
  const from = t - TAX_WINDOW_DAYS * ELO_DAY_MS;
  if(times[0] > from) return false;            // not in the league a full window yet
  let n = 0;
  for(let i = times.length - 1; i >= 0 && times[i] > from; i--) n++;
  return n < TAX_MIN_GAMES;
}

/* what a check takes from a rating: TAX_RATE of it, but never below START */
function taxCharge(rating){
  return Math.max(0, Math.min(rating * TAX_RATE, rating - START));
}

/* THE CENTRAL BANK — where the tax goes. A charge is not destroyed, it
   is deposited, so players + bank is always exactly players x START and
   the pool check can demand conservation again rather than allowing for
   a shortfall. The bank only collects: nothing pays out of it. Its
   balance and deposits are read off the standings (each row's `taxLog`),
   so there is one replay and no second copy of the ledger to drift. */
function centralBank(standings){
  const deposits = [];
  standings.forEach(p => (p.taxLog || []).forEach(d => deposits.push({t:d.t, name:p.name, points:d.points})));
  deposits.sort((a, b) => a.t - b.t);
  return {balance: deposits.reduce((s, d) => s + d.points, 0), deposits};
}

/* walk the approved games (already sorted oldest first) and every tax
   check up to `now` in one timeline. onGame(m, t) for each game;
   onCheck(t, names) for each check, with the players who owe at it.
   A check at the same instant as a game runs after it. */
function eloEvents(approved, now, onGame, onCheck){
  const checks = taxChecks(now), played = {};
  let i = 0;
  const check = () => {
    const t = checks[i++];
    onCheck(t, Object.keys(played).filter(n => owesTax(played[n], t)));
  };
  for(const m of approved){
    const t = new Date(m.created_at).getTime();
    while(i < checks.length && checks[i] < t) check();
    onGame(m, t);
    (played[m.p1] || (played[m.p1] = [])).push(t);
    (played[m.p2] || (played[m.p2] = [])).push(t);
  }
  while(i < checks.length) check();
}

/* the first check after `now`, or null with the tax off */
function nextTaxCheck(now){
  if(!TAX_ENABLED) return null;
  const first = new Date(TAX_START).getTime(), step = TAX_EVERY_DAYS * ELO_DAY_MS;
  if(now < first) return first;
  return first + (Math.floor((now - first) / step) + 1) * step;
}

/* who would owe at the next check if nobody plays before it. It says
   nothing about whether it would cost them anything — a rating at or
   below START pays 0 — which is the caller's to check against the table. */
function taxOwingNext(now){
  const t = nextTaxCheck(now);
  if(t === null) return {at:null, names:[]};
  const played = {};
  matches
    .filter(m => m.status === "approved" && countsForElo(m))
    .map(m => ({m, t:new Date(m.created_at).getTime()}))
    .filter(x => x.t <= now)
    .sort((a,b) => a.t - b.t)
    .forEach(({m, t}) => [m.p1, m.p2].forEach(n => (played[n] || (played[n] = [])).push(t)));
  return {at:t, names:Object.keys(played).filter(n => owesTax(played[n], t))};
}

/* ratings as they stood immediately BEFORE a given match id — including
   any tax charged before it, so a game's before-and-after adds up to the
   table */
function preGameRatings(matchId){
  const P = {};
  const ensure = n => (P[n] === undefined ? (P[n] = START) : P[n]);
  const approved = matches
    .filter(m => m.status === "approved" && countsForElo(m))
    .sort((a,b) => new Date(a.created_at) - new Date(b.created_at));
  let done = false;
  eloEvents(approved, eloNow(), m => {
    if(done) return;
    ensure(m.p1); ensure(m.p2);
    if (m.id === matchId){ done = true; return; }  // stop before applying this one
    const Ea = 1 / (1 + Math.pow(10, (P[m.p2] - P[m.p1]) / DIVISOR));
    const Sa = Number(m.outcome);
    const {kA, kB} = matchKPair(m, P[m.p1], P[m.p2]);
    const a = P[m.p1], b = P[m.p2];
    P[m.p1] = a + kA * (Sa - Ea);
    P[m.p2] = b + kB * ((1 - Sa) - (1 - Ea));
  }, (t, owing) => {
    if(done) return;
    owing.forEach(n => { P[n] -= taxCharge(P[n]); });
  });
  return P;
}

/* win probability of A vs B from Elo expected-score formula */
function winProb(rA, rB){
  return 1 / (1 + Math.pow(10, (rB - rA) / DIVISOR));
}
/* ==== ELO-ENGINE-END ==== */

/* ==== RACE-ENGINE-START ====
   THE TS RACE — the points system that replaces the Elo ladder as the
   headline ranking. Seasons run a year, Oct 7 to Oct 6; the first opened
   on 2026-10-07 with everybody on 0 points. Records are not reset: each
   row carries the player's all-time W-L-D beside the season's.

   Elo answers "who is best?", and answers it with a rating that a
   favourite can only lose by playing down: a 600 risking 24 points to
   win 8 against the bottom of the table is why people stopped playing
   down. The race answers "who had the best season?" instead, and is
   built so that no game can cost anybody anything:

   - LADDER WINS score  RACE_WIN_BASE x strength(opponent) x margin.
     Strength is read off a hidden Elo (raceStrengths below) taken the
     moment before the game; margin is the same game-differential
     dominance movMultiplier reads, breaker deciders counted as the one
     game they stood in for, without the favourite damping — the
     opponent factor already makes beating a weak player cheap, and
     damping it again would charge for that twice.
   - LOSSES SCORE 0, never less. A draw scores half a plain win.
   - REPEAT WINS over the same opponent within RACE_REPEAT_DAYS decay
     (x0.6, x0.36, floor x0.35), so the most valuable next game is
     usually somebody you have not beaten lately — usually somebody
     below you.
   - EVENTS score only the title and the runner-up, by tier
     (RACE_TIERS). Event games earn nothing per win: the group stage
     of a 4-entrant cup that seeds a 4-seat bracket decides seeding,
     not points.

   Why strength-of-opponent and not upset-size: once losses cost
   nothing, scaling a win by (1 - expected) makes everybody's expected
   points per game E(1 - E), which peaks for evenly matched players —
   the best and the worst player earn the same per game and the middle
   earns the most. Scaling by the opponent's own strength keeps it
   rising with skill. test/race.test.js holds that line.

   Nothing is stored. Like the Fall Exhibition, every number falls out
   of a replay of the match log, so a corrected result reflows into the
   race exactly as it does into the ladder.
   ============================================================ */
const RACE_SEASON  = {key:"2026-27", name:"FGTA 2026\u201327", start:"2026-10-07", end:"2027-10-06"};
/* what the table would show before RACE_SEASON opens: earlier games run
   through the same rules, labelled unofficial. Never the headline. */
const RACE_PREVIEW = {key:"2026-preview", name:"2026 replay", start:"2026-01-01", end:"2026-10-06", preview:true};

let   RACE_WIN_BASE     = 50;    // a win over an average opponent, before margin. It was 30; a
                                 // two-digit win felt like nothing, so everything scaled by 5/3
let   RACE_STR_SCALE    = 250;   // +250 hidden rating doubles what a win over them is worth...
let   RACE_STR_MIN      = 0.6;   // ...within these bounds, so playing down always
let   RACE_STR_MAX      = 1.6;   //    still pays and one opponent can't be worth everything
let   RACE_MARGIN_MAX   = 0.6;   // a double bagel is worth x1.6 a scrape
let   RACE_REPEAT_DAYS  = 28;
let   RACE_REPEAT_DECAY = 0.6;
let   RACE_REPEAT_FLOOR = 0.35;
let   RACE_HIDDEN_K     = 32;

/* tier -> [champion, runner-up]. The runner-up gets 40% of the title:
   the ATP pays a finalist about 65%, but in a 4-player field that is
   most of a title for one win, so losing a final pays well under
   half of winning it. The tiers were 250 / 300 / 500 while a win was
   30; they scaled with it, so a round robin is still worth about six
   good wins and the cup two round robins. */
const RACE_TIERS = {
  400: {label:"TS 400", what:"round robin",       win:400, final:160},
  500: {label:"TS 500", what:"bracket tournament", win:500, final:200},
  800: {label:"TS 800", what:"the FF Cup",         win:800, final:320}
};
let   RACE_MIN_FIELD  = 3;      // fewer entrants than this and an event is a ladder match with a name
let   RACE_FULL_FIELD = 4;      // a 3-player field pays RACE_SMALL_FIELD of its tier
let   RACE_SMALL_FIELD = 0.75;
/* a year holds ~26 fortnightly round robins. Counting them all would make
   the FF Cup (one event) about 5% of a season and reward turning up over
   winning, so only a player's best RACE_RR_BEST round-robin results
   count — the ATP's own cap on its smaller events. Brackets and the cup
   always count. */
let   RACE_RR_BEST    = 8;

const raceMs = (d, endOfDay) => new Date(d + (endOfDay ? "T23:59:59.999" : "T00:00:00")).getTime();
const raceApproved = (ms, counts) => ms
  .filter(m => m.status === "approved" && (!counts || counts(m)))
  .sort((a,b) => new Date(a.created_at) - new Date(b.created_at) || (a.id||0) - (b.id||0));

/* which tier an event is. An explicit `tier` column wins (docs/race.sql);
   otherwise the format decides — a straight bracket is TS 500, a round
   robin TS 400 — and the FF Cup is TS 800 by name, so the one event
   that needs no setup gets none. */
function raceIsFFCup(t){ return !!t && /\bff\s*cup\b/i.test(t.name || ""); }
function raceTier(t){
  if(!t) return null;
  const n = Number(t.tier);
  if(RACE_TIERS[n]) return n;
  if(raceIsFFCup(t)) return 800;
  if(t.format === "roundrobin") return 400;
  return 500;    // knockout, hybrid, any other Robin+
}

/* hidden strength: plain Elo over every game that happened, events
   included — a cup game is a real game, and it is what tells the race
   how good a player is. Returns the rating each side held the moment
   BEFORE each match, keyed by match id, plus where everyone ended. */
function raceStrengths(ms, counts){
  const R = {}, before = {};
  const r = n => (R[n] == null ? START : R[n]);
  for(const m of raceApproved(ms, counts)){
    const a = r(m.p1), b = r(m.p2), o = Number(m.outcome);
    before[m.id] = {[m.p1]: a, [m.p2]: b};
    const e = 1 / (1 + Math.pow(10, (b - a) / DIVISOR));
    R[m.p1] = a + RACE_HIDDEN_K * (o - e);
    R[m.p2] = b - RACE_HIDDEN_K * (o - e);
  }
  return {before, now: R};
}

function raceStrengthMult(r){
  return Math.min(RACE_STR_MAX, Math.max(RACE_STR_MIN, Math.pow(2, (r - START) / RACE_STR_SCALE)));
}

/* 0 for a scrape, 1 for a total blowout, from the winner's side */
function raceDominance(m, winnerIsP1){
  const pairs = setPairs(m.sets);
  if(!pairs.length) return 0;
  const brk = breakerIndex(pairs);
  let gw = 0, gl = 0;
  pairs.forEach((p, i) => {
    const a = i === brk ? (p.a > p.b ? 1 : 0) : p.a;
    const b = i === brk ? (p.b > p.a ? 1 : 0) : p.b;
    if(winnerIsP1){ gw += a; gl += b; } else { gw += b; gl += a; }
  });
  const diff = gw - gl;
  if(diff <= 0) return 0;
  return Math.min(1, Math.log(diff + 1) / Math.log(gw + gl + 1));
}

/* how an event finished: champion, runner-up, field size and the day
   it ended. Only a completed event with a champion has finished. */
function raceEventResult(t, ms, counts){
  if(!t || t.status !== "completed" || !t.champion) return null;
  const games = raceApproved(ms, counts).filter(m => m.tournament_id === t.id);
  if(!games.length) return null;
  const champ = t.champion;
  const same = (x, y) => String(x||"").toLowerCase() === String(y||"").toLowerCase();
  const field = [...new Set(games.flatMap(m => [m.p1, m.p2]))];
  let runnerUp = null;
  if(t.format === "roundrobin"){
    /* the table: points (win 1, draw ½), then game difference */
    const P = {};
    const row = n => P[n] || (P[n] = {name:n, pts:0, gd:0});
    for(const m of games){
      const a = row(m.p1), b = row(m.p2), o = Number(m.outcome);
      a.pts += o; b.pts += 1 - o;
      setPairs(m.sets).forEach(p => { a.gd += p.a - p.b; b.gd += p.b - p.a; });
    }
    const order = Object.values(P).sort((x,y) => y.pts - x.pts || y.gd - x.gd);
    const second = order.find(p => !same(p.name, champ));
    runnerUp = second ? second.name : null;
  } else {
    /* a bracket: the final if it is labelled, else the champion's last game */
    const fin = games.filter(m => m.round === "final").pop()
             || games.filter(m => same(m.p1, champ) || same(m.p2, champ)).pop();
    if(fin) runnerUp = same(fin.p1, champ) ? fin.p2 : same(fin.p2, champ) ? fin.p1 : null;
  }
  return {
    tier: raceTier(t), champion: field.find(n => same(n, champ)) || champ, runnerUp,
    field: field.length, endedAt: new Date(games[games.length-1].created_at).getTime()
  };
}

function raceFieldMult(n){
  return n < RACE_MIN_FIELD ? 0 : n < RACE_FULL_FIELD ? RACE_SMALL_FIELD : 1;
}

/* the season table. `counts` is countsForAnalysis in the app: an event
   kept out of the stats is kept out of the race too. */
function computeRace(season, ms, ts, counts){
  const s = season || RACE_SEASON;
  const t0 = raceMs(s.start), t1 = raceMs(s.end, true);
  const inSeason = t => t >= t0 && t <= t1;
  const str = raceStrengths(ms, counts);
  const P = {};
  const row = n => P[n] || (P[n] = {name:n, points:0, ladderPts:0, eventPts:0,
                                   w:0, l:0, d:0, games:0, opponents:new Set(), log:[],
                                   career:{w:0, l:0, d:0}});
  const winsLog = [];   // ladder wins this season, for the repeat decay

  const cupIds = new Set((ts || []).filter(raceIsFFCup).map(t => t.id));
  for(const m of raceApproved(ms, counts)){
    const t = new Date(m.created_at).getTime();
    /* the record is all-time — points reset each season, results don't —
       and it is the record of everything but the FF Cup, whose games are
       paid for by its title, not counted as wins and losses */
    const onRecord = !cupIds.has(m.tournament_id);
    const ca = row(m.p1).career, cb = row(m.p2).career, oc = Number(m.outcome);
    if(onRecord){ if(oc === 0.5){ ca.d++; cb.d++; } else if(oc === 1){ ca.w++; cb.l++; } else { ca.l++; cb.w++; } }
    if(!inSeason(t)) continue;
    const a = row(m.p1), b = row(m.p2), o = Number(m.outcome);
    a.games++; b.games++;
    a.opponents.add(m.p2); b.opponents.add(m.p1);
    if(onRecord){ if(o === 0.5){ a.d++; b.d++; } else if(o === 1){ a.w++; b.l++; } else { a.l++; b.w++; } }
    if(m.tournament_id) continue;          // event games score through the event

    const pre = str.before[m.id];
    if(o === 0.5){
      for(const [me, opp] of [[a, b], [b, a]]){
        const pts = Math.round(RACE_WIN_BASE / 2 * raceStrengthMult(pre[opp.name]));
        me.ladderPts += pts;
        me.log.push({kind:"draw", at:t, opp:opp.name, pts, matchId:m.id});
      }
      continue;
    }
    const W = o === 1 ? a : b, L = o === 1 ? b : a;
    const k = winsLog.filter(x => x.w === W.name && x.l === L.name && t - x.at < RACE_REPEAT_DAYS * 864e5).length;
    const decay = Math.max(RACE_REPEAT_FLOOR, Math.pow(RACE_REPEAT_DECAY, k));
    const strength = raceStrengthMult(pre[L.name]);
    const margin = 1 + RACE_MARGIN_MAX * raceDominance(m, o === 1);
    const pts = Math.round(RACE_WIN_BASE * strength * margin * decay);
    W.ladderPts += pts;
    W.log.push({kind:"win", at:t, opp:L.name, pts, strength, margin, decay, matchId:m.id});
    winsLog.push({w:W.name, l:L.name, at:t});
  }

  for(const t of (ts || [])){
    const r = raceEventResult(t, ms, counts);
    if(!r || !r.tier || !inSeason(r.endedAt)) continue;
    const tier = RACE_TIERS[r.tier], f = raceFieldMult(r.field);
    if(!f) continue;
    const award = (name, base, place) => {
      if(!name) return;
      const pts = Math.round(base * f);
      const p = row(name);
      p.eventPts += pts;
      p.log.push({kind:"event", at:r.endedAt, event:t.name, tier:r.tier, place, field:r.field, pts, eventId:t.id});
    };
    award(r.champion, tier.win, "champion");
    award(r.runnerUp, tier.final, "runner-up");
  }

  /* the best-of cap: past RACE_RR_BEST round-robin results, the smallest
     stay in the log, marked dropped, and stop counting */
  for(const p of Object.values(P)){
    const rr = p.log.filter(x => x.kind === "event" && x.tier === 400)
                    .sort((x,y) => y.pts - x.pts || x.at - y.at);
    rr.slice(RACE_RR_BEST).forEach(x => { x.dropped = true; p.eventPts -= x.pts; });
  }

  const rows = Object.values(P).map(p => {
    p.points = p.ladderPts + p.eventPts;
    p.log.sort((x,y) => x.at - y.at);
    return p;
  });
  const roster = rows.filter(p => p.games > 0).map(p => p.name);
  rows.forEach(p => { p.card = p.opponents.size; p.cardOf = Math.max(0, roster.length - 1); p.opponents = [...p.opponents]; });
  rows.sort((x,y) => y.points - x.points || y.eventPts - x.eventPts || y.w - x.w ||
                     y.career.w - x.career.w || x.name.localeCompare(y.name));
  /* everybody who has ever played is on the table, on 0 until they score */
  return {season:s, rows, startMs:t0, endMs:t1};
}

/* the season on the headline: the real one once it has opened, the
   unofficial replay before that */
function raceActiveSeason(now){
  return (now == null ? Date.now() : now) >= raceMs(RACE_SEASON.start) ? RACE_SEASON : RACE_PREVIEW;
}
function raceLive(now){ return raceActiveSeason(now) === RACE_SEASON; }
/* ==== RACE-ENGINE-END ==== */

/* ---- the court-busy model's inputs, for the home court only ----
   PB_PRESSURE is precomputed from the 2026 app's 173-park register (how much
   alternative court supply sits near this park): 1.0208 for Flemingdon /
   Angela James. Shipping one number instead of the 15 KB register is the
   point. Weather is not modelled on this page. */
const PB_PRESSURE = new Map([["Angela James Arena & Tennis Courts|165 Grenoble Dr", 1.0207538046454347]]);
const NEARBY_HOME = "165 grenoble dr";
const courtState = { data:null, live:false };
const CT_DAYS = ["sunday","monday","tuesday","wednesday","thursday","friday","saturday"];
let ctWx = null;
const CT_WX_ADJUST = {};
const ctWxCategory = () => "clear", ctTempMultiplier = () => 1, ctWindMultiplier = () => 1;
const ctWxLabel = () => null, ctTempLabel = () => null, ctWindLabel = () => null;
function ctHour24(label){
  const m = String(label).trim().match(/^(\d{1,2})\s*([ap])\.?\s*m\.?$/i);
  if(!m) return null;
  let h = Number(m[1]) % 12;
  if(m[2].toLowerCase()==="p") h += 12;
  return h;
}

/* ==== PARK-BUSY-START ====
   Everything between these sentinels is the busyness model itself and nothing
   else — no DOM, no rendering. test/park-busy.test.js pulls this region out of
   this file and runs it directly, so the tests exercise the shipped code
   rather than a copy that drifts away from it. Keep the renderers below the
   END sentinel. */

/* hour-of-day demand, 0-23, before any per-park adjustment */
const PB_WEEKDAY = [0,0,0,0,0,3, 22,28,25,22, 26,30,34,33,34, 42,55,74,90,100, 88,62,34,12];
const PB_WEEKEND = [0,0,0,0,0,3, 20,34,52,72, 88,96,92,84,78, 76,74,72,74,72, 58,40,22,8];
/* Friday evening loses players to everything else Friday evening is for;
   Sunday winds down early. Small, and a guess. */
const PB_DOW = [0.95, 1, 1, 1, 1.02, 0.9, 1];
/* Jan…Dec. Nets go up in Toronto around the start of May and come down late
   October; April and November are the shoulders nobody can predict. */
const PB_SEASON = [0, 0, 0.05, 0.45, 0.85, 1, 1, 1, 1, 0.7, 0.15, 0];

function pbSeasonMult(c, month){
  const s = PB_SEASON[month];
  /* winter-play sites keep courts open through the cold — quieter, not shut */
  return c.winter ? Math.max(s, 0.55) : s;
}

/* a club court is booked, not queued: members are at work on a Tuesday
   afternoon and on court for a Tuesday league night */
function pbClubMult(dow, h){
  const weekend = dow===0 || dow===6;
  if(weekend) return (h>=8 && h<=12) ? 1.1 : 0.95;
  if(h>=9  && h<=15) return 0.55;
  if(h>=17 && h<=21) return 1.1;
  return 0.9;
}

/* ---- sunrise / sunset, NOAA's low-precision formulas ----
   Good to about a minute at this latitude, which is far better than anything
   else in this model deserves. Returns local decimal hours so it can be
   compared straight against an hour index. */
const pbSunCache = new Map();
function pbSun(date, lat, lon){
  const key = date.getFullYear()+"-"+date.getMonth()+"-"+date.getDate()+"|"+
              lat.toFixed(2)+","+lon.toFixed(2);
  const hit = pbSunCache.get(key);
  if(hit) return hit;

  const rad = Math.PI/180;
  const n   = Math.round((Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) -
                          Date.UTC(date.getFullYear(), 0, 1)) / 86400000);
  const g   = 2*Math.PI/365 * n;
  const eq  = 229.18*(0.000075 + 0.001868*Math.cos(g) - 0.032077*Math.sin(g)
                    - 0.014615*Math.cos(2*g) - 0.040849*Math.sin(2*g));
  const dec = 0.006918 - 0.399912*Math.cos(g) + 0.070257*Math.sin(g)
            - 0.006758*Math.cos(2*g) + 0.000907*Math.sin(2*g)
            - 0.002697*Math.cos(3*g) + 0.00148*Math.sin(3*g);

  const cosH = Math.cos(90.833*rad)/(Math.cos(lat*rad)*Math.cos(dec)) - Math.tan(lat*rad)*Math.tan(dec);
  let out;
  if(cosH >= 1)       out = { sunrise:12, sunset:12, polar:"night" };   // never rises
  else if(cosH <= -1) out = { sunrise:0,  sunset:24, polar:"day" };     // never sets
  else {
    /* Anchor both times to the local midnight of the day solar noon falls in,
       rather than reading each one's own local clock hour. A June sunset in
       Toronto is 01:02 the next day in UTC, and a viewer whose browser is on
       UTC would otherwise get a sunset of 1am, "before" a 9:35am sunrise, and
       an empty daylight window for every unlit court in the city. Measuring
       out from solar noon keeps sunset after sunrise wherever you read it. */
    const ha    = Math.acos(cosH)/rad;
    const noon  = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) +
                  (720 - 4*lon - eq)*60000;
    const nd    = new Date(noon);
    const mid   = new Date(nd.getFullYear(), nd.getMonth(), nd.getDate()).getTime();
    const hrs   = ms => (ms - mid)/3600000;
    out = { sunrise: hrs(noon - ha*4*60000), sunset: hrs(noon + ha*4*60000) };
  }
  pbSunCache.set(key, out);
  return out;
}

/* what fraction of the hour starting at h is actually playable here */
function pbDaylightFrac(c, h, sun){
  /* lights installed: from first light to lights-out. "Installed" is not
     "on" — see the note under the chart. */
  const from = c.lit ? Math.max(5.5, sun.sunrise - 0.5) : sun.sunrise;
  const to   = c.lit ? 23 : sun.sunset + 0.4;   // unlit play runs a little into dusk
  return Math.max(0, Math.min(h+1, to) - Math.max(h, from));
}

/* one park, one day: 24 raw scores on an arbitrary scale */
function pbDayCurve(c, dow, date){
  const sun    = pbSun(date, c.lat, c.lon);
  const base   = (dow===0 || dow===6) ? PB_WEEKEND : PB_WEEKDAY;
  const season = pbSeasonMult(c, date.getMonth());
  const out    = new Array(24);
  for(let h=0; h<24; h++){
    let v = base[h] * PB_DOW[dow] * season;
    if(c.access===1) v *= pbClubMult(dow, h);
    out[h] = v * pbDaylightFrac(c, h, sun);
  }
  return out;
}

/* every hour of the week, normalised to the park's own busiest hour. Keeping
   the peak weekly rather than per-day is what lets a Tuesday lunchtime read
   as quiet next to a Saturday morning instead of both maxing out their own
   bar. In November it also correctly flattens the whole week. */
const pbWeekCache = new Map();
function pbWeek(c){
  const now = new Date();
  const key = c.name+"|"+c.addr+"|"+now.getFullYear()+"-"+now.getMonth()+"-"+now.getDate();
  const hit = pbWeekCache.get(key);
  if(hit) return hit;

  const days = [];
  for(let d=0; d<7; d++) days.push(pbDayCurve(c, d, now));
  let peak = 0;
  days.forEach(r => r.forEach(v => { if(v > peak) peak = v; }));

  /* How full this park gets at its own busiest hour. A public court under
     pressure is effectively full at its peak; a club's booking sheet leaves
     more gaps; a park with three alternatives down the road never fills.

     This is the number that makes percentages comparable between parks. The
     curve below is normalised to each park's OWN peak — the same thing Google
     means by "% of popular times", and the same trap: 80% of peak at a quiet
     park and 80% at a busy one are not the same court queue. Multiplying the
     two gives occupancy, which is comparable, and which is what decides
     whether you get a court.

     The season belongs here rather than in the curve. Normalising to the
     park's own weekly peak divides the season straight back out, so without
     this a December evening on a winter court reads exactly as full as a July
     one. It isn't. Percent of peak stays a within-park number; occupancy is
     the one that has to know what month it is. */
  const peakOcc = Math.max(0.05, Math.min(0.95,
    (c.access===1 ? 0.72 : 0.84) *
    (PB_PRESSURE.get(c.name+"|"+c.addr) || 1) *
    pbSeasonMult(c, now.getMonth())));

  const out = {
    peak, peakOcc,
    /* percent of the park's own peak, by day and hour */
    pct: days.map(r => r.map(v => peak > 0 ? Math.round(v/peak*100) : 0)),
    closed: peak <= 0
  };
  pbWeekCache.set(key, out);
  return out;
}

/* percent of this park's courts in use — comparable between parks, unlike
   percent of its own peak */
function pbOcc(pct, peakOcc){
  return Math.max(0, Math.min(100, Math.round(pct * peakOcc)));
}
function pbFreeCourts(c, pct, peakOcc){
  const busy = Math.round(c.courts * pbOcc(pct, peakOcc)/100);
  return Math.max(0, c.courts - Math.min(c.courts, busy));
}

/* live weather, applied to "now" only — the same three multipliers the Court
   tab folds into its own typical number */
function pbWeatherMult(){
  if(!ctWx) return { mult:1, label:null };
  const cat  = ctWxCategory(ctWx);
  const mult = (CT_WX_ADJUST[cat] != null ? CT_WX_ADJUST[cat] : 1) *
               ctTempMultiplier(ctWx) * ctWindMultiplier(ctWx);
  if(mult >= 0.995) return { mult:1, label:null };
  const label = [ctWxLabel(cat), ctTempLabel(ctWx), ctWindLabel(ctWx)].filter(Boolean).join(", ");
  return { mult, label: label || "the weather" };
}

/* the next hour this park is playable, as a label — used when it is dark now.
   Looks through today, then tomorrow, and gives up rather than guessing. */
function pbNextOpen(week, dow, hour){
  const lab = h => (h%12||12) + (h<12 ? "am" : "pm");
  const today = week.pct[dow] || [];
  for(let h=hour+1; h<24; h++) if((today[h]||0) > 0) return "opens " + lab(h);
  const tmr = week.pct[(dow+1)%7] || [];
  for(let h=0; h<24; h++) if((tmr[h]||0) > 0) return "opens " + lab(h) + " tomorrow";
  return null;
}

/* graded on courts in use, not on percent of peak */
function pbVerdict(occ){
  if(occ == null) return { t:"Closed",     c:"off"  };
  if(occ <= 20)   return { t:"Wide open",  c:""     };
  if(occ <= 45)   return { t:"Quiet",      c:""     };
  if(occ <= 70)   return { t:"Filling up", c:"warm" };
  if(occ <= 88)   return { t:"Busy",       c:"hot"  };
  return            { t:"Packed",    c:"hot"  };
}

/* is this row the home court, the one place with a real feed */
function pbIsHome(c){ return c.addr.toLowerCase() === NEARBY_HOME; }

/* the real Google curve, as pct-by-day-and-hour, when the Court tab has it */
function pbHomeWeek(){
  const g = courtState.data && courtState.data.popular_times &&
            courtState.data.popular_times.graph_results;
  if(!g) return null;
  const pct = [];
  let any = false;
  for(let d=0; d<7; d++){
    const row = new Array(24).fill(0);
    (g[CT_DAYS[d]] || []).forEach(e => {
      const h = ctHour24(e.time);
      if(h != null){ row[h] = e.busyness_score || 0; if(row[h] > 0) any = true; }
    });
    pct.push(row);
  }
  if(!any) return null;

  /* if Google is publishing a live number for this hour, that is the number —
     it counts the phones that are actually on the court right now */
  let live = null;
  const today = g[CT_DAYS[new Date().getDay()]] || [];
  const nowH  = new Date().getHours();
  const cur   = today.find(e => e.current === true) || today.find(e => ctHour24(e.time) === nowH);
  if(cur && typeof cur.live_busyness_score === "number") live = cur.live_busyness_score;

  /* Google's numbers are normalised to this court's own peak too, so it takes
     the same occupancy step as everywhere else */
  return { pct, peakOcc:null, closed:false, real:true, live };
}

/* everything one row needs about how busy its park is right now */
function pbNow(c){
  const now  = new Date();
  const dow  = now.getDay();
  const h    = now.getHours();
  const real = pbIsHome(c) ? pbHomeWeek() : null;
  const wk   = real || pbWeek(c);
  /* the real curve borrows the modelled park's occupancy ceiling — Google
     supplies the shape, the court count and its neighbours supply the scale */
  if(wk.peakOcc == null) wk.peakOcc = pbWeek(c).peakOcc;

  if(wk.closed) return { closed:true, week:wk, dow, hour:h, pct:null, occ:null, free:0, real:false };

  const isLive = !!(real && real.live != null);
  let pct = isLive ? real.live : wk.pct[dow][h];
  let wx  = null;

  /* a live Google reading already counts the phones that are out there, so
     never second-guess it with a weather model */
  if(!isLive){
    const wxm = pbWeatherMult();
    if(wxm.mult < 1 && pct > 0){
      wx  = { from:pct, label:wxm.label };
      pct = Math.max(1, Math.round(pct * wxm.mult));
      wx.to = pct;
    }
  }

  const occ = pbOcc(pct, wk.peakOcc);

  /* Nothing playable this hour, but the season is on: the court is dark, or
     past lights-out. Every court is technically "free" and that is exactly
     the wrong thing to tell somebody at 7pm in December, so this gets its own
     state rather than reading as the quietest park in the city. */
  if(pct <= 0) return {
    closed:false, dark:true, week:wk, dow, hour:h, pct:0, occ:0, wx:null,
    real: !!real, live:false, free:c.courts,
    next: pbNextOpen(wk, dow, h),
    verdict: { t: c.lit ? "Closed for the night" : "Dark — no lights here", c:"off" }
  };

  return {
    closed:false, dark:false, week:wk, dow, hour:h, pct, occ, wx,
    real: !!real, live: isLive,
    free: pbFreeCourts(c, pct, wk.peakOcc),
    verdict: pbVerdict(occ)
  };
}

/* ==== PARK-BUSY-END ==== */

/* ---- glue: retune the race from published config ---- */
const RACE_DEFAULTS = {winBase:50, strScale:250, strMin:0.6, strMax:1.6, marginMax:0.6, repeatDays:28,
  repeatDecay:0.6, repeatFloor:0.35, hiddenK:32, minField:3, fullField:4, smallField:0.75, rrBest:8,
  tier400:[400,160], tier500:[500,200], tier800:[800,320]};
function raceTune(s){
  const v = Object.assign({}, RACE_DEFAULTS, s || {});
  const n = (x, d) => (Number.isFinite(Number(x)) ? Number(x) : d);
  RACE_WIN_BASE = n(v.winBase, 50); RACE_STR_SCALE = Math.max(1, n(v.strScale, 250));
  RACE_STR_MIN = n(v.strMin, 0.6); RACE_STR_MAX = Math.max(RACE_STR_MIN, n(v.strMax, 1.6));
  RACE_MARGIN_MAX = n(v.marginMax, 0.6); RACE_REPEAT_DAYS = n(v.repeatDays, 28);
  RACE_REPEAT_DECAY = n(v.repeatDecay, 0.6); RACE_REPEAT_FLOOR = n(v.repeatFloor, 0.35);
  RACE_HIDDEN_K = n(v.hiddenK, 32); RACE_MIN_FIELD = n(v.minField, 3); RACE_FULL_FIELD = n(v.fullField, 4);
  RACE_SMALL_FIELD = n(v.smallField, 0.75); RACE_RR_BEST = n(v.rrBest, 8);
  for(const t of [400, 500, 800]){
    const p = Array.isArray(v["tier"+t]) ? v["tier"+t] : RACE_DEFAULTS["tier"+t];
    RACE_TIERS[t].win = n(p[0], RACE_DEFAULTS["tier"+t][0]);
    RACE_TIERS[t].final = n(p[1], RACE_DEFAULTS["tier"+t][1]);
  }
}
