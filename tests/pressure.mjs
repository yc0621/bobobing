// Evaluation only. No training imports this file. All decisions use pre-turn state.
import {parseArgs} from 'node:util';
import {pathToFileURL} from 'node:url';
import {createMatch, getLegalActions, resolveRound} from '../dist/engine.js';

const scenarios = ['ladder', 'bank4', 'bank6', 'bank8', 'feint', 'switch'];
const cap = 120;
const round = x => Number(x.toFixed(3));
const pct = (x,n) => n ? round(100*x/n) : null;
const defensive = id => id === 'hole' || id === 'guard';
const power = p => p.inventory.blast || p.biscuits >= 3 ? 6 :
  p.inventory.dual || p.biscuits >= 2 ? 4 : p.inventory.gun || p.biscuits ? 2 : 1;

// Separate draws per game and side. Different game lengths cannot shift the next seed.
function rng(seed) {
  return () => {
    let n = seed = (seed + 0x9e3779b9) >>> 0;
    n = Math.imul(n ^ (n >>> 16), 0x21f0aaad);
    n = Math.imul(n ^ (n >>> 15), 0x735a2d97);
    return ((n ^ (n >>> 15)) >>> 0) / 4294967296;
  };
}

// Keep pressing the free +1 button until reaching the intended reserve. A lethal
// threat can interrupt that plan. Once committed, spend the reserve to finish.
// The feint is a shorter build, with an unpredictable turn to fire.
function challenger(style, random) {
  const target = style === 'feint' ? 2 + Math.floor(3 * random()) : Number(style.at(-1));
  let committed = false;
  return (state, memory) => {
    const [me,them] = state.players;
    const recent = state.round === 1 ? [] : memory.slice(-Math.min(6, state.round-1));
    const last = recent.at(-1)?.actions[1];
    const risk = power(them) >= me.hpUnits;
    const b = me.biscuits;
    const shot = power(me);
    if (b >= target || me.inventory.blast || me.inventory.dual) committed = true;
    if (!committed && !risk && !(them.hpUnits <= 2 && shot >= them.hpUnits)) return 'cake';

    // Keep the opponent's past reactions to a credible lightning threat separate.
    const similar = recent.filter(t => (t.state.players[0].biscuits >= 4) === (b >= 4));
    const holes = similar.filter(t => t.actions[1] === 'hole').length;
    const holeOdds = (holes + (b >= 4 ? 0.5 : 1.6)) / (similar.length + 3);
    if (b >= 4 && random() < holeOdds * (risk ? 0.65 : 1)) return 'lightning';
    if (risk && them.biscuits < 4 && random() <
      (shot < power(them) ? 0.82 : shot === power(them) ? 0.52 : 0.15)) return 'hole';
    if (b < 4 && !risk && last === 'hole' && random() < holeOdds) return 'cake';
    if (shot === 6) return 'blast';
    if (shot === 4 && (risk || last !== 'guard' || random() < 0.5)) return 'dual';
    if (them.hpUnits === 1) return 'knife';
    if (shot === 2 && them.hpUnits <= 2) return 'gun';
    if (risk && shot < 4 && random() < 0.55) return them.biscuits >= 4 ? 'guard' : 'hole';
    return 'cake';
  };
}

function evaluate(choose, scenario, lead, games, seed) {
  const probe = scenario === 'ladder';
  const counters = Array.from({length:6}, () => ({exposed:0, defended:0}));
  const switched = Array.from({length:6}, () => ({games:0, wins:0}));
  const memory = [];
  let wins=0, draws=0, unfinished=0, turns=0, repeated=0, passive=0, free=0;
  let reached=0, lead4=0, peak=0;
  for (let i=0; i<games; i++) {
    // Three consecutive games against a builder, then three against a trap.
    const phase = i%6;
    const style = scenario === 'switch' ? (phase<3 ? 'bank6' : 'feint') : scenario;
    if (scenario !== 'switch') memory.length = 0;
    const cpuRandom = rng(seed+i*2);
    const play = probe ? () => 'cake' : challenger(style,rng(seed+i*2+1));
    let state = createMatch(), winner=null, streak=0, longest=0, gap=lead;
    state.players[0].biscuits = lead;
    while (winner === null && state.round <= (probe ? 8-lead : cap)) {
      const cpu = choose(state,memory,cpuRandom);
      const human = play(state,memory);
      if (!getLegalActions(state.players[1]).includes(cpu) ||
          !getLegalActions(state.players[0]).includes(human)) throw Error('Invalid simulated move');
      const actions = [human,cpu];
      const result = resolveRound(state,actions);
      const b = state.players[0].biscuits;
      // Only count concessions against +1 after the player can already fire dual.
      if (human === 'cake' && b >= 2) {
        free++;
        passive += Number(defensive(cpu));
        if (probe) {
          counters[b-2].exposed++;
          counters[b-2].defended += Number(defensive(cpu));
        }
        streak = defensive(cpu) ? streak+1 : 0;
      } else streak = 0;
      longest = Math.max(longest,streak);
      memory.push({state,actions});
      if (memory.length > 20) memory.shift();
      state = result.state;
      winner = result.winner;
      turns++;
      if (winner === null) gap = Math.max(gap,state.players[0].biscuits-state.players[1].biscuits);
    }
    peak += gap;
    repeated += Number(longest>=3);
    if (probe && winner === null) {
      reached++;
      lead4 += Number(state.players[1].biscuits <= 4);
    }
    if (winner === 1) wins++;
    if (winner === 'draw') draws++;
    if (winner === null && !probe) unfinished++;
    switched[phase].games++;
    switched[phase].wins += Number(winner===1);
  }
  const metrics = {defendPct:pct(passive,free), triplePct:pct(repeated,games), peakGap:round(peak/games)};
  if (probe) return {...metrics, reach8Pct:pct(reached,games), reach8Lead4Pct:pct(lead4,games),
    exposed2to7:counters.map(c=>c.exposed), defend2to7Pct:counters.map(c=>pct(c.defended,c.exposed))};
  const row = {wins,winPct:pct(wins,games),draws,unfinished,meanTurns:round(turns/games),...metrics};
  if (scenario==='switch') row.phaseWinPct=switched.map(p=>pct(p.wins,p.games));
  return row;
}

async function main() {
  const {values:args,positionals} = parseArgs({allowPositionals:true,options:{
    ai:{type:'string',multiple:true}, games:{type:'string'}, seed:{type:'string'},
    case:{type:'string'}, lead:{type:'string'}, help:{type:'boolean'},
  }});
  if (args.help) return console.log(`node tests/pressure.mjs [--ai ./dist/advanced.js] [--games 500] [--seed 39071]
  [--case ladder|bank4|bank6|bank8|feint|switch] [--lead 0|2]
Repeat --ai for a paired comparison. Lead is the player's initial biscuits vs 0, no warmup.
ladder = force +1 every turn until 8 or death; reach8Lead4Pct counts surviving at 8 vs <=4.
bankN = save to N, react to lethal threats. feint = attack at a secret 2/3/4 target.
switch = keep 20 moves across games, repeating [bank6 x3, feint x3]; phaseWinPct in that order.
All win rates are for the computer. Unfinished means no result in 120 rounds, counted in denominator.
defendPct = computer guard/hole share on +1 turns with player already at 2+ biscuits.
triplePct = games with 3+ consecutive such concessions. peakGap = mean max nonterminal
player biscuit lead, counting starting position. All percentages use 0-100 units.`);
  const games = Number(args.games ?? 500), seed = Number(args.seed ?? 39071);
  if (!Number.isSafeInteger(games) || games<1 || !Number.isInteger(seed) || seed<0 || seed>0xffffffff ||
    (args.case !== undefined && !scenarios.includes(args.case)) ||
    (args.lead !== undefined && !['0','2'].includes(args.lead))) throw Error('Invalid arguments, use --help');
  const paths = [...(args.ai ?? []),...positionals];
  if (!paths.length) paths.push('./dist/advanced.js');
  for (const ai of paths) {
    const {chooseAdvancedAction} = await import(pathToFileURL(ai));
    for (const lead of args.lead ? [Number(args.lead)] : [0,2]) {
      for (const scenario of args.case ? [args.case] : scenarios) {
        const result = evaluate(chooseAdvancedAction,scenario,lead,games,seed);
        console.log(JSON.stringify({ai,scenario,lead,games,seed,...result}));
      }
    }
  }
}

if (import.meta.main && !process.env.NODE_TEST_CONTEXT) await main();
