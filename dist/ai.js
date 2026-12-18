import {getLegalActions, resolveRound} from './engine.js';

// Baseline tendencies leave room for bluffs even before any play is observed.
const prior = {
  cake: 1.6, pain: 0.8, boast: 1.1, knife: 1.55, gun: 1.65, dual: 1.7,
  blast: 1.8, lightning: 0.8, guard: 0.8, hole: 1.75, med: 0.55, bmed: 0.85,
};
const normal = new Set(['knife', 'gun', 'dual', 'blast']);

function predict(state, history) {
  const [human, cpu] = state.players;
  const legal = getLegalActions(human);
  const counts = new Map();
  for (const id of legal) {
    let weight = prior[id];
    if (human.hpUnits <= 2 && (id === 'med' || id === 'bmed')) weight *= 1.7;
    if (human.hpUnits === 1 && id === 'pain') weight *= 0.01;
    if (human.inventory[id]) weight *= 1.6;
    if (cpu.biscuits >= 4 && id === 'hole') weight *= 0.45;
    if (cpu.hpUnits <= 2 && normal.has(id)) weight *= 1.5;
    counts.set(id, weight);
  }

  // Count only past decisions. Upweight similar situations and transitions,
  // including repeated moves and the reaction after a weapon was absorbed.
  const previous = state.round === 1 ? null : history.at(-1)?.actions;
  for (let i = history.length - 1; i >= Math.max(0, history.length - 20); i--) {
    const {actions, state: before} = history[i];
    const id = actions[0];
    if (!counts.has(id)) continue;
    const [pastHuman, pastCpu] = before.players;
    let similarity = 1;
    if (Math.min(pastHuman.biscuits, 4) === Math.min(human.biscuits, 4)) similarity += 0.75;
    if (human.hpUnits <= 2 && pastHuman.hpUnits <= 2) similarity += 0.8;
    if ((cpu.biscuits >= 4) === (pastCpu.biscuits >= 4)) similarity += 0.4;
    if (previous && i > 0 && before.round > 1) {
      const last = history[i - 1].actions;
      if (last[0] === previous[0]) similarity += 0.65;
      if (last[1] === previous[1]) similarity += 0.6;
      if (previous[1] === 'hole' && last[1] === 'hole' && normal.has(previous[0]) && normal.has(last[0])) similarity += 1;
    }
    counts.set(id, counts.get(id) + similarity * 0.87 ** (history.length - 1 - i));
  }
  const total = [...counts.values()].reduce((a,b) => a+b, 0);
  return Array.from(counts, ([id, count]) => [id, count / total]);
}

// A spare heart matters more when close to elimination. Spare biscuits beyond
// four are less urgent, since all actions are already available.
function value(player) {
  const {hpUnits: hp, biscuits: b, inventory: stock} = player;
  const health = 1.1 * Math.min(hp, 4) + 0.47 * Math.max(0, hp - 4);
  const resources = 0.72 * Math.min(b, 4) + 0.12 * Math.max(0, b - 4);
  return health + resources + 0.6 * (stock.gun + 2 * stock.dual + 3 * stock.blast);
}

function payoff(state, before, human, cpu) {
  const result = resolveRound(state, [human, cpu]);
  if (result.winner !== null) return result.winner === 1 ? 7 : result.winner === 0 ? -8 : 0;
  const [enemy, self] = result.state.players;
  let score = value(self) - value(enemy) - before;
  if (self.inventory.blast || self.biscuits >= 3) score += 0.3;
  if (enemy.inventory.blast || enemy.biscuits >= 3) score -= 0.3;
  // Encourage finishing a duel rather than indefinitely collecting resources.
  if (enemy.hpUnits < state.players[0].hpUnits && normal.has(cpu)) score += 0.6;
  return score;
}

/** Commit before enabling human input. No current human choice is accepted. */
export function chooseAIAction(state, history = [], rng = Math.random) {
  const [human, cpu] = state.players;
  const predicted = predict(state, history);
  const before = value(cpu) - value(human);
  const riskOfHole = predicted.find(([id]) => id === 'hole')[1];
  const run = history.slice(-6);
  const entrenched = run.length === 6 && run.every(turn => turn.actions[0] === 'hole');
  const camping = entrenched ? 1 : Math.max(0, Math.min(1, (riskOfHole - 0.3) * 2.5));
  const scores = [];
  for (const id of getLegalActions(cpu)) {
    if (id === 'pain' && cpu.hpUnits <= 1) continue;
    let utility = 0;
    for (const [choice, weight] of predicted) utility += weight * payoff(state, before, choice, id);
    if (cpu.inventory[id]) utility += 0.4;
    if (id === 'hole') {
      utility -= human.biscuits >= 4 ? 1.75 : human.biscuits > 0 ? 0.55 : 1.1;
      utility -= 1.4 * camping;
    }
    // An opponent repeatedly using black holes calls for saving up for lightning.
    if (cpu.biscuits < 4) {
      if (id === 'cake') utility += 3.4 * camping;
      if (id === 'pain' && cpu.hpUnits > 2) utility += 2.2 * camping;
    } else if (id === 'lightning') utility += 2.5 * camping;
    if (entrenched && (id === 'cake' && cpu.biscuits < 4 || id === 'lightning')) utility += 3;
    if (cpu.hpUnits <= 2 && (id === 'med' || id === 'bmed')) utility += 1.4;
    if (normal.has(id) && cpu.hpUnits > 1) utility += 0.3;
    // Repetition is occasionally right, but endless mutual defence is dull.
    const repetition = id === 'hole' || id === 'guard' ? 1.2 : 0.45;
    for (let i = 1; i <= 3 && i < state.round; i++) {
      if (history.at(-i)?.actions[1] !== id) break;
      utility -= repetition;
    }
    scores.push([id, prior[id] * Math.exp(utility / 1.25)]);
  }
  let draw = rng() * scores.reduce((sum, [,weight]) => sum + weight, 0);
  for (const [id, weight] of scores) {
    draw -= weight;
    if (draw < 0) return id;
  }
  return scores.at(-1)[0];
}
