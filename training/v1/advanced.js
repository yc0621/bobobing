import {getLegalActions, resolveRound} from '../../dist/engine.js';
import {weights} from './weights.js';

// The net estimates the outcome of a position, not the next move. Only synthetic
// games are used for training. Each hidden layer is a row-major ReLU transform.
const [w1,b1,w2,b2,w3,b3] = weights.map(w => Float32Array.from(w));
const features = new Float64Array(10), hidden = new Float64Array(64);
function encode(p, i) {
  const {gun,dual,blast} = p.inventory;
  features[i] = p.hpUnits / (4 + p.hpUnits);
  features[i+1] = p.biscuits / (3 + p.biscuits);
  features[i+2] = gun / (1 + gun);
  features[i+3] = dual / (1 + dual);
  features[i+4] = blast / (1 + blast);
}
function estimate(mine, theirs) {
  encode(mine,0);
  encode(theirs,5);
  for (let i = 0, k = 0; i < 64; i++) {
    let x = b1[i];
    for (let j = 0; j < 10; j++) x += features[j] * w1[k++];
    hidden[i] = Math.max(0,x);
  }
  let output = b3[0];
  for (let i = 0, k = 0; i < 32; i++) {
    let x = b2[i];
    for (let j = 0; j < 64; j++) x += hidden[j] * w2[k++];
    output += Math.max(0,x) * w3[i];
  }
  return 1 / (1 + Math.exp(-output));
}

// Five 5-bit fields per side. Large positions simply bypass the cache.
// There is no cap on health, biscuits or stock in the game.
function packed(p) {
  const {hpUnits:h,biscuits:b,inventory:{gun:g,dual:d,blast:r}} = p;
  if (Math.max(h,b,g,d,r) >= 32) return -1;
  return h | b << 5 | g << 10 | d << 15 | r << 20;
}
const values = new Map();
export function positionValue(mine, theirs) {
  const a = packed(mine), b = packed(theirs);
  const key = a < 0 || b < 0 ? null : Math.min(a,b) * 33554432 + Math.max(a,b);
  if (key !== null) {
    if (a === b) return 0.5;
    const cached = values.get(key);
    if (cached !== undefined) return a < b ? cached : 1 - cached;
  }
  // Average both seat assignments to enforce exact zero-sum symmetry.
  const v = (1 + estimate(mine,theirs) - estimate(theirs,mine)) / 2;
  if (key !== null) {
    if (values.size >= 16384) values.clear();
    values.set(key, a < b ? v : 1 - v);
  }
  return v;
}

const priors = {cake:2, pain:1, boast:0.8, knife:1.3, gun:1.4, dual:3, blast:3.6,
                guard:0.5, hole:2.3, med:0.55, bmed:0.8, lightning:1.8};
const dangerous = p => p.biscuits >= 2 || p.inventory.dual || p.inventory.blast ? 1 : 0;
const captured = ([a,b]) => b === 'hole' && (a === 'dual' || a === 'blast' || a === 'gun');

// Describe how a move was set up. Round numbers prevent transitions across duels.
function situation(round, history, i) {
  const last = history[i-1]?.actions;
  if (round === 1 || !last) return 'opening';
  if (captured(last)) return 'lost';
  if (captured([last[1],last[0]])) return 'caught';
  const older = history[i-2]?.actions;
  if (round > 2 && older && captured([older[1],older[0]]) && last[0] !== older[1]) return 'held';
  return last.join('/');
}
function forecast(state, history, replies) {
  const [them,me] = state.players;
  const weights = replies.map(id => {
    let w = priors[id];
    if (them.inventory[id]) w *= 1.6;
    if (id === 'hole') w *= me.biscuits >= 4 ? 0.55 : dangerous(me) ? 1.65 : 1;
    if (id === 'lightning' && dangerous(me)) w *= 0.8;
    if (id === 'pain' && them.hpUnits <= 1) w = 0;
    return w;
  });
  const context = situation(state.round,history,history.length);
  let evidence = 0;
  for (let i = history.length-1; i >= 0; i--) {
    const {state:old,actions} = history[i];
    const index = replies.indexOf(actions[0]);
    if (index < 0) continue;
    const [a,b] = old.players;
    let w = 0.42;
    if (dangerous(them) === dangerous(a)) w += 0.45;
    if (dangerous(me) === dangerous(b)) w += 0.65;
    if ((me.biscuits >= 4) === (b.biscuits >= 4)) w += 0.35;
    if (context === situation(old.round,history,i)) w += 4;
    w *= 0.88 ** (history.length-1-i);
    weights[index] += w;
    evidence += w;
  }
  const total = weights.reduce((x,y) => x+y,0);
  return {prob:weights.map(x => x/total), evidence};
}

// A safe draw is too attractive to two conservative players. After several
// quiet rounds, spend some of the policy on building a credible threat, or
// using it. This changes the odds, not the set of permitted plays.
function initiative(state, history, moves) {
  const me = state.players[1];
  let quiet = 0, holes = 0, defensive = 0;
  for (let i = 1; i <= Math.min(6, history.length, state.round-1); i++) {
    const turn = history.at(-i);
    const [a] = turn.actions;
    // A capture changes the threat, even if neither health bar moved.
    if (turn.state.players.some((p,k) => ['dual','blast','gun'].some(
      id => p.inventory[id] !== state.players[k].inventory[id]))) break;
    if (a === 'hole') holes++;
    if (a === 'hole' || a === 'guard') defensive++;
    if (i === quiet+1 && turn.state.players.every((p,k) =>
      p.hpUnits === state.players[k].hpUnits && p.biscuits === state.players[k].biscuits)) quiet++;
    if (turn.state.round === 1) break;
  }
  const pressure = Math.max(0, Math.min(0.97,(defensive-2)*0.31), (quiet-1)*0.17);
  const active = moves.map(id => {
    if (me.biscuits >= 4) {
      if (id === 'lightning') return holes*holes;
      if (id === 'blast') return Math.max(1,6-holes);
    } else {
      if (id === 'cake') return 6;
      if (id === 'pain' && me.hpUnits > 2 && me.biscuits < 3) return 3;
      if (id === 'blast' && holes < 2) return 5;
    }
    return 0;
  });
  const sum = active.reduce((x,y) => x+y,0);
  return {pressure,active:active.map(w => w/sum)};
}

// Approximate simultaneous mixed strategies via regret matching+. The opponent
// is free to counter our mix, except for a fraction based on past observations.
function solve(payoffs, prob, confidence) {
  const n = payoffs.length, m = prob.length;
  const row = new Float64Array(n).fill(1/n), col = new Float64Array(m).fill(1/m);
  const regret = new Float64Array(n), counter = new Float64Array(m);
  const gain = new Float64Array(n), cost = new Float64Array(m);
  const policy = new Float64Array(n);
  for (let t = 1; t <= 40; t++) {
    cost.fill(0);
    let value = 0, against = 0;
    for (let i = 0; i < n; i++) {
      let x = 0;
      for (let j = 0; j < m; j++) {
        const v = payoffs[i][j];
        x += v * ((1-confidence)*col[j] + confidence*prob[j]);
        cost[j] += row[i]*v;
      }
      gain[i] = x;
      value += row[i]*x;
      policy[i] += row[i]*t;
    }
    for (let j = 0; j < m; j++) against += cost[j]*col[j];
    let sum = 0, other = 0;
    for (let i = 0; i < n; i++) sum += regret[i] = Math.max(0, regret[i]+gain[i]-value);
    for (let j = 0; j < m; j++) other += counter[j] = Math.max(0, counter[j]+against-cost[j]);
    if (sum > 1e-10) for (let i = 0; i < n; i++) row[i] = regret[i]/sum;
    if (other > 1e-10) for (let j = 0; j < m; j++) col[j] = counter[j]/other;
  }
  return policy.map(v => v/820);
}

export function advancedPolicy(state, memory = []) {
  const [them,me] = state.players;
  const history = memory.slice(-20);
  const moves = getLegalActions(me).filter(id => id !== 'pain' || me.hpUnits > 1);
  const replies = getLegalActions(them);
  const {prob,evidence} = forecast(state,history,replies);
  // Prefer building resources when there is no credible finishing move.
  const safe = !dangerous(them) && me.hpUnits > (them.biscuits || them.inventory.gun ? 2 : 1);
  const payoffs = moves.map(id => replies.map(reply => {
    const r = resolveRound(state,[reply,id]);
    if (r.winner !== null) return r.winner === 'draw' ? 0.5 : r.winner;
    const [a,b] = r.state.players;
    const tempo = safe && b.biscuits > me.biscuits && me.biscuits < 4 ? 0.045 : 0;
    return positionValue(b,a) + tempo;
  }));
  const confidence = 0.21 + 0.48 * evidence/(evidence+10);
  const mix = solve(payoffs,prob,confidence);
  // Keep some variety among moves with similar predicted returns.
  const flexible = payoffs.map(row => Math.exp(row.reduce((v,x,j) => v + x*prob[j],0)/0.05));
  const sum = flexible.reduce((x,y) => x+y,0);
  const {pressure,active} = initiative(state,history,moves);
  return moves.map((id,i) => [id,
    (1-pressure)*(0.74*mix[i] + 0.26*flexible[i]/sum) + pressure*active[i]]);
}

export function chooseAdvancedAction(state, history = [], rng = Math.random) {
  const policy = advancedPolicy(state, history);
  let draw = rng();
  for (const [id,p] of policy) if ((draw -= p) < 0) return id;
  return policy.at(-1)[0];
}
