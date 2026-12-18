// node tests/adaptation.mjs
// Matched-board probes. Only the earlier duels' revealed human choice varies.
// Numbers are exact policy mass (%) on the indicated CPU response, not win rates.
import assert from 'node:assert/strict';
import {createMatch, getLegalActions, resolveRound} from '../dist/engine.js';
import {advancedPolicy as previous} from '../training/v1/advanced.js';
import {advancedPolicy as current} from '../dist/advanced.js';

const defend = ['hole', 'guard'];
const probes = [
  // Each setup pair is [player, computer]. The observation is the very next turn.
  ['twoBiscuits', [['cake','hole'], ['cake','hole']], ['cake','dual'], defend],
  ['afterPain', [['pain','hole']], ['cake','dual'], defend],
  ['afterCapture', [['cake','pain'], ['hole','dual']], ['cake','dual'], defend],
  ['fourBiscuits', [['boast','cake'], ['cake','hole']], ['blast','lightning'], ['hole']],
  ['opening', [], ['boast','hole'], ['hole']],
];

function play(pairs) {
  const history = [];
  let state = createMatch();
  for (const actions of pairs) {
    actions.forEach((id,i) => assert.ok(getLegalActions(state.players[i]).includes(id)));
    history.push({state,actions});
    const result = resolveRound(state,actions);
    assert.equal(result.winner,null);
    state = result.state;
  }
  return {state,history};
}

for (const [probe, setup, choices, response] of probes) {
  // End the old duel by resignation after the observed turn. Keep the CPU's
  // choice fixed in both histories. The current duel stops BEFORE that turn.
  const past = Object.fromEntries(choices.map(id => [id, play([...setup,[id,'guard']]).history]));
  const {state,history} = play(setup);
  for (const [version, policy] of Object.entries({previous,current})) {
    function measure(observed) {
      const memory = [...observed.flatMap(id => past[id]), ...history];
      assert.ok(memory.length <= 20);
      const distribution = policy(state,memory);
      const mass = distribution.reduce((sum,[id,p]) => sum + (response.includes(id) ? p : 0),0);
      return Number((mass*100).toFixed(2));
    }
    const after = {}, switchAfterThree = {};
    for (const first of choices) {
      const second = choices.find(id => id !== first);
      after[first] = [0,1,2,3,4,5].map(n => measure(Array(n).fill(first)));
      switchAfterThree[first+'->'+second] = [0,1,2,3].map(n =>
        measure([...Array(3).fill(first), ...Array(n).fill(second)]));
    }
    console.log(JSON.stringify({probe,version,response,after,switchAfterThree}));
  }
}
