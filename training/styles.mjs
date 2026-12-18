// Generate examples from varied stochastic opponents. They never see the
// other move of the same round. Independent evaluation scripts are not used.
import {createMatch,getLegalActions,resolveRound} from '../dist/engine.js';
import {moveIds,observations} from '../dist/features.js';
import {chooseAdvancedAction} from './v1/advanced.js';
import {chooseAIAction} from '../dist/ai.js';

const [games,seed]=process.argv.slice(2).map(Number);
let r=seed;
const rand=()=>((r=(Math.imul(1664525,r)+1013904223)>>>0)/4294967296);
const power=p=>p.biscuits>=3||p.inventory.blast?6:p.biscuits>=2||p.inventory.dual?4:
  p.biscuits||p.inventory.gun?2:1;
const attack={1:'knife',2:'gun',4:'dual',6:'blast'};
function style(){
  const kind=rand();
  if(kind<0.25) return chooseAdvancedAction;
  if(kind<0.44) return chooseAIAction;
  const risk=rand()**2, patience=rand(), greed=rand(), reflex=rand(), save=rand();
  const goal=1+Math.floor(rand()*9);
  const repeated=moveIds[Math.floor(rand()*12)];
  return (s,h)=>{
    const [q,p]=s.players, own=power(p), other=power(q);
    const last=s.round>1?h.at(-1).actions[0]:'';
    const legal=getLegalActions(p);
    if(kind>0.935 && legal.includes(repeated) && rand()<0.96) return repeated;
    if(kind>0.89 && kind<=0.935 || rand()<.028) return legal[Math.floor(rand()*legal.length)];
    const likelyBlock=(own>=q.hpUnits ? .45 : .10)+(last==='hole' ? .22 : 0);
    if(p.biscuits>=4 && rand()<likelyBlock*(1.1-greed*.5)) return 'lightning';
    const danger=other>=p.hpUnits;
    const caution=(danger ? .72 : .16)*(1.4-risk)*(other>own?1:.6);
    if(rand()<caution) return q.biscuits>=4 && rand()<.69?'guard':'hole';
    const stock=p.inventory[attack[own]];
    const bank=p.biscuits<goal && !(stock && rand()>save);
    if(bank && (!danger || rand()<greed*.54) && rand()<.4+patience*.8) {
      if(rand()<risk*.6) return 'boast';
      if(p.hpUnits>1 && rand()<reflex*.62 && patience<.6) return 'pain';
      return 'cake';
    }
    if(own>=q.hpUnits || own>=4 || rand()<reflex*.55) return attack[own];
    if(rand()<.25 && p.hpUnits<=3) return p.biscuits && risk<.5?'med':'bmed';
    if(rand()<.24) return 'hole';
    return rand()<risk*.42?'boast':'cake';
  };
}
const rows=Buffer.allocUnsafe(81*16384);
let pos=0;
function save(s,h,label) {
  const features=observations(s,h);
  for(const v of features) rows[pos++]=Math.round(v*255);
  rows[pos++]=moveIds.indexOf(label);
  if(pos===rows.length){process.stdout.write(Buffer.from(rows));pos=0;}
}
const h=[[],[]];
let agents;
for(let i=0;i<games;i++){
  if(i%6===0) {h[0].length=h[1].length=0;agents=[style(),style()];}
  else if(rand()<.23) agents[rand()<.5?0:1]=style();
  let s=createMatch();
  if(rand()<.20) for(const p of s.players){
    p.biscuits=Math.floor(rand()*8);
    p.hpUnits=1+Math.floor(rand()*6);
    if(rand()<.3)p.inventory[attack[2+2*Math.floor(rand()*3)]]=1;
  }
  for(let t=0;t<48;t++){
    const flip={round:s.round,players:[s.players[1],s.players[0]]};
    const x=agents[0](flip,h[0],rand),y=agents[1](s,h[1],rand);
    save(s,h[1],x);save(flip,h[0],y);
    h[0].push({state:flip,actions:[y,x]});h[1].push({state:s,actions:[x,y]});
    if(h[0].length>20){h[0].shift();h[1].shift();}
    const r=resolveRound(s,[x,y]);
    if(r.winner!==null) break;
    s=r.state;
  }
}
if(pos)process.stdout.write(rows.subarray(0,pos));
