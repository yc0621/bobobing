import {ACTIONS} from './engine.js';

export const moveIds = ACTIONS.map(a=>a.id);
const number = Object.fromEntries(moveIds.map((id,i)=>[id,i]));
const power = p => p.biscuits>=3 || p.inventory.blast ? 6 :
  p.biscuits>=2 || p.inventory.dual ? 4 : p.biscuits || p.inventory.gun ? 2 : 1;
function board(out,offset,p,q) {
  const hit=power(p);
  const {gun,dual,blast}=p.inventory;
  out[offset]=p.hpUnits/(p.hpUnits+4);
  out[offset+1]=p.biscuits/(p.biscuits+3);
  out[offset+2]=gun/(1+gun);
  out[offset+3]=dual/(1+dual);
  out[offset+4]=blast/(1+blast);
  out[offset+5]=hit/6;
  out[offset+6]=Number(hit>=q.hpUnits);
  out[offset+7]=Number(p.biscuits>=4);
  out[offset+8]=Number(p.hpUnits<=2);
  out[offset+9]=Number(p.hpUnits<=1);
}
export function threat(p,q) {
  return Number(power(p)>=q.hpUnits)+2*Number(p.biscuits>=4);
}

// Shared by inference and offline training. No action from the current round
// appears in the input. Features 20..43 are reset at each new duel.
export function observations(state,history) {
  const [a,b]=state.players;
  const out=new Float32Array(80);
  board(out,0,a,b);
  board(out,10,b,a);
  if(state.round>1 && history.length){
    const [x,y]=history.at(-1).actions;
    if(number[x]!==undefined) out[20+number[x]]=1;
    if(number[y]!==undefined) out[32+number[y]]=1;
  }
  let fast=1,slow=1;
  const u=threat(a,b),v=threat(b,a);
  for(let i=history.length-1;i>=Math.max(0,history.length-20);i--){
    const {state:old,actions:[x,y]}=history[i];
    const [p,q]=old.players;
    if(number[x]!==undefined) {
      out[44+number[x]]+=0.45*fast;
      const similarity=(threat(p,q)===u?1:0.28)*(threat(q,p)===v?1:0.28);
      out[56+number[x]]+=0.18*slow*similarity;
    }
    if(number[y]!==undefined) out[68+number[y]]+=0.32*0.68**(history.length-1-i);
    fast*=0.55;
    slow*=0.82;
  }
  return out;
}
