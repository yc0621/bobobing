import test from 'node:test';
import assert from 'node:assert/strict';
import {createMatch, getLegalActions, resolveRound} from '../dist/engine.js';
import {chooseAIAction} from '../dist/ai.js';

const random = seed => () =>
  ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);

// Sweep quantiles to make assertions about probabilities without flaky tests.
function distribution(state, history = []) {
  const counts = {};
  for (let i = 0; i < 200; i++) {
    const id = chooseAIAction(state, history, () => (i + 0.5) / 200);
    counts[id] = (counts[id] || 0) + 1;
  }
  return counts;
}

function pastMatches(move) {
  return Array.from({length: 8}, () => ({state:createMatch(), actions:[move, 'guard']}));
}

test('Variable legal opening, reproducible with injected randomness, no input mutation', () => {
  const state = createMatch(), history = pastMatches('knife');
  const before = structuredClone({state,history});
  const first = random(100), second = random(100);
  const seen = new Set();
  for (let i = 0; i < 250; i++) {
    const choice = chooseAIAction(state,history,first);
    assert.equal(choice,chooseAIAction(state,history,second));
    assert.ok(getLegalActions(state.players[1]).includes(choice));
    seen.add(choice);
  }
  assert.ok(seen.size >= 4);
  assert.deepEqual({state,history},before);
});

test('Uses stored weapons with no biscuits and avoids fatal 苦肉', () => {
  const state = createMatch();
  state.players[1].inventory.blast = 1;
  state.players[1].hpUnits = 1;
  const choices = distribution(state);
  assert.ok(choices.blast > 100);
  assert.equal(choices.pain,undefined);
});

test('Responds to risky healing, repeated bluffs and black holes, but forgets old behavior', () => {
  const state = createMatch();
  const base = distribution(state);
  for (const id of ['boast','bmed']) {
    assert.ok(distribution(state,pastMatches(id)).hole > base.hole);
  }
  const camping = pastMatches('hole');
  assert.ok(distribution(state,camping).cake > base.cake);
  state.players[1].biscuits = 4;
  assert.ok(distribution(state,camping).lightning > 150);
  const recent = Array(20).fill({state:createMatch(),actions:['knife','gun']});
  assert.deepEqual(distribution(state,[...camping,...recent]), distribution(state,recent));
});

test('When the human can afford lightning, black holes become less likely', () => {
  const state = createMatch();
  state.players[0].biscuits = 3;
  const withoutLightning = distribution(state);
  state.players[0].biscuits++;
  const withLightning = distribution(state);
  assert.ok(withLightning.hole < withoutLightning.hole);
});

test('Seeded strategy sweep: legal decisions, no stock underflow and no indefinite camping', () => {
  const rng = random(101);
  for (const style of ['random','guard','hole','boast','cake','knife','bmed']) {
    let turns = 0, wins = 0;
    for (let i = 0; i < 150; i++) {
      let state = createMatch();
      const history = [];
      for (let n = 0; n < 120; n++) {
        const cpu = chooseAIAction(state,history,rng);
        assert.ok(getLegalActions(state.players[1]).includes(cpu));
        const legal = getLegalActions(state.players[0]);
        const human = style === 'random' ? legal[Math.floor(rng() * legal.length)] : style;
        const actions = [human,cpu];
        const result = resolveRound(state,actions);
        history.push({state,actions});
        state = result.state;
        for (const player of state.players) {
          assert.ok(player.biscuits >= 0);
          for (const count of Object.values(player.inventory)) assert.ok(count >= 0);
        }
        if (result.winner !== null) {
          if (result.winner === 1) wins++;
          break;
        }
      }
      turns += history.length;
    }
    assert.ok(turns / 150 < 25, style);
    assert.ok(wins > 60, style);
  }
});
