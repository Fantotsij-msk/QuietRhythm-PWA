'use strict';
const $=s=>document.querySelector(s), modes={rhythm:{i:3,o:3},buteyko:{i:3,o:4,p:1},free:null};
const $phase=$('#phase'),hint=$('#phasehint'),canvas=$('#cloud'),ctx=canvas.getContext('2d');
const reduce=matchMedia('(prefers-reduced-motion: reduce)').matches;
let ambientEnabled=true, sound=true, mode='rhythm', minutes=5;
let state='idle', offset=0, started=0, lastPhase='', wake=null;
let usingAudio=false, attempt=0, nextCue=0, signalSeen=false, expectedSignal=false;
let frameHandle=0, lastPaint=0;
const engine = new PracticeSound();
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v)), smooth=x=>(1-Math.cos(Math.PI*clamp(x,0,1)))/2;
function frameAt(t,pattern){
 if(!pattern)return {name:'free',amount:.5,pos:0,duration:0};
 const {i,o,p=0}=pattern,pos=t%(i+o+p);
 if(pos<i)return {name:'in',amount:smooth(pos/i),pos,duration:i};
 if(pos<i+o)return {name:'out',amount:1-smooth((pos-i)/o),pos:pos-i,duration:o};
 return {name:'hold',amount:0,pos:pos-i-o,duration:p};
}

function clock() {
  return usingAudio ? engine.context.currentTime : performance.now()/1000;
}
function elapsed() {
  return Math.min(minutes*60, offset+(state==='running' ? Math.max(0,clock()-started) : 0));
}
const format=t=>{t=Math.max(0,Math.floor(t));return Math.floor(t/60)+':'+String(t%60).padStart(2,'0')};
let W=0,H=0;function resize(){const rect=canvas.getBoundingClientRect(),dpr=Math.min(devicePixelRatio||1,1.75);W=rect.width;H=rect.height;canvas.width=Math.round(W*dpr);canvas.height=Math.round(H*dpr);ctx.setTransform(dpr,0,0,dpr,0,0)}
new ResizeObserver(()=>{resize();lastPaint=0;requestFrame()}).observe(canvas);resize();
let seed=92833;function rnd(){seed=(Math.imul(seed,1664525)+1013904223)|0;return(seed>>>0)/4294967296}
const pts=Array.from({length:reduce?180:1150},()=>({a:rnd()*Math.PI*2,r:Math.sqrt(rnd()),z:rnd()*2-1,w:rnd()*2+.2,p:rnd()*6.28,alpha:rnd()*.65+.12,sz:rnd()*1.35+.25}));
function paint(time,amount){
 if(!W||!H)return;ctx.clearRect(0,0,W,H);const x=W/2,y=H/2,stretch=clamp(H/W,.90,1.42),r=Math.min(W*.47,H*.47/stretch)*(.67+amount*.33),t=reduce?0:time/1000;
 let g=ctx.createRadialGradient(x,y,0,x,y,r*1.35);g.addColorStop(0,'rgba(76,144,131,.06)');g.addColorStop(.46,'rgba(80,161,146,.115)');g.addColorStop(.72,'rgba(72,152,138,.12)');g.addColorStop(1,'rgba(30,75,79,0)');ctx.fillStyle=g;ctx.fillRect(0,0,W,H);
 ctx.globalCompositeOperation='lighter';
 for(const p of pts){const a=p.a+t*.085+Math.sin(t*.2+p.p)*.12,warp=1+.13*Math.sin(a*3+t*.32+p.z*2)+.09*Math.cos(a*5-t*.2),rad=r*(.48+.52*p.r)*warp;const dx=Math.cos(a)*rad+Math.sin(t*.31+p.p)*p.z*6,dy=Math.sin(a)*rad*stretch+Math.cos(t*.25+p.p)*p.z*6;
 const fade=.48+.52*Math.sin(p.p+t*.45)**2;ctx.fillStyle='rgba('+ (p.z>.55?'181,223,199':'93,182,169')+','+(p.alpha*fade*.76)+')';ctx.beginPath();ctx.arc(x+dx,y+dy,p.sz,0,6.283);ctx.fill();}
 ctx.globalCompositeOperation='source-over';
}
function phase(f){
 const name=f.name;if(name===lastPhase)return;lastPhase=name;
 const texts={in:['Вдох','Мягко, без усилия'],out:['Выдох','Отпусти напряжение'],hold:['Пауза','Вдохни раньше, если нужно'],free:['Дыши свободно','Наблюдай за дыханием']};
 if(texts[name]){[$phase.textContent,hint.textContent]=texts[name];document.querySelector('.phase').dataset.kind=name;}
}
function timing(t){$('#progress').style.width=100*t/(minutes*60)+'%';$('#elapsed').textContent=format(t);$('#remaining').textContent=format(Math.ceil(minutes*60-t))}

async function acquireWake() {
  if (!navigator.wakeLock || wake || document.hidden || state!=='running') return;
  const session=attempt;
  try {
    const lock=await navigator.wakeLock.request('screen');
    if (session!==attempt || state!=='running') return lock.release();
    wake=lock;
    lock.addEventListener('release',()=>{if(wake===lock)wake=null});
  } catch { /* iOS may decline, for example in Low Power Mode. */ }
}
function releaseWake() {
  if(wake) wake.release().catch(()=>{});
  wake=null;
}
function ui(){$('#practice-summary').textContent=({rhythm:'Ритм',buteyko:'Бутейко',free:'Свободное'})[mode]+' · '+minutes+' мин';const active=state==='running'||state==='paused'||state==='starting';document.body.classList.toggle('active',active);$('#setup').hidden=active;$('#custom-settings').hidden=mode==='free';$('#pause-control').hidden=mode!=='buteyko';$('#pause-note').hidden=mode!=='buteyko';$('#custom-grid').classList.toggle('two-phases',mode==='rhythm');$('#stop').hidden=!active;$('#start').innerHTML=state==='starting'?'Подготовка звука…':state==='running'?'Пауза <span class="play">Ⅱ</span>':state==='paused'?'Продолжить <span class="play">▶</span>':'Начать практику <span class="play">▶</span>';if(state==='idle'){$('#overline').textContent='ПРОСТРАНСТВО ДЛЯ СЕБЯ';$('#heading').textContent='Просто дыши.';$('#subtitle').textContent='На несколько минут оставь всё остальное.';$phase.textContent='В своём ритме';hint.textContent='Без усилий';}else if(state==='done'){$('#overline').textContent='ПРАКТИКА ЗАВЕРШЕНА';$('#heading').textContent='Останься в тишине.';$('#subtitle').textContent='Возвращайся к обычному дыханию.';$phase.textContent='Готово';hint.textContent='Побудь немного с собой';}else{$('#overline').textContent='ТВОЁ ВРЕМЯ';$('#heading').textContent=state==='paused'?'Побудь в тишине.':'Здесь и сейчас.';$('#subtitle').textContent=state==='paused'?'Продолжи, когда будешь готов.':'Тебе не нужно спешить.';if(state==='paused'){document.querySelector('.phase').dataset.kind='';$phase.textContent='Сеанс на паузе';hint.textContent='Дыши как удобно'}}}

const status=$('#status');
let noticeTimer;
function notice(message, retry, temporary=false) {
  clearTimeout(noticeTimer);
  status.hidden=!message;
  status.textContent=message;
  if (retry) {
    const button=document.createElement('button');
    button.textContent='Повторить';
    button.onclick=retry;
    status.append(' ',button);
  }
  if(temporary) noticeTimer=setTimeout(()=>notice(''),3500);
}
function freeze(to) {
  offset=elapsed();
  state=to;
  attempt++;
  engine.stop();
  releaseWake();
  timing(offset);
  ui();
  requestFrame();
}
function pause() {
  if(state==='running'||state==='starting') freeze('paused');
}
function finish(natural) {
  freeze('done');
  if(natural) offset=minutes*60;
  timing(offset);
  lastPhase='';
}
function reset() {
  state='idle';
  offset=0;
  lastPhase='';
  timing(0);
  ui();
  requestFrame();
}
function schedule(t) {
  const pattern=modes[mode];
  if(!usingAudio || !pattern || nextCue>t+.3 || nextCue>=minutes*60) return;
  const position=Math.max(t,nextCue);
  const frame=frameAt(position,pattern);
  engine.cue(frame,started+position-offset,minutes*60-position);
  nextCue=position+frame.duration-frame.pos;
}
async function start() {
  if(state==='running'||state==='starting') return pause();
  if(state!=='paused') offset=0;
  const session=++attempt;
  const pattern=modes[mode];
  const background=sound && ambientEnabled && +$('#music-volume').value>0;
  const breathing=sound && pattern && +$('#volume').value>0;
  usingAudio=Boolean(background||breathing);
  state='starting';
  notice('');
  ui();
  if(usingAudio && !window.AudioContext && !window.webkitAudioContext) {
    pause();
    notice('Звук недоступен. Откройте в Safari или выключите звук в настройках.');
    return;
  }
  try {
    if(usingAudio) {
      const ready=engine.open();
      let timeout;
      try {
        await Promise.race([ready,new Promise((_,reject)=>{
          timeout=setTimeout(()=>reject(new Error('Audio start timeout')),4500);
        })]);
      } finally { clearTimeout(timeout); }
      await engine.prepare(pattern,background);
      if(session!==attempt) return;
      if(engine.context.state!=='running') throw new Error('Audio interrupted');
      engine.setLevel(engine.music,+$('#music-volume').value);
      engine.setLevel(engine.breath,+$('#volume').value);
    }
    if(session!==attempt) return;
    started=clock()+(usingAudio ? .04 : 0);
    nextCue=offset;
    lastPhase='';
    signalSeen=false;
    expectedSignal=usingAudio;
    state='running';
    if(background) engine.startMusic(started,offset,minutes*60-offset);
    schedule(offset);
    ui();
    requestFrame();
    acquireWake();
  } catch {
    if(session!==attempt) return;
    pause();
    notice('Не удалось запустить звук. Нажмите «Продолжить».');
  }
}
engine.onInterrupt=()=>{
  if(state==='running' && usingAudio) {
    pause();
    notice('Звук прерван. Нажмите «Продолжить».');
  }
};
$('#start').addEventListener('click',start);$('#stop').addEventListener('click',()=>finish(false));
document.querySelectorAll('[data-mode]').forEach(b=>b.onclick=()=>{mode=b.dataset.mode;document.querySelectorAll('[data-mode]').forEach(x=>{x.classList.toggle('selected',x===b);x.setAttribute('aria-pressed',String(x===b))});try{localStorage.setItem('quiet-rhythm-mode-v5',mode)}catch{}renderCustom();reset()});
document.querySelectorAll('[data-min]').forEach(b=>b.onclick=()=>{minutes=Number(b.dataset.min);save();document.querySelectorAll('[data-min]').forEach(x=>{x.classList.toggle('selected',x===b);x.setAttribute('aria-pressed',String(x===b))});reset()});

function updateAudio() {
  $('#sound').setAttribute('aria-pressed',String(sound));
  $('#soundtext').textContent=sound?'Звук включён':'Звук выключен';
  $('#ambient-toggle').setAttribute('aria-pressed',String(ambientEnabled));
  $('#ambient-toggle').textContent=ambientEnabled?'Фон: вкл.':'Фон: выкл.';
}
function changeMix() {
  updateAudio();
  save();
  if(state==='running'||state==='starting') {
    pause();
    start();
  }
}
$('#sound').onclick=()=>{ sound=!sound; changeMix(); };
$('#ambient-toggle').onclick=()=>{ ambientEnabled=!ambientEnabled; changeMix(); };
for(const [id,label,channel] of [['volume','volume-value','breath'],['music-volume','music-value','music']]) {
  const slider=$('#'+id);
  slider.oninput=()=>{
    engine.setLevel(engine[channel],+slider.value);
    $('#'+label).textContent=Math.round(+slider.value*100)+'%';
    if(state==='running') {
      expectedSignal=sound && (ambientEnabled && +$('#music-volume').value>0 || modes[mode] && +$('#volume').value>0);
      if(expectedSignal && !usingAudio) changeMix();
      else if(channel==='music' && ambientEnabled && sound && +slider.value>0 && ![...engine.sources].some(s=>s.output===engine.music)) changeMix();
      else if(channel==='breath' && sound && modes[mode] && +slider.value>0 && !engine.buffers.has(engine.file('in',modes[mode].i))) changeMix();
    }
    save();
  };
}
$('#settings-open').onclick=()=>$('#settings').showModal();$('#settings').addEventListener('click',e=>{if(e.target===$('#settings')){let r=e.target.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)e.target.close()}});$('#about').onclick=()=>{pause();$('#settings').close();$('#info').showModal()};$('#info').addEventListener('close',()=>$('#settings').showModal());if($('#install'))$('#install').onclick=()=>{pause();$('#settings').close();$('#installinfo').showModal()};document.querySelectorAll('.close').forEach(b=>b.onclick=()=>b.closest('dialog').close());
document.addEventListener('visibilitychange',()=>{if(document.hidden)pause()});

window.addEventListener('pagehide',pause);
document.addEventListener('visibilitychange',()=>{
  if(!document.hidden) requestFrame();
});
function requestFrame() {
  if(!frameHandle && !document.hidden) frameHandle=requestAnimationFrame(tick);
}
function tick(now) {
  frameHandle=0;
  if(document.hidden) return;
  let amount=.48;
  if(state==='running') {
    const t=elapsed();
    if(t>=minutes*60) finish(true);
    else {
      const f=frameAt(t,modes[mode]);
      amount=f.amount;
      phase(f);
      schedule(t);
      timing(t);
      if(expectedSignal && !signalSeen) {
        signalSeen=engine.hasSignal();
        if(!signalSeen && clock()-started>6 && f.name!=='hold') {
          pause();
          notice('Нет звукового сигнала. Нажмите «Продолжить».');
        }
      }
    }
  } else if(state==='paused') amount=frameAt(offset,modes[mode]).amount;
  else if(!reduce) amount=.44+.10*Math.sin(now/2200);
  const active=state==='running';
  if(!lastPaint || now-lastPaint>=(active?30:65)) {
    paint(now,amount);
    lastPaint=now;
  }
  if(active || (!reduce && state!=='paused')) requestFrame();
}
const bounds={i:[2,6],o:[2,6],p:[0,5]};
const defaults={rhythm:{i:3,o:3},buteyko:{i:3,o:4,p:1}};
const keys={rhythm:'quiet-rhythm-rhythm-v5',buteyko:'quiet-rhythm-custom-v2'};
for(const name of Object.keys(defaults)){
 try{const saved=JSON.parse(localStorage.getItem(keys[name])||'null');if(saved)for(const k of Object.keys(defaults[name]))if(Number.isInteger(saved[k]))modes[name][k]=clamp(saved[k],...bounds[k]);}catch{}
}
try{const savedMode=localStorage.getItem('quiet-rhythm-mode-v5');if(savedMode&&Object.hasOwn(modes,savedMode))mode=savedMode}catch{}
document.querySelectorAll('[data-mode]').forEach(x=>{x.classList.toggle('selected',x.dataset.mode===mode);x.setAttribute('aria-pressed',String(x.dataset.mode===mode))});
function renderCustom(){
 $('#rhythm-summary').textContent=modes.rhythm.i+' / '+modes.rhythm.o+' с';
 $('#custom-summary').textContent=modes.buteyko.i+' / '+modes.buteyko.o+' / '+modes.buteyko.p+' с';
 if(mode==='free')return;
 const custom=modes[mode];
 for(const k of Object.keys(bounds)){
 const value=custom[k]??0;
 $('#value-'+k).textContent=value+' с';
 document.querySelectorAll('[data-phase="'+k+'"]').forEach(b=>b.disabled=Number(b.dataset.step)<0?value<=bounds[k][0]:value>=bounds[k][1]);
 }
 $('#cycle-preview').querySelectorAll('span').forEach((el,i)=>{const v=[custom.i,custom.o,custom.p??0][i];el.style.flex=String(v);el.hidden=v===0});
 try{localStorage.setItem(keys[mode],JSON.stringify(custom))}catch{}
}
document.querySelectorAll('[data-phase]').forEach(b=>b.onclick=()=>{const k=b.dataset.phase;if(mode==='free'||!(k in modes[mode]))return;const custom=modes[mode];custom[k]=clamp(custom[k]+Number(b.dataset.step),...bounds[k]);renderCustom()});
$('#reset-pattern').onclick=()=>{if(mode==='free')return;Object.assign(modes[mode],defaults[mode]);renderCustom()};
const brightness=$('#text-brightness');
function applyBrightness(v){v=clamp(Number(v),0,100);brightness.value=String(v);document.querySelector('.phase').style.setProperty('--text-brightness',String(v/100));$('#brightness-value').textContent=v+'%';try{localStorage.setItem('quiet-rhythm-brightness-v5',String(v))}catch{}}
let savedBrightness=100;try{const value=localStorage.getItem('quiet-rhythm-brightness-v5');if(value!==null&&Number.isFinite(Number(value)))savedBrightness=Number(value)}catch{}
brightness.addEventListener('input',e=>applyBrightness(e.target.value));

function save() {
  try {
    localStorage.setItem('quiet-rhythm-pwa-v1',JSON.stringify({
      minutes,sound,ambientEnabled,breath:+$('#volume').value,music:+$('#music-volume').value
    }));
  } catch { notice('Настройки доступны до закрытия приложения.',null,true); }
}
try {
  const saved=JSON.parse(localStorage.getItem('quiet-rhythm-pwa-v1')||'{}');
  if([3,5,10].includes(saved.minutes)) minutes=saved.minutes;
  if(typeof saved.sound==='boolean') sound=saved.sound;
  if(typeof saved.ambientEnabled==='boolean') ambientEnabled=saved.ambientEnabled;
  for(const [key,id,label] of [['breath','volume','volume-value'],['music','music-volume','music-value']]) {
    if(Number.isFinite(saved[key])) {
      const value=clamp(saved[key],0,1);
      $('#'+id).value=value;
      $('#'+label).textContent=Math.round(value*100)+'%';
    }
  }
} catch {}
document.querySelectorAll('[data-min]').forEach(button=>{
  const selected=Number(button.dataset.min)===minutes;
  button.classList.toggle('selected',selected);
  button.setAttribute('aria-pressed',String(selected));
});
updateAudio();
applyBrightness(savedBrightness);
renderCustom();
ui();
timing(0);
requestFrame();
