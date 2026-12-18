// All combat calculations use half-hearts. Only presentation divides by two.
const actions = [
  ['cake',      '饼',    '攒饼', 0, '+1 饼',       '获得 1 个饼。', {gain: 1}],
  ['pain',      '苦肉',  '攒饼', 0, '−0.5 血，+2 饼', '消耗 0.5 滴血，获得 2 个饼。只剩 0.5 滴血时会出局。', {gain: 2, hp: -1}],
  ['boast',     '装逼',  '攒饼', 0, '+3 饼，怕黑洞', '获得 3 个饼。遇到黑洞直接出局。', {gain: 3}],
  ['knife',     '刀',    '攻击', 0, '0 饼 · 0.5 伤害', '攻击力 0.5，黑洞能挡下刀，但不会储存。', {power: 1}],
  ['gun',       '枪',    '攻击', 1, '1 饼 · 1 伤害',   '攻击力 1。优先使用储存的枪。', {power: 2, storable: true}],
  ['dual',      '双枪',  '攻击', 2, '2 饼 · 2 伤害',   '攻击力 2。优先使用储存的双枪。', {power: 4, storable: true}],
  ['blast',     '轰',    '攻击', 3, '3 饼 · 3 伤害',   '攻击力 3。能打穿「防」造成 1 点伤害。优先使用储存的轰。', {power: 6, storable: true}],
  ['lightning', '闪电',  '攻击', 4, '4 饼 · 秒杀黑洞', '仅对黑洞生效，让对手直接出局。无法抵消任何伤害。'],
  ['guard',     '防',    '防御', 0, '抵消 2 伤害',    '抵消 2 点伤害，可以挡住刀、枪和双枪。', {shield: 4}],
  ['hole',      '黑洞',  '防御', 0, '吸收普通攻击',    '挡下所有普通攻击，吸收枪、双枪和轰。秒杀装逼和 B 药包使用者，遇到闪电直接出局。', {shield: Infinity}],
  ['med',       '医药包','恢复', 1, '1 饼 · +0.5 血',  '恢复 0.5 滴血。回血和伤害同时结算，血量无上限。', {hp: 1}],
  ['bmed',      'B 药包','恢复', 0, '+1 血，怕黑洞',  '恢复 1 滴血。遇到黑洞直接出局。', {hp: 2}],
];

export const ACTIONS = Object.freeze(actions.map(([id, name, group, cost, hint, desc, effect]) =>
  Object.freeze({id, name, group, cost, hint, desc, gain: 0, hp: 0, power: 0, shield: 0, ...effect})
));
const byId = new Map(ACTIONS.map(action => [action.id, action]));

function newPlayer() {
  return {hpUnits: 4, biscuits: 0, inventory: {gun: 0, dual: 0, blast: 0}};
}

export function createMatch() {
  return {round: 1, players: [newPlayer(), newPlayer()]};
}

function legal(player, action) {
  return !!action && (player.biscuits >= action.cost || (action.storable && player.inventory[action.id] > 0));
}

export function getLegalActions(player) {
  return ACTIONS.filter(a => legal(player, a)).map(a => a.id);
}

const labels = ['你', '电脑'];

function settle(player, own, other) {
  const inventory = {...player.inventory};
  const usedStock = own.storable && inventory[own.id] > 0;
  if (usedStock) inventory[own.id]--;
  const biscuitChange = usedStock ? 0 : own.gain - own.cost;
  const absorbed = own.id === 'hole' && other.storable;
  if (absorbed) inventory[other.id]++;

  const lethal = (other.id === 'hole' && (own.id === 'boast' || own.id === 'bmed')) ||
    (other.id === 'lightning' && own.id === 'hole');
  const damage = Math.max(0, other.power - own.power - own.shield);
  const hpUnits = lethal ? 0 : Math.max(0, player.hpUnits + own.hp - damage);
  const next = {hpUnits, biscuits: player.biscuits + biscuitChange, inventory};

  const changes = [];
  if (usedStock) changes.push('用掉储存的' + own.name);
  if (biscuitChange) changes.push((biscuitChange > 0 ? '+' : '−') + Math.abs(biscuitChange) + ' 饼');
  if (absorbed) changes.push('储存' + other.name);
  if (lethal) {
    changes.push('被' + other.name + '秒杀');
  } else {
    if (own.hp) changes.push((own.hp > 0 ? '+' : '−') + Math.abs(own.hp) / 2 + ' 血');
    if (damage) changes.push('受到 ' + damage / 2 + ' 伤害');
    else if (other.power && !absorbed) changes.push('挡下' + other.name);
    if (!hpUnits) changes.push('出局');
  }
  return {next, lethal, damage, event: changes.join('，') || '无变化'};
}

function explain(moves, results) {
  const killed = results.findIndex(r => r.lethal);
  if (killed !== -1) return moves[1 - killed].name + '克制' + moves[killed].name + '，' + labels[killed] + '直接出局';
  const offense = moves[0].power >= moves[1].power ? 0 : 1;
  const attack = moves[offense], defense = moves[1 - offense];
  const target = labels[1 - offense];
  if (attack.power) {
    const damage = results[1 - offense].damage / 2;
    if (defense.id === 'hole' && attack.storable) return target + '用黑洞吸收了' + attack.name + '，之后可以免费使用';
    if (!damage) return defense.power ? '双方攻击力相同，伤害完全抵消' : target + '挡下了' + attack.name;
    if (defense.id === 'guard') return '轰打穿了防御，' + target + '受到 1 点伤害';
    if (defense.power) return '攻击抵消后，' + target + '受到 ' + damage + ' 点伤害';
    if (defense.hp > 0) return target + '同时回血 ' + defense.hp / 2 + ' 点、受到 ' + damage + ' 点伤害';
    return target + '受到' + attack.name + '的 ' + damage + ' 点伤害';
  }
  if (moves.some(a => a.id === 'lightning')) return '没有人用黑洞，闪电落空';
  if (moves.some(a => a.id === 'pain')) return '苦肉消耗 0.5 滴血，换来 2 个饼';
  if (moves.some(a => a.hp > 0)) return '回血成功，双方都没有受到攻击';
  if (moves.some(a => a.gain)) return '攒饼成功，双方都没有受到攻击';
  return '双方都在防守';
}

/** Resolve a simultaneous duel from one immutable snapshot. null is a timeout. */
export function resolveRound(state, ids) {
  const moves = [byId.get(ids[0]), byId.get(ids[1])];
  const faults = state.players.map((player, i) => {
    if (legal(player, moves[i])) return '';
    if (ids[i] == null) return '超时';
    return moves[i] ? '饼数不足' : '出招无效';
  });
  if (faults.some(Boolean)) {
    const winner = faults.every(Boolean) ? 'draw' : faults[0] ? 1 : 0;
    const reason = winner === 'draw' ? '双方同时违规' : labels[1 - winner] + faults[1 - winner] + '，判负';
    return {state: {...state, round: state.round + 1}, winner, reason, summary: reason, events: faults.map(f => f || '未结算')};
  }
  const results = state.players.map((player, i) => settle(player, moves[i], moves[1 - i]));
  const players = results.map(result => result.next);
  const dead = players.map(p => p.hpUnits === 0);
  const winner = dead.every(Boolean) ? 'draw' : dead[0] ? 1 : dead[1] ? 0 : null;
  const summary = explain(moves, results);
  let reason = '';
  if (winner === 'draw') reason = '双方同时出局';
  else if (winner !== null) {
    const loser = 1 - winner;
    if (results[loser].lethal) reason = summary;
    else if (moves[loser].id === 'pain' && !results[loser].damage) reason = labels[loser] + '使用苦肉耗尽血量';
    else reason = labels[loser] + '被' + moves[winner].name + '击中，血量归零';
  }
  return {state: {...state, round: state.round + 1, players}, winner, reason, summary, events: results.map(r => r.event)};
}
