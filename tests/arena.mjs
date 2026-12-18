// Reproducible offline evaluation. The cap applies only here, never in the game.
import {parseArgs} from 'node:util';
import {createMatch, getLegalActions, resolveRound} from '../dist/engine.js';
import {chooseAIAction} from '../dist/ai.js';

const {values: args} = parseArgs({options: {
  cpu: {type:'string'}, against: {type:'string'}, games: {type:'string'},
  cap: {type:'string'}, seed: {type:'string'}, suite: {type:'boolean'},
  carry: {type:'boolean'}, help: {type:'boolean'},
}});
if (args.help) {
  console.log(`node tests/arena.mjs [--games 10000] [--seed 20261217] [--cap 120] [--carry]
  [--cpu advanced|v1|normal|both] [--against normal|advanced|v1|delay|rush|hoard|camp|random]
  --suite   Both AIs against all five scripts (default 500 games per pairing).
  --carry   Keep the last 20 rounds across games. Default is fresh memory.
Results are one JSON line per pairing. Wins use all games as denominator.
rounds includes capped matches. Decision timing is local Node time in milliseconds.
Behavior counts are conditional on opportunities, which vary by opponent.`);
  process.exit(0);
}

const games = Number(args.games ?? (args.suite ? 500 : 10000));
const cap = Number(args.cap ?? 120);
const seed = Number(args.seed ?? 20261217);
if (![games,cap].every(x => Number.isSafeInteger(x) && x > 0) ||
    !Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) {
  throw new Error('Expected positive --games and --cap, and unsigned 32-bit --seed');
}
if (args.suite && args.against) throw new Error('Use --suite or --against, not both');

// Independent streams for each seat and game. Reuse the same seeds when comparing
// policies so a longer game never shifts the random draws for the next match.
function random(seed) {
  return () => {
    let x = seed = (seed + 0x9e3779b9) >>> 0;
    x = Math.imul(x ^ (x >>> 16), 0x21f0aaad);
    x = Math.imul(x ^ (x >>> 15), 0x735a2d97);
    return ((x ^ (x >>> 15)) >>> 0) / 2 ** 32;
  };
}

const big = id => id === 'dual' || id === 'blast';
const threatening = p => p.biscuits >= 2 || p.inventory.dual || p.inventory.blast;
const previous = (s,h,n=1) => s.round > n ? h.at(-n).actions : [];
const scripts = {
  // Catch a big attack, bait a black hole with a biscuit, then fire the saved move.
  // Also try to catch a shot the turn after losing one to a black hole.
  delay(s,h,rng) {
    const [them,me] = s.players;
    const [last,mine] = previous(s,h), [older,then] = previous(s,h,2);
    if (mine === 'hole' && big(last)) return 'cake';
    if (then === 'hole' && big(older)) return older;
    if (last === 'hole' && big(mine)) return 'hole';
    if (me.biscuits >= 4 && last === 'hole') return 'lightning';
    if (threatening(them) && rng() < (them.biscuits >= 4 ? 0.25 : 0.7)) return 'hole';
    if (me.biscuits >= 3 || me.inventory.blast) return 'blast';
    if (threatening(me)) return 'dual';
    return 'cake';
  },
  rush({players:[them,me]},h,rng) {
    if (them.hpUnits === 1) return 'knife';
    if (me.biscuits >= 2) return 'dual';
    if (me.biscuits && them.hpUnits <= 2) return 'gun';
    return me.hpUnits > 1 && rng() < 0.65 ? 'pain' : 'knife';
  },
  hoard(s,h,rng) {
    const me = s.players[1];
    if (me.biscuits >= 4) return previous(s,h)[0] === 'hole' ? 'lightning' : 'blast';
    if (me.biscuits >= 3) return 'cake';
    if (rng() < 0.25) return 'boast';
    return me.hpUnits > 2 && rng() < 0.5 ? 'pain' : 'cake';
  },
  camp: () => 'hole',
  random(s,h,rng) {
    const legal = getLegalActions(s.players[1]);
    return legal[Math.floor(rng() * legal.length)];
  },
};

function observer(decide) {
  const memory = [], ms = [];
  let holes = 0;
  const behavior = {
    playAfterCatch: {dual:[0,0], blast:[0,0]},
    holeAfterLoss: {dual:[0,0], blast:[0,0]},
    // Opponent caught our big shot, then used cake against our hole, then fired it.
    killedByDelayedShot: [0,0],
  };
  function tally(pair, hit) {
    pair[0] += Number(hit);
    pair[1]++;
  }
  return {
    choose(s, rng) {
      if (s.round === 1 && !args.carry) memory.length = 0;
      const start = performance.now();
      const move = decide(s,memory,rng);
      ms.push(performance.now() - start);
      if (!getLegalActions(s.players[1]).includes(move)) {
        throw new Error('Illegal move ' + move + ' on ' + JSON.stringify(s));
      }
      return move;
    },
    record(state, their, own, lost) {
      const [last,mine] = previous(state,memory), [older,then] = previous(state,memory,2);
      if (own === 'hole') holes++;
      if (mine === 'hole' && big(last)) tally(behavior.playAfterCatch[last],own === last);
      if (last === 'hole' && big(mine)) tally(behavior.holeAfterLoss[mine],own === 'hole');
      if (older === 'hole' && big(then) && last === 'cake' && mine === 'hole' && their === then) {
        tally(behavior.killedByDelayedShot,lost);
      }
      memory.push({state,actions:[their,own]});
      if (memory.length > 20) memory.shift();
    },
    summary() {
      const rate = ([hits,total]) => ({hits,total,pct:total ? rounded(100*hits/total) : null});
      const split = ({dual,blast}) => ({
        dual:rate(dual), blast:rate(blast), both:rate([dual[0]+blast[0],dual[1]+blast[1]]),
      });
      return {
        decisionMs:summary(ms), holePct:rounded(100*holes/ms.length),
        playAfterCatch:split(behavior.playAfterCatch), holeAfterLoss:split(behavior.holeAfterLoss),
        killedByDelayedShot:rate(behavior.killedByDelayedShot),
      };
    },
  };
}

const rounded = x => Number(x.toFixed(4));
function summary(samples) {
  samples.sort((a,b) => a-b);
  return {
    mean:rounded(samples.reduce((a,b) => a+b,0)/samples.length),
    p95:rounded(samples[Math.ceil(samples.length*0.95)-1]),
    max:rounded(samples.at(-1)),
  };
}

function play(cpu,against) {
  const a = observer(policies[cpu]), b = observer(policies[against]);
  const rounds = [];
  let wins = 0, losses = 0, draws = 0, unfinished = 0;
  for (let g = 0; g < games; g++) {
    const rngA = random(seed + g*2), rngB = random(seed + g*2 + 1);
    let s = createMatch(), winner = null;
    while (s.round <= cap && winner === null) {
      // Both choose from the same pre-turn board, with themselves at index 1.
      const flip = {round:s.round,players:[s.players[1],s.players[0]]};
      const first = a.choose(s,rngA), second = b.choose(flip,rngB);
      const result = resolveRound(s,[second,first]);
      winner = result.winner;
      a.record(s,second,first,winner === 0);
      b.record(flip,first,second,winner === 1);
      s = result.state;
    }
    rounds.push(s.round - 1);
    if (winner === 1) wins++;
    else if (winner === 0) losses++;
    else if (winner === 'draw') draws++;
    else unfinished++;
  }
  return {
    cpu,against,games,seed,cap,carry:!!args.carry,wins,losses,draws,unfinished,
    winPct:rounded(100*wins/games),rounds:summary(rounds),
    cpuStats:a.summary(),opponentStats:b.summary(),
  };
}

const cpu = args.cpu ?? (args.suite ? 'both' : 'advanced');
if (!['normal','advanced','v1','both'].includes(cpu)) throw new Error('Invalid --cpu');
const selected = cpu === 'both' ? ['normal','advanced'] : [cpu];
const opponents = args.suite ? Object.keys(scripts) : [args.against ?? 'normal'];
const policies = {normal:chooseAIAction, ...scripts};
if (selected.includes('v1') || opponents.includes('v1')) {
  policies.v1 = (await import('../training/v1/advanced.js')).chooseAdvancedAction;
}
if (selected.includes('advanced') || opponents.includes('advanced')) {
  policies.advanced = (await import('../dist/advanced.js')).chooseAdvancedAction;
}
for (const name of opponents) {
  if (!Object.hasOwn(policies,name)) throw new Error('Invalid --against');
  for (const level of selected) console.log(JSON.stringify(play(level,name)));
}
