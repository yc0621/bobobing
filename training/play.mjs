// Deterministic rollouts. This worker sees only the game rules and synthetic play.
import {createMatch, resolveRound, getLegalActions} from '../dist/engine.js';
import {chooseAIAction} from '../dist/ai.js';

const [stage, n, start] = process.argv.slice(2).map(Number);
const strategy = stage ? (await import('./v1/advanced.js')).chooseAdvancedAction : chooseAIAction;
let seed = start;
function random() {
  seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
  return seed / 4294967296;
}
const integer = max => Math.floor(max * random());
const tactics = [
  {knife:3, gun:5, dual:12, blast:12, cake:3, pain:3, boast:2},
  {hole:10, cake:6, guard:2, lightning:4, dual:5, blast:6},
  {boast:4, bmed:3, pain:3, cake:4, lightning:7, blast:6},
  {hole:5, knife:1, cake:4, dual:3, blast:3, lightning:3},
  {}
];

function decide(view, past, policy) {
  const p = view.players[1];
  // Exploration is symmetric. Also sample unfamiliar opponents and the original bot.
  if (random() >= (stage ? 0.065 : 0.1)) {
    if (policy === -1) return strategy(view, past, random);
    if (policy === -2) return chooseAIAction(view, past, random);
  } else policy = 4;
  const legal = getLegalActions(p).filter(a => a !== 'pain' || p.hpUnits > 1);
  const weights = legal.map(id => tactics[policy][id] ?? 1);
  let pick = random() * weights.reduce((a,b) => a+b);
  return legal.find((_,i) => (pick -= weights[i]) < 0) ?? 'cake';
}
const record = p => [p.hpUnits, p.biscuits, p.inventory.gun, p.inventory.dual, p.inventory.blast];
const outcomes = new Map();
let turns = 0, unfinished = 0, selfPlay = 0;
for (let game = 0; game < n; game++) {
  let state = createMatch();
  // Broaden coverage to rare late games. Resource limits here apply only to starting samples.
  if (random() < 0.42) for (const p of state.players) {
    p.hpUnits = 1 + integer(8);
    p.biscuits = integer(8);
    for (const id in p.inventory) if (random() < 0.14) p.inventory[id] = random() < 0.93 ? 1 : 2;
  }
  const opp = random() < 0.70 ? -1 : (stage && random() < 0.5 ? -2 : integer(tactics.length));
  if (opp === -1) selfPlay++;
  const hist = [[], []], path = [];
  let target = 0.5;
  for (let t = 0; t < 70; t++) {
    const [a,b] = state.players;
    const flipped = {round:state.round, players:[b,a]};
    const x = decide(flipped, hist[0], opp);
    const y = decide(state, hist[1], -1);
    const result = resolveRound(state, [x,y]);
    const key = [...record(b), ...record(a)].join(',');
    path.push(key);
    hist[0].push({state:flipped, actions:[y,x]});
    hist[1].push({state, actions:[x,y]});
    for (const h of hist) if (h.length > 20) h.shift();
    state = result.state;
    if (result.winner !== null) {
      target = result.winner === 'draw' ? 0.5 : result.winner;
      break;
    }
    if (t === 69) unfinished++;
  }
  turns += path.length;
  for (const key of path) {
    const entry = outcomes.get(key) ?? [0,0];
    entry[0]++; entry[1] += target;
    outcomes.set(key, entry);
  }
}
console.log(JSON.stringify({turns,unfinished,selfPlay,stats:[...outcomes]}));
