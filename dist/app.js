import { ACTIONS, createMatch, getLegalActions, resolveRound } from './engine.js';
import { chooseAIAction } from './ai.js';
import { chooseAdvancedAction } from './advanced.js';
import { sound } from './audio.js';

const $ = q => document.querySelector(q);
const $$ = q => [...document.querySelectorAll(q)];
const icon = id => `<svg aria-hidden="true" class="symbol"><use href="#${id}"/></svg>`;
const actions = Object.fromEntries(ACTIONS.map(a=>[a.id,a]));
const moveName = id => actions[id]?.name ?? '超时';
const groups = { '攒饼':'yellow','攻击':'red','防御':'blue','恢复':'green' };
const times = [3,5,8,10,15];
const prefs = {mode:'beginner',difficulty:'normal',seconds:5,enabled:true,clap:.85,voice:.9,ui:.6};
const storeKey='bobobing.settings.v1';
try {
 const data=JSON.parse(localStorage.getItem(storeKey) || '{}');
 if(data.mode==='classic') prefs.mode='classic';
 if(data.difficulty==='advanced') prefs.difficulty='advanced';
 if(times.includes(data.seconds)) prefs.seconds=data.seconds;
 if(typeof data.enabled==='boolean') prefs.enabled=data.enabled;
 for(const k of ['clap','voice','ui']) if(Number.isFinite(data[k])) prefs[k]=Math.min(1,Math.max(0,data[k]));
} catch { /* storage is optional */ }
const classic = () => prefs.mode==='classic';
const advanced = () => prefs.difficulty==='advanced';
const modeName = () => classic()?'经典模式':'新手模式';
const opponentName = () => advanced()?'进阶电脑':'普通电脑';
const popup=$('#popup'), content=$('#content');
let phase='home', state, computerMove, deadline, ticker, stepTimer;
let history=[];
// Both difficulty levels use the same recent moves for the lifetime of this page.
const memory=[];
const sides=$$('.side');
const secButtons=$('#times');

function syncSettings(){
 sound.set(prefs);
 try{localStorage.setItem(storeKey,JSON.stringify(prefs))}catch{}
 const toggle=$('#toggle');
 toggle.title=prefs.enabled?'关闭声音':'打开声音';
 toggle.setAttribute('aria-label',toggle.title);
 toggle.innerHTML=icon(prefs.enabled?'sound':'mute');
 $$('[data-mode]').forEach(el=>el.setAttribute('aria-pressed',el.dataset.mode===prefs.mode));
 $$('[data-difficulty]').forEach(el=>el.setAttribute('aria-pressed',el.dataset.difficulty===prefs.difficulty));
 $$('[data-seconds]').forEach(el=>el.setAttribute('aria-pressed',Number(el.dataset.seconds)===prefs.seconds));
 secButtons.hidden=!classic();
}
secButtons.insertAdjacentHTML('beforeend',times.map(s=>`<button data-seconds="${s}">${s}秒</button>`).join(''));
syncSettings();

function modal(title,body,type){
 $('#dialog-title').textContent=title;
 popup.dataset.kind=type;
 $('#close').hidden=type==='result';
 content.innerHTML=body;
 content.scrollTop=0;
 if(!popup.open) popup.showModal();
 else ($('#close').hidden ? content.querySelector('button'):$('#close')).focus();
}
function closePanel(){
 if(popup.dataset.kind==='result') return;
 popup.close();
 if(phase==='end') showResult();
}
popup.addEventListener('cancel',e=>{e.preventDefault(); closePanel()});
popup.addEventListener('click',e=>{
 if(e.target===popup){
  const r=popup.getBoundingClientRect();
  if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)closePanel();
 }
});
function openOptions(){
 const controls=[['clap','拍手声'],['voice','喊招声'],['ui','界面音效']];
 modal('声音设置',`<div class="settings">
 <label>游戏声音<input type="checkbox" id="enabled" role="switch" ${prefs.enabled?'checked':''}></label>
 ${controls.map(([k,label])=>`<label>${label}<input type="range" min="0" max="100" value="${Math.round(prefs[k]*100)}" data-volume="${k}"><output>${Math.round(prefs[k]*100)}%</output></label>`).join('')}
 <button class="secondary" id="listen">${icon('sound')} 试听喊招</button></div>`,'settings');
 $('#listen').disabled=!prefs.enabled;
}
content.addEventListener('input',({target})=>{
 if(target.id==='enabled'){
  prefs.enabled=target.checked;
  $('#listen').disabled=!prefs.enabled;
 }else if(target.dataset.volume){
  prefs[target.dataset.volume]=target.valueAsNumber/100;
  target.nextElementSibling.textContent=target.value+'%';
 }else return;
 syncSettings();
});

function rules(){
 const list=Object.entries(groups).map(([group,style])=>`<details open class="${style}"><summary>${group}</summary>
  ${ACTIONS.filter(a=>a.group===group).map(a=>`<div class="rule-row"><b>${a.name}</b><em>${a.cost?a.cost+' 饼':'免费'}</em><p>${a.desc}</p></div>`).join('')}
 </details>`).join('');
 modal('游戏规则',`<div class="rules">
 <p>每人从 <b>2 滴血、0 个饼</b> 开始。拍两下手，喊「波、波」，然后各选一招，同时揭晓。让对手的血量归零就能赢。</p>
 <h3>怎么出招</h3>
 <p><b>新手模式</b>不限时，能看到双方状态和历史。招式变灰表示饼不够。</p>
 <p><b>经典模式</b>只亮出当回合的招式，双方的血量、饼和储存武器都要自己记。超时或饼不够仍出招，直接判负。</p>
 <h3>电脑难度</h3>
 <p>两种模式都能选难度。<b>普通电脑</b>会观察你常出什么招，<b>进阶电脑</b>还会比较各招的胜算。每回合按键亮起前，电脑就已选好招式。</p>
 <p>两档电脑共用你最近 20 次出招的记忆。再来一局、回主页或切换模式都能保留，刷新页面后清空。</p>
 <h3>十二种招式</h3>${list}
 <h3>怎么结算</h3>
 <p><b>攻击先护自己。</b> 双方对攻时，攻击力相互抵消。轰对双枪，出双枪的一方扣 1 滴血。闪电不能抵消伤害。</p>
 <p><b>黑洞能存招。</b> 吸收的枪、双枪和轰可以叠加，一直保留到本局结束。下次用同一招自动先消耗储存，省下饼。对手也能再吸回去。</p>
 <p><b>同时结算。</b> 饼和血量都没有上限。只剩 0.5 滴血时，B 药包遇到枪，回血和伤害相抵，仍有 0.5 滴血。被秒杀时，血再多也会出局。</p>
 <p>双方同时出局或同时违规算平局。没有回合上限，也可以随时认输。</p>
 </div>`,'rules');
}
function recordText(record,i){
 const {actions,result}=record,p=result.state.players[i];
 return `<div><b>${i?'电脑':'我'} · ${moveName(actions[i])}</b><span>${result.events[i]}</span>
 <small>${p.hpUnits/2} 血　${p.biscuits} 饼　${inventory(p)}</small></div>`;
}
function showHistory(){
 if(classic())return;
 const rows=history.slice().reverse().map(r=>`<article><h3>第 ${r.state.round} 回合</h3>
 <div class="record">${recordText(r,0)}${recordText(r,1)}</div><p>${r.result.summary}</p></article>`).join('');
 modal('历史记录',rows||'<p class="empty">出完第一招，就能在这里回看对局。</p>','history');
}
function inventory(player){
 const items=Object.entries(player.inventory).filter(([,n])=>n).map(([key,n])=>moveName(key)+'×'+n);
 return items.length?'储存 '+items.join(' '):'暂无储存';
}
const order=['cake','pain','boast','med','knife','gun','dual','bmed','blast','lightning','guard','hole'];
function buildKeys(){
 $('#moves').innerHTML=order.map(id=>{
  const a=actions[id];
  return `<button class="key ${groups[a.group]}" data-move="${id}" style="--mobile:${ACTIONS.indexOf(a)}" disabled><span>${a.name}</span>${classic()?'':'<small></small>'}</button>`;
 }).join('');
}
function keys(open){
 $('#resign').disabled=!open;
 const legal=classic()?null:getLegalActions(state.players[0]);
 for(const b of $$('.key')){
  const a=actions[b.dataset.move];
  const short=legal&&!legal.includes(a.id);
  b.disabled=!open||!!short;
  if(classic()) continue;
  const stock=state.players[0].inventory[a.id];
  b.classList.toggle('unavailable',!!short);
  b.classList.toggle('stocked',!!stock);
  b.querySelector('small').textContent=stock?'用储存 · '+a.power/2+' 伤害':a.hint;
  b.title=short?'饼不足，还差 '+(a.cost-state.players[0].biscuits)+' 个饼':a.desc;
 }
}
function displayStats(old){
 sides.forEach((side,i)=>{
  const panel=side.querySelector('.stats');
  if(classic()){panel.replaceChildren();return}
  const p=state.players[i],before=old?.players[i];
  panel.innerHTML=`<div class="gauges">
   <span aria-label="血量 ${p.hpUnits/2}" class="${before&&before.hpUnits!==p.hpUnits?'changed':''}">${icon('heart')}${p.hpUnits/2}</span>
   <span aria-label="饼数 ${p.biscuits}" class="${before&&before.biscuits!==p.biscuits?'changed':''}"><img src="bing.svg" alt="">${p.biscuits}</span>
  </div><div class="stock ${before&&inventory(before)!==inventory(p)?'changed':''}">${inventory(p)}</div>`;
 });
}
function cancelTimers(){
 clearTimeout(stepTimer);clearInterval(ticker);
 deadline=0;
}
function displayRound(){
 $('#round').textContent='第 '+state.round+' 回合';
}
function beat(n){
 const el=$('#beat');
 el.textContent='波';
 el.className='wave'+n;
 sound.beat(n);
}
function startRound(){
 phase='ready';
 $('#announce').textContent='';
 displayRound();
 const decide=advanced()?chooseAdvancedAction:chooseAIAction;
 computerMove=decide(state,memory);
 $('#clock').hidden=true;
 $('#explain').textContent=classic()?'':history.at(-1)?.result.summary||'攒饼、进攻，还是先防一手？';
 if(classic())for(const s of sides)s.querySelector('.say').replaceChildren();
 $('#game').classList.remove('reveal');
 keys(false);
 beat(0);
 stepTimer=setTimeout(()=>{
  beat(1);
  stepTimer=setTimeout(()=>{
   phase='select';
   $('#beat').textContent='VS';
   $('#beat').className='';
   keys(true);
   if(classic()){
    deadline=Date.now()+prefs.seconds*1000;
    $('#clock').hidden=false;
    tick();ticker=setInterval(tick,70);
   }
  },120);
 },280);
}
function tick(){
 if(!deadline||phase!=='select')return;
 const remaining=deadline-Date.now();
 if(remaining<=0){submit(null);return}
 const clock=$('#clock');
 clock.classList.toggle('low',remaining<=1600);
 clock.textContent=Math.ceil(remaining/1000)+' 秒';
 clock.style.setProperty('--left',Math.min(100,remaining/10/prefs.seconds)+'%');
}
document.addEventListener('visibilitychange',tick);
window.addEventListener('pageshow',tick);
function submit(id){
 if(phase!=='select')return;
 if(deadline && Date.now()>=deadline)id=null;
 if(!classic()&&!getLegalActions(state.players[0]).includes(id))return;
 phase='reveal';
 cancelTimers();
 if(popup.open)popup.close();
 $('#clock').hidden=true;
 const pair=[id,computerMove],old=state,result=resolveRound(state,pair);
 const record={state,actions:pair,result};
 history.push(record);
 if(id){
  memory.push({state:old,actions:pair});
  if(memory.length>20)memory.shift();
 }
 state=result.state;
 keys(false);displayStats(old);
 const names=pair.map(moveName);
 sides.forEach((s,i)=>s.querySelector('.say').textContent=names[i]);
 $('#game').classList.add('reveal');
 $('#explain').textContent=classic()?'':result.summary;
 $('#announce').textContent=`我出${names[0]}，电脑出${names[1]}`;
 const delay=id?sound.shout(...pair):0;
 stepTimer=setTimeout(()=>{
  if(result.winner!==null)finish(result);
  else startRound();
 },delay);
}

let ending;
function finish(result){
 cancelTimers();
 phase='end';
 ending=result;
 keys(false);
 sound.result(result.winner==='draw'?'draw':result.winner===0?'win':'lose');
 showResult();
}
function showResult(){
 const r=ending;
 const win=r.winner===0;
 const title=win?'你赢了！':r.winner==='draw'?'平局':'你输了';
 const last=history.at(-1);
 const pair=last&&!r.resigned?`<div class="last-pair">你 · ${moveName(last.actions[0])} <i>VS</i> 电脑 · ${moveName(last.actions[1])}</div>`:'';
 modal(title,`<div class="ending"><div class="result-match">${modeName()} · ${opponentName()}</div><p>${r.reason}</p>${pair}
  <button class="primary" id="again">${icon('play')}再来一局</button>
  <div class="bottom-actions">${classic()?'':'<button id="review">回看记录</button>'}<button id="switch-mode">切换模式</button><button id="back-home">返回主页</button></div></div>`,'result');
}
function startGame(){
 cancelTimers();sound.stop();popup.close();
 state=createMatch();history=[];ending=null;
 $('#announce').textContent='';content.replaceChildren();$('#resign').disabled=true;
 document.body.classList.add('playing');
 $('#home').hidden=true;$('#game').hidden=false;
 $('#match-label').hidden=false;
 $('#mode-name').textContent=modeName();
 $('.cpu .name').textContent=opponentName();
 $('#game').classList.toggle('classic',classic());
 $('#game').classList.remove('reveal');
 $('#game [data-rules]').hidden=$('#past').hidden=$('#options').hidden=classic();
 for(const s of sides)s.querySelector('.say').replaceChildren();
 $('#explain').textContent='';$('#beat').textContent='';$('#clock').hidden=true;
 displayStats();displayRound();buildKeys();
 window.scrollTo(0,0);
 phase='init';
 stepTimer=setTimeout(startRound,150);
}
function goHome(changeMode){
 cancelTimers();sound.stop();popup.close();
 phase='home';state=null;history=[];ending=null;
 $('#announce').textContent='';
 document.body.classList.remove('playing');
 $('#game').hidden=$('#match-label').hidden=true;
 $('#home').hidden=$('#options').hidden=false;
 $('#moves').replaceChildren();
 content.replaceChildren();
 if(changeMode)prefs.mode=classic()?'beginner':'classic';
 syncSettings();window.scrollTo(0,0);
}
document.addEventListener('pointerdown',sound.unlock,{passive:true});
document.addEventListener('click',e=>{
 const b=e.target.closest('button');
 if(!b||b.disabled)return;
 sound.unlock();
 if(b.dataset.move){submit(b.dataset.move);return}
 if(b.id!=='toggle')sound.click();
 if(b.dataset.mode){prefs.mode=b.dataset.mode;syncSettings();return}
 if(b.dataset.difficulty){prefs.difficulty=b.dataset.difficulty;syncSettings();return}
 if(b.dataset.seconds){prefs.seconds=Number(b.dataset.seconds);syncSettings();return}
 if(b.hasAttribute('data-rules')){rules();return}
 switch(b.id){
  case 'start':case 'again':startGame();break;
  case 'toggle':prefs.enabled=!prefs.enabled;syncSettings();sound.click();break;
  case 'options':openOptions();break;
  case 'listen':sound.stop();sound.shout('dual','hole');break;
  case 'past':case 'review':showHistory();break;
  case 'resign':
   if(phase==='select')modal('确认认输？',`<div class="confirm"><p>这局将判负。${classic()?'倒计时仍在继续。':''}</p><div><button class="secondary" id="cancel">继续玩</button><button class="secondary danger" id="confirm">认输</button></div></div>`,'confirm');
   break;
  case 'confirm':if(phase==='select'){if(deadline && Date.now()>=deadline)submit(null);else finish({winner:1,reason:'你选择了认输',resigned:true})}break;
  case 'cancel':case 'close':closePanel();break;
  case 'switch-mode':goHome(true);break;
  case 'back-home':goHome(false);break;
 }
});


