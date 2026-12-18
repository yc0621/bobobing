import {getLegalActions, resolveRound} from './engine.js';
import {weights} from './weights.js';
import {predictor} from './predictor.js';
import {moveIds, observations, threat} from './features.js';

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

// This second model predicts a distribution of possible actions, not outcomes.
// Only the last 20 revealed pairs and the pre-turn position go into the model.
const [l1,c1,l2,c2,l3,c3] = predictor.map(w => Float32Array.from(w));
function layer(x,w,b,rectify=true) {
  const y=new Float32Array(b.length);
  for(let i=0,k=0;i<b.length;i++){
    let v=b[i];
    for(let j=0;j<x.length;j++) v+=w[k++]*x[j];
    y[i]=rectify ? Math.max(v,0) : v;
  }
  return y;
}
// Compare choices at similar tactical opportunities. A player's last move
// under real pressure is more informative than a long history of safe moves.
function opportunities(state,history,replies) {
  const tally=new Float64Array(replies.length);
  const [human,cpu]=state.players;
  const a=threat(human,cpu), b=threat(cpu,human);
  let mass=0,discount=1,run=0,latest=-1;
  for (let i=history.length-1;i>=0;i--){
    const old=history[i], k=replies.indexOf(old.actions[0]);
    if(k<0 || (state.round===1)!==(old.state.round===1)) continue;
    const [p,q]=old.state.players;
    if(threat(p,q)!==a || threat(q,p)!==b) continue;
    if(latest===-1) latest=k;
    if(latest===k) run++;
    else latest=-2;
    tally[k]+=discount;
    mass+=discount;
    discount*=0.43;
  }
  return {tally,mass,run};
}
function forecast(state,history,replies) {
  const features=observations(state,history);
  const x=layer(features,l1,c1);
  const logits=layer(layer(x,l2,c2),l3,c3,false);
  const weights=replies.map(id=>Math.exp(logits[moveIds.indexOf(id)]));
  const sum=weights.reduce((x,y)=>x+y);
  const learned=weights.map(w=>w/sum);
  // Keep two time scales: the fast histogram (offset 44) follows changes
  // immediately; analogous opportunities may be several turns apart.
  const votes = replies.map(id=>features[44+moveIds.indexOf(id)]);
  const evidence=votes.reduce((x,y)=>x+y);
  const recent=votes.map(w=>w/(evidence||1));
  const agreement=recent.reduce((s,p)=>s+p*p,0);
  const [p,q]=history.at(-1)?.state.players ?? state.players;
  const [human,cpu]=state.players;
  const transfer=threat(q,p)!==threat(cpu,human) ? 0.05 : 1;
  const habit=Math.max(0,(agreement-0.55)/0.45)*Math.min(1,Math.max(0,(evidence-.46)*2.65))*transfer;
  const {tally,mass,run}=opportunities(state,history,replies);
  const weight=mass>0 ? 0.15+0.55*(1-Math.exp(-Math.max(0,run-1)*0.63)) : 0;
  const prob=learned.map((p,i)=>
    (1-weight)*(p*(1-0.69*habit)+recent[i]*0.69*habit)+weight*tally[i]/(mass||1));
  const concentration=prob.reduce((s,p)=>s+p*p,0);
  return {prob,habit,confidence:Math.min(0.97,0.30+0.22*evidence+0.45*concentration+0.30*habit)};
}

// Approximate simultaneous mixed strategies via regret matching+. The opponent
// is free to counter our mix, except for a fraction based on past observations.
function solve(payoffs, prob, confidence) {
  const n = payoffs.length, m = prob.length;
  const row = new Float64Array(n).fill(1/n), col = new Float64Array(m).fill(1/m);
  const regret = new Float64Array(n), counter = new Float64Array(m);
  const gain = new Float64Array(n), cost = new Float64Array(m);
  const policy = new Float64Array(n), iterations=40;
  for (let t = 1; t <= iterations; t++) {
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
  return policy.map(v => 2*v/(iterations*(iterations+1)));
}

function boardKey(me,them) {
  const x=packed(me), y=packed(them);
  return x<0 || y<0 ? null : x*33554432+y;
}
function repeatedPositions(state,history) {
  const visits = new Map();
  for (let i=1;i<state.round && i<=history.length;i++) {
    const [them,me]=history.at(-i).state.players;
    const k=boardKey(me,them);
    if (k!==null) visits.set(k,1+(visits.get(k)||0));
  }
  return visits;
}

export function advancedPolicy(state, memory = []) {
  const [them,me] = state.players;
  const history = memory.slice(-20);
  const moves = getLegalActions(me).filter(id => id !== 'pain' || me.hpUnits > 1);
  const replies = getLegalActions(them);
  const {prob,habit,confidence} = forecast(state,history,replies);
  const visits = repeatedPositions(state,history);
  const payoffs = moves.map(id => replies.map(reply => {
    const r = resolveRound(state,[reply,id]);
    if (r.winner !== null) return r.winner === 'draw' ? 0.5 : r.winner;
    const [a,b] = r.state.players;
    // A small premium for new options and diminishing value for getting
    // stuck in cycles. Neither depends on any particular move or sequence.
    const count = visits.get(boardKey(b,a))||0;
    const repeat = Math.min(0.48,0.013*Math.max(0,count-1)**1.75);
    const option = 0.012*Math.max(0,b.biscuits-me.biscuits)/(1+me.biscuits*0.32);
    return positionValue(b,a) + option - repeat;
  }));
  const mix = solve(payoffs,prob,confidence);
  const temperature=0.030+0.018*habit;
  const explore=0.18+0.29*habit;
  const flexible = payoffs.map(row => Math.exp(row.reduce((v,x,j) => v + x*prob[j],0)/temperature));
  const sum = flexible.reduce((x,y) => x+y,0);
  return moves.map((id,i) => [id, (1-explore)*mix[i] + explore*flexible[i]/sum]);
}

export function chooseAdvancedAction(state, history = [], rng = Math.random) {
  const policy = advancedPolicy(state, history);
  let draw = rng();
  for (const [id,p] of policy) if ((draw -= p) < 0) return id;
  return policy.at(-1)[0];
}
