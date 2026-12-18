// Approximate value iteration for simultaneous play. Offline only. A graph node
// is a pair of player states. Edges are built by the production game engine.
import {createMatch,getLegalActions,resolveRound} from '../dist/engine.js';
import {positionValue as prior} from './v1/advanced.js';

const positions=[], legal=[], records=[];
const hp=8, money=10;
const boosters=['','gun','dual','blast'];
for(const id of boosters) for(let b=0;b<money;b++) for(let h=1;h<=hp;h++) {
  const p=createMatch().players[0];
  if(id) p.inventory[id]=1;
  p.hpUnits=h;
  p.biscuits=b;
  positions.push(p);
  legal.push(getLegalActions(p).filter(move=>move!=='pain'||h>1));
  records.push([h,b,p.inventory.gun,p.inventory.dual,p.inventory.blast]);
}
const size=positions.length;
const graphSize=size*size;
const index=p=>{
  const stock=p.inventory;
  if(p.biscuits>=money || p.hpUnits>hp || stock.gun+stock.dual+stock.blast>1) return -1;
  const kind=stock.gun+stock.dual*2+stock.blast*3;
  return (kind*money+p.biscuits)*hp+p.hpUnits-1;
};
// The original Monte Carlo model evaluates boundary positions without truncating
// the health, inventories or money of either player. Solve the interior jointly.
const values=new Float64Array(graphSize).fill(0.5);
const edges=[], rows=[], lengths=[], cols=[];
let count=0;
for(let i=1;i<size;i++) for(let j=0;j<i;j++){
  const players=[positions[j],positions[i]];
  const v=prior(players[1],players[0]);
  values[i*size+j]=v; values[j*size+i]=1-v;
  const payoff=new Int32Array(legal[i].length*legal[j].length);
  const fixed=new Float64Array(payoff.length);
  let k=0;
  for(const a of legal[i]) for(const b of legal[j]){
    const r=resolveRound({players,round:1},[b,a]);
    if(r.winner!==null) {
      payoff[k]=-1;
      fixed[k]=r.winner==='draw'?0.5:r.winner;
    } else {
      const [q,p]=r.state.players;
      const u=index(p),t=index(q);
      if(u<0||t<0||u===t) {
        payoff[k]=-1;
        fixed[k]=u===t && u>=0?0.5:prior(p,q);
      } else payoff[k]=u*size+t;
    }
    k++;
  }
  count+=k;
  rows.push(i*size+j);cols.push(j*size+i);
  lengths.push(legal[i].length);
  edges.push({payoff,fixed});
}
const a=new Float64Array(12),b=new Float64Array(12),x=new Float64Array(12),y=new Float64Array(12);
const r=new Float64Array(12),s=new Float64Array(12),matrix=new Float64Array(144);
// Regret matching with a small symmetric exploration probability. Average the
// two expectations, never let either seat see the other seat's current play.
function backup(n,edge,explore){
  const {payoff,fixed}=edge,m=payoff.length/n;
  for(let k=0;k<payoff.length;k++){
    const id=payoff[k];
    matrix[k]=id<0?fixed[k]:0.5+0.994*(values[id]-0.5);
  }
  r.fill(0); s.fill(0); a.fill(1/n); b.fill(1/m);
  let expected=0, div=0;
  for(let step=1;step<=20;step++){
    y.fill(0);
    let v=0,k=0;
    for(let i=0;i<n;i++){
      let z=0;
      for(let j=0;j<m;j++){
        const p=matrix[k++];
        z+=p*b[j];y[j]+=p*a[i];
      }
      x[i]=z;v+=z*a[i];
    }
    expected+=v*step;div+=step;
    let ra=0,rb=0;
    for(let i=0;i<n;i++) ra+=r[i]=Math.max(0,r[i]+x[i]-v);
    for(let j=0;j<m;j++) rb+=s[j]=Math.max(0,s[j]+v-y[j]);
    if(ra>1e-9) for(let i=0;i<n;i++) a[i]=explore/n+(1-explore)*r[i]/ra;
    if(rb>1e-9) for(let j=0;j<m;j++) b[j]=explore/m+(1-explore)*s[j]/rb;
  }
  return expected/div;
}
const next=values.slice();
for(let pass=0;pass<16;pass++){
  let residual=0;
  for(let k=0;k<edges.length;k++){
    const v=backup(lengths[k],edges[k],0.038);
    residual+=Math.abs(v-values[rows[k]]);
    next[rows[k]]=v;next[cols[k]]=1-v;
  }
  values.set(next);
  if(pass%5===0) console.error('backup',pass+1,'mean change', (residual/edges.length).toFixed(6),
    '2 HP vs 2 HP, b=0 vs 0..9',Array.from({length:10},(_,b)=>values[3*size+3+hp*b].toFixed(3)).join(' '));
}
console.error('positions',rows.length,'action pairs',count);
const data=rows.map(key=>[...records[Math.floor(key/size)],...records[key%size],values[key]]);
console.log(JSON.stringify(data));
