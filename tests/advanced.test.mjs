import test from 'node:test';
import assert from 'node:assert/strict';
import {createMatch, getLegalActions, resolveRound} from '../dist/engine.js';
import {advancedPolicy, chooseAdvancedAction, positionValue} from '../dist/advanced.js';
import {weights} from '../dist/weights.js';
import {predictor} from '../dist/predictor.js';
import {observations} from '../dist/features.js';

const distribution = (s,h) => Object.fromEntries(advancedPolicy(s,h));
const past = move => Array.from({length:8}, () => ({state:createMatch(), actions:[move, 'guard']}));

test('Opponent predictor observes only public state and at most 20 turns', () => {
  assert.deepEqual(predictor.map(a=>a.length),[5120,64,3072,48,576,12]);
  assert.ok(predictor.every(a=>a.every(Number.isFinite)));
  const s=createMatch(), h=[...past('cake'), ...past('hole'), ...past('boast')];
  const features=observations(s,h);
  assert.equal(features.length,80);
  assert.ok(features.slice(20,44).every(v=>v===0));
  assert.deepEqual(features,observations(s,h.slice(-20)));
});

test('Changes course after repeated saving and again after a switch to attacks', () => {
  const setup = () => {
    const history=[];
    let state=createMatch();
    for(let i=0;i<2;i++){
      const actions=['cake','hole'];
      history.push({state,actions});
      state=resolveRound(state,actions).state;
    }
    return {state,history};
  };
  const {state,history}=setup();
  function defence(pastChoices){
    const memory=pastChoices.flatMap(id=>[...history,{state,actions:[id,'guard']}]);
    const p=distribution(state,[...memory,...history]);
    return p.hole+p.guard;
  }
  const habit=['cake','cake','cake'];
  assert.ok(defence(habit) < defence([])-0.35);
  assert.ok(defence([...habit,'dual']) > defence(habit)+0.35);
  assert.ok(defence(['dual','dual','dual']) > 0.8);
});

test('A two-biscuit lead cannot reliably buy six uncontested turns', () => {
  let seed=7100,survivors=0;
  const rng=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/2**32);
  for(let i=0;i<160;i++){
    const h=[];
    let state=createMatch();
    state.players[0].biscuits=2;
    for(let t=0;t<6;t++){
      const pair=['cake',chooseAdvancedAction(state,h,rng)];
      const result=resolveRound(state,pair);
      h.push({state,actions:pair});
      if(result.winner!==null) break;
      state=result.state;
      if(t===5) survivors++;
    }
  }
  assert.ok(survivors<25);
});

test('Value model is finite, seat symmetric and values resources in the opening', () => {
  assert.deepEqual(weights.map(a=>a.length),[640,64,2048,32,32,1]);
  assert.ok(weights.every(a=>a.every(Number.isFinite)));
  const [a,b] = createMatch().players;
  assert.equal(positionValue(a,b),0.5);
  for (const n of [1,2,3,4,31,32,5000]) {
    b.biscuits = n;
    assert.ok(positionValue(b,a) > 0.5);
    assert.ok(Math.abs(positionValue(a,b)+positionValue(b,a)-1) < 1e-12);
  }
  b.biscuits = 0;
  b.inventory.blast++;
  assert.ok(positionValue(b,a) > 0.5);
});

test('Both openings and responses use only revealed history, and forget old duels', () => {
  const state = createMatch(), history = past('boast');
  const copy = structuredClone({state,history});
  const neutral = distribution(state);
  assert.ok(Object.values(neutral).filter(x=>x>0.05).length >= 3);
  assert.ok(distribution(state,history).hole > neutral.hole);
  assert.ok(distribution(state,past('hole')).boast < neutral.boast);
  const recent = [...past('knife'), ...past('cake'), ...past('hole')].slice(-20);
  assert.deepEqual(distribution(state,[...history,...recent]),distribution(state,recent));
  assert.equal(chooseAdvancedAction(state,history,()=>0.29), chooseAdvancedAction(state,history,()=>0.29));
  assert.deepEqual({state,history}, copy);
});

test('An absorbed blast is a credible threat, with the option of saving it', () => {
  const before = createMatch();
  before.players[0].biscuits = 3;
  const actions = ['blast','hole'];
  const {state} = resolveRound(before,actions);
  const p = distribution(state,[{state:before,actions}]);
  assert.ok(p.blast > 0.05 && p.blast < 0.85);
  assert.ok(p.cake + p.pain > 0.1);
  state.players[1].hpUnits = 1;
  assert.ok(!('pain' in distribution(state)));
});

test('Every distribution is normalized and legal, including large boards and stored moves', () => {
  const state = createMatch();
  for (let i=0; i<100; i++) {
    state.players.forEach((p,k) => {
      p.hpUnits = 1+(i+3*k)%8;
      p.biscuits = i%7 === 6 ? 9999 : (i+k)%6;
      p.inventory.dual = i%2;
      p.inventory.blast = i%3;
    });
    const moves = advancedPolicy(state);
    const legal = getLegalActions(state.players[1]);
    assert.equal(new Set(moves.map(([id])=>id)).size,moves.length);
    let mass=0;
    for (const [id,p] of moves) {
      assert.ok(legal.includes(id));
      assert.ok(p>=0 && p<=1);
      mass+=p;
    }
    assert.ok(Math.abs(mass-1)<1e-10);
  }
});

test('Repeated defence creates opportunities to build up to lightning', () => {
  const s = createMatch(), history = [];
  for (let i=0; i<6; i++) {
    history.push({state:{...s,round:i+1}, actions:['hole','hole']});
  }
  s.round = 7;
  const p = distribution(s,history);
  assert.ok(p.cake + p.pain > 0.9);
  // Re-evaluate the same standoff with the computer already holding 4 biscuits.
  s.players[1].biscuits = 4;
  assert.ok(distribution(s,history).lightning > 0.85);
});
