import test from 'node:test';
import assert from 'node:assert/strict';
import {ACTIONS, createMatch, getLegalActions, resolveRound} from '../dist/engine.js';

// Expected offensive damage to player 0, in half-hearts. L = instant knockout.
// Rows are the player's moves, columns are the opponent's moves in roster order.
const L = 'KO';
const damage = {
  cake:      [0,0,0, 1,2,4,6,0, 0,0, 0,0],
  pain:      [0,0,0, 1,2,4,6,0, 0,0, 0,0],
  boast:     [0,0,0, 1,2,4,6,0, 0,L, 0,0],
  knife:     [0,0,0, 0,1,3,5,0, 0,0, 0,0],
  gun:       [0,0,0, 0,0,2,4,0, 0,0, 0,0],
  dual:      [0,0,0, 0,0,0,2,0, 0,0, 0,0],
  blast:     [0,0,0, 0,0,0,0,0, 0,0, 0,0],
  lightning: [0,0,0, 1,2,4,6,0, 0,0, 0,0],
  guard:     [0,0,0, 0,0,0,2,0, 0,0, 0,0],
  hole:      [0,0,0, 0,0,0,0,L, 0,0, 0,0],
  med:       [0,0,0, 1,2,4,6,0, 0,0, 0,0],
  bmed:      [0,0,0, 1,2,4,6,0, 0,L, 0,0],
};
const ids = Object.keys(damage);
const resources = [1,2,3, 0,-1,-2,-3,-4, 0,0, -1,0];
const heals = [0,-1,0, 0,0,0,0,0, 0,0, 1,2];

test('Independent players and matches, 2 hearts, no biscuits or stock', () => {
  const fresh = createMatch();
  assert.equal(fresh.round, 1);
  const player = {hpUnits: 4, biscuits: 0, inventory: {gun: 0, dual: 0, blast: 0}};
  assert.deepEqual(fresh.players, [player, player]);
  assert.deepEqual(ACTIONS.map(a => a.id), ids);
  assert.deepEqual(getLegalActions(player), ['cake','pain','boast','knife','guard','hole','bmed']);
  fresh.players[0].inventory.gun = 3;
  assert.deepEqual(fresh.players[1], player);
  assert.deepEqual(createMatch().players[0], player);
});

test('All 144 ordered matchups at 3 health levels: damage, instant death, stock, resources, winner and immutability', () => {
  for (const initial of [1,4,20]) {
    const state = createMatch();
    for (const p of state.players) Object.assign(p, {hpUnits: initial, biscuits: 4});
    const baseline = structuredClone(state);
    for (const [i, a] of ids.entries()) for (const [j, b] of ids.entries()) {
      const expected = [i,j].map((index, side) => {
        const other = side === 0 ? j : i;
        const received = damage[ids[index]][other];
        const inventory = {gun: 0, dual: 0, blast: 0};
        if (ids[index] === 'hole' && ids[other] in inventory) inventory[ids[other]]++;
        return {
          hpUnits: received === L ? 0 : Math.max(0, initial + heals[index] - received),
          biscuits: 4 + resources[index], inventory,
        };
      });
      const outcome = resolveRound(state,[a,b]);
      assert.deepEqual(outcome.state, {round: 2, players: expected}, a + ' vs ' + b);
      assert.deepEqual(state, baseline);
      const [x,y] = expected.map(p => !!p.hpUnits);
      assert.equal(outcome.winner, x ? (y ? null : 0) : (y ? 1 : 'draw'));
      assert.equal(Boolean(outcome.reason), outcome.winner !== null);
      assert.ok(outcome.summary);
      assert.equal(outcome.events.length, 2);
      assert.ok(outcome.events.every(e => e.length > 0));
    }
  }
});

test('Multiple weapons stay in inventory, are spent before biscuits and can be reabsorbed', () => {
  let state = createMatch();
  state.players[1].biscuits = 9;
  for (const id of ['blast','blast','dual','gun']) {
    state = resolveRound(state,['hole', id]).state;
  }
  assert.deepEqual(state.players[0].inventory, {blast: 2, dual: 1, gun: 1});
  assert.equal(state.players[1].biscuits, 0);
  assert.ok(getLegalActions(state.players[0]).includes('blast'));
  state = resolveRound(state, ['blast','hole']).state;
  assert.equal(state.players[0].inventory.blast, 1);
  assert.equal(state.players[1].inventory.blast, 1);
  state = resolveRound(state, ['boast','guard']).state;
  state = resolveRound(state, ['blast','blast']).state;
  assert.deepEqual(state.players[0], {hpUnits:4,biscuits:3,inventory:{blast:0,dual:1,gun:1}});
  assert.equal(state.players[1].hpUnits, 4);
  assert.equal(state.players[1].inventory.blast, 0);
  state = resolveRound(state, ['blast','guard']).state;
  assert.equal(state.players[0].biscuits, 0);
  assert.equal(state.players[1].hpUnits, 2);
});

test('Health and resource growth are uncapped and do not expire', () => {
  let state = createMatch();
  for (let i = 0; i < 120; i++) state = resolveRound(state, ['bmed', 'boast']).state;
  assert.equal(state.players[0].hpUnits, 244);
  assert.equal(state.players[1].biscuits, 360);
  assert.equal(state.round, 121);
  const result = resolveRound(state, ['bmed','hole']);
  assert.equal(result.winner, 1);
});

test('Timeout and rule violations preempt all normal effects including self-elimination', () => {
  const state = createMatch();
  state.players[1].hpUnits = 1;
  for (const [a,b,winner] of [
    ['blast','pain',1], ['gun','cake',1], ['cake','med',0],
    ['dual','lightning','draw'], [null,null,'draw'], [null,'knife',1],
    ['boast',null,0], ['bad','med','draw'], ['toString','hole',1],
  ]) {
    const result = resolveRound(state,[a,b]);
    assert.equal(result.winner,winner);
    assert.deepEqual(result.state.players,state.players);
    assert.ok(result.reason);
  }
  assert.match(resolveRound(state,[null,'hole']).reason,/超时/);
  assert.match(resolveRound(state,['dual','hole']).reason,/饼数不足/);
});

test('Consumption is based on pre-turn resources, including when attacked by lightning', () => {
  const state = createMatch();
  state.players[0].biscuits = 4;
  state.players[1].biscuits = 2;
  const result = resolveRound(state,['lightning','dual']);
  assert.equal(result.winner,1);
  assert.equal(result.state.players[0].biscuits,0);
  assert.equal(result.state.players[1].biscuits,0);
  assert.equal(resolveRound(state,['lightning','blast']).winner,0);
});
