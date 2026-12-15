'use strict';
// Mouse, air mouse, keyboard and gamepad.

/* movement is added up and sent once per screen frame, so nothing queues */
let mx=0,my=0,sx=0,sy=0,frame=0;const sticks={};
function flush(){frame=0;
  if(mx||my){send({t:'move',x:+mx.toFixed(2),y:+my.toFixed(2)});mx=my=0}
  if(sx||sy){send({t:'scroll',x:+sx.toFixed(3),y:+sy.toFixed(3)});sx=sy=0}
  for(const s in sticks){send({t:'stick',s,...sticks[s]});delete sticks[s]}}
const queue=()=>{frame=frame||requestAnimationFrame(flush)};
const move=(x,y)=>{mx+=x;my+=y;queue()};

/* press and hold buttons, any number of fingers */
const holding=new Map();
const msg=(el,d)=>{const x=el.dataset;return x.m?{t:'mouse',b:x.m,d}:x.g?{t:'pad',b:x.g,d}:x.trig?{t:'trigger',s:x.trig,d}:x.k?{t:'key',k:x.k,d}:null};
function press(el){el.addEventListener('pointerdown',e=>{e.preventDefault();try{el.setPointerCapture(e.pointerId)}catch(_){}
    holding.set(e.pointerId,el);el.classList.add('down');send(msg(el,true));feedback()});
  const lift=e=>{if(holding.get(e.pointerId)!==el)return;holding.delete(e.pointerId);el.classList.remove('down');send(msg(el,false))};
  ['pointerup','pointercancel','lostpointercapture'].forEach(n=>el.addEventListener(n,lift))}
$$('[data-m],[data-g],[data-trig]').forEach(press);
/* remote buttons sit in a scrolling page, so they fire on tap */
$$('#remote [data-k]').forEach(b=>b.addEventListener('click',()=>{tap(b.dataset.k);feedback()}));

/* touchpad and scroll strip */
function surface(el,scrollOnly){
  const pts=new Map();let moved=0,start=0,most=0;
  el.onpointerdown=e=>{el.setPointerCapture(e.pointerId);if(!pts.size){moved=0;most=0;start=Date.now()}pts.set(e.pointerId,[e.clientX,e.clientY]);most=Math.max(most,pts.size)};
  el.onpointermove=e=>{const p=pts.get(e.pointerId);if(!p)return;const dx=e.clientX-p[0],dy=e.clientY-p[1];pts.set(e.pointerId,[e.clientX,e.clientY]);moved+=Math.abs(dx)+Math.abs(dy);
    if(scrollOnly||pts.size>1){sy-=dy*S.scroll/18/pts.size;sx+=dx*S.scroll/30/pts.size;queue()}
    else{const k=S.speed/10*(1+Math.min(Math.hypot(dx,dy)/25,1.2));move(dx*k,dy*k)}};
  el.onpointerup=el.onpointercancel=e=>{pts.delete(e.pointerId);
    if(!pts.size&&!scrollOnly&&e.type==='pointerup'&&moved<8&&Date.now()-start<300){flush();const b=most>1?'right':'left';send({t:'mouse',b,d:true});send({t:'mouse',b,d:false});feedback()}};
}
surface($('#track'));surface($('#scroll'),true);

/* air mouse: follow where the top of the phone points */
const RAD=Math.PI/180;
const air={aiming:false,last:null,px:0,py:0,sensed:false,listening:false,samples:null};
// Azimuth and elevation in degrees. Roll does not change them.
function pointing(e){const a=e.alpha*RAD,b=e.beta*RAD,x=-Math.sin(a)*Math.cos(b),y=Math.cos(a)*Math.cos(b),z=Math.sin(b);
  return{az:Math.atan2(x,y)/RAD,el:Math.asin(Math.max(-1,Math.min(1,z)))/RAD}}
const wrap=d=>((d%360)+540)%360-180;
function orient(e){
  if(e.alpha==null||e.beta==null)return;
  air.sensed=true;
  const now=pointing(e),last=air.last;air.last=now;
  if(!last)return;
  let yaw=wrap(now.az-last.az)*Math.cos(now.el*RAD),pitch=now.el-last.el;
  if(air.samples){air.samples.push(Math.hypot(yaw,pitch));return}
  if(!air.aiming)return;
  if(Math.abs(yaw)>25||Math.abs(pitch)>25)return;          // sensor jump
  const mag=Math.hypot(yaw,pitch),gate=mag<S.dead?mag/S.dead*.25:1;   // damp hand tremor
  air.px+=yaw*gate*S.airSpeed;air.py+=(S.invert?1:-1)*pitch*S.airSpeed*gate;
  // Slow moves are smoothed, fast ones pass straight through. Nothing is lost.
  const f=Math.min(1,1-S.smooth*.85+mag/2);
  const ox=air.px*f,oy=air.py*f;air.px-=ox;air.py-=oy;
  if(Math.abs(ox)+Math.abs(oy)>.01)move(ox,oy);
}
async function motion(){
  if(air.listening)return true;
  const D=window.DeviceOrientationEvent;
  if(!D){toast('No motion sensor. Use the touchpad.');return false}
  // iOS needs permission. The Android app never does, so it carries on and relies on the data check below.
  if(D.requestPermission&&await D.requestPermission().catch(()=>'no')!=='granted'&&!native){toast('Allow motion access, then try again.');return false}
  addEventListener('deviceorientation',orient);air.listening=true;
  setTimeout(()=>{if(!air.sensed)toast('No motion sensor data. Use the touchpad.')},2000);
  return true;
}
function setAim(on){air.aiming=on;air.last=null;air.px=air.py=0;$('#aim').classList.toggle('down',on);
  $('#aim').textContent=S.aimLock?(on?'Aiming. Tap to stop':'Tap to start aiming'):'Hold to aim'}
const aim=$('#aim');
// iOS only grants motion access from a finished tap, not from a finger going down.
const mustAsk=()=>!air.listening&&!!window.DeviceOrientationEvent?.requestPermission;
aim.addEventListener('click',async()=>{if(mustAsk()&&await motion())toast('Motion is on. Hold to aim.')});
aim.addEventListener('pointerdown',async e=>{try{aim.setPointerCapture(e.pointerId)}catch(_){}feedback();if(mustAsk())return;
  if(S.aimLock){if(await motion())setAim(!air.aiming);return}
  air.wanted=true;if(await motion()&&air.wanted)setAim(true)});
['pointerup','pointercancel','lostpointercapture'].forEach(n=>aim.addEventListener(n,()=>{air.wanted=false;if(!S.aimLock&&air.aiming)setAim(false)}));
$('#recenter').onclick=()=>{air.last=null;air.px=air.py=0;feedback();
  if(link!=='bt'){send({t:'recenter'});toast('Cursor moved to the middle.')}else toast('Aim reset. Over Bluetooth the cursor stays where it is.')};
$('#calibrate').onclick=async()=>{if(!await motion())return;setAim(false);toast('Hold the phone still for 2 seconds.');
  air.last=null;air.samples=[];
  setTimeout(()=>{const s=air.samples.sort((a,b)=>a-b);air.samples=null;
    if(s.length<10){toast('Calibration failed: no sensor data.');return}
    const n=s[Math.floor(s.length*.9)];
    if(n>.5){toast('The phone moved. Put it down and try again.');return}
    S.dead=Math.max(.01,Math.min(.15,n*1.5));save();toast('Calibrated.')},2000)};

/* keyboard: [label, key, width in units, shifted label] */
const L=s=>[...s].map(c=>[c.toUpperCase(),c,1]);
const N=(s,up)=>[...s].map((c,i)=>[c,c,1,up[i]]);
const ROWS=[
  [['Esc','esc',1],...Array.from({length:12},(_,i)=>['F'+(i+1),'f'+(i+1),1]),['PrtSc','prtsc',1],['Ins','insert',1],['Del','delete',1]],
  [...N('`1234567890-=','~!@#$%^&*()_+'),['⌫','backspace',2],['Home','home',1]],
  [['Tab','tab',1.5],...L('qwertyuiop'),...N('[]','{}'),['\\','\\',1.5,'|'],['PgUp','pgup',1]],
  [['Caps','caps',1.75],...L('asdfghjkl'),...N(";'",':"'),['Enter','enter',2.25],['PgDn','pgdn',1]],
  [['Shift','shift',2.25],...L('zxcvbnm'),...N(',./','<>?'),['Shift','shift',1.75],['↑','up',1],['End','end',1]],
  [['Ctrl','ctrl',1.25],['Win','win',1.25],['Alt','alt',1.25],['','space',6.25],['Alt','alt',1],['Win','win',1],['Ctrl','ctrl',1],['←','left',1],['↓','down',1],['→','right',1]]];
const MODS=['shift','ctrl','alt','win'];
const mods={};                 // name -> {finger, used, latched}
const downKeys=new Map();      // pointer -> {name, timer, button}
let caps=false;
ROWS.forEach(row=>{const r=document.createElement('div');r.className='kr';
  row.forEach(([label,name,w,up])=>{const cell=document.createElement('div');cell.className='cell';cell.style.flex=`${w} ${w} 0`;
    const b=document.createElement('button');b.className='kc'+(label.length===1&&!up?' big':'')+(name.length>1&&name!=='space'?' mod':'')+(name==='enter'?' enter':'');b.dataset.key=name;b.setAttribute('aria-label',label||'Space');
    if(up){const s=document.createElement('small');s.textContent=up;b.append(s,document.createTextNode(label))}else b.textContent=label;
    cell.append(b);r.append(cell);keyEvents(b,name)});
  $('#kb').append(r)});
function paintMods(){MODS.forEach(n=>$$(`[data-key="${n}"]`).forEach(b=>b.setAttribute('aria-pressed',!!mods[n])));
  $$('[data-key="caps"]').forEach(b=>b.setAttribute('aria-pressed',caps))}
function keyEvents(b,name){
  b.addEventListener('pointerdown',e=>{e.preventDefault();try{b.setPointerCapture(e.pointerId)}catch(_){}feedback();b.classList.add('down');
    if(MODS.includes(name)){
      if(mods[name]&&mods[name].latched){send({t:'key',k:name,d:false});delete mods[name];downKeys.set(e.pointerId,{b})}
      else{send({t:'key',k:name,d:true});mods[name]={used:false,latched:false};downKeys.set(e.pointerId,{name,b,mod:true})}
      paintMods();return}
    Object.values(mods).forEach(m=>m.used=true);
    send({t:'key',k:name,d:true});const k={name,b};downKeys.set(e.pointerId,k);
    if(link!=='bt'&&!['caps','esc','prtsc'].includes(name))          // computers do not repeat for us
      k.timer=setTimeout(()=>k.timer=setInterval(()=>{send({t:'key',k:name,d:false});send({t:'key',k:name,d:true})},50),450);
    if(name==='caps'){caps=!caps;paintMods()}});
  const lift=e=>{const k=downKeys.get(e.pointerId);if(!k||k.b!==b)return;downKeys.delete(e.pointerId);b.classList.remove('down');
    clearTimeout(k.timer);clearInterval(k.timer);
    if(!k.name)return;
    if(k.mod){const m=mods[k.name];if(!m)return;
      if(m.used){send({t:'key',k:k.name,d:false});delete mods[k.name]}else m.latched=true}   // tap keeps it on
    else{send({t:'key',k:k.name,d:false});
      for(const n in mods)if(mods[n].latched){send({t:'key',k:n,d:false});delete mods[n]}}
    paintMods()};
  ['pointerup','pointercancel','lostpointercapture'].forEach(n=>b.addEventListener(n,lift));
}
function fitKeyboard(){const w=$('#kbwrap');if(!w.clientWidth)return;
  $('#kb').style.setProperty('--u',Math.floor(Math.min((w.clientWidth-4)/16.15,w.clientHeight/6.1)*10)/10+'px')}
new ResizeObserver(fitKeyboard).observe($('#kbwrap'));

/* phone keyboard: send only what changed, so autocorrect works */
let typed='';
$('#type').oninput=e=>{const v=e.target.value,a=[...typed],b=[...v];let i=0;while(i<a.length&&a[i]===b[i])i++;
  for(let n=i;n<a.length;n++)tap('backspace');
  b.slice(i).join('').split(/(\n)/).forEach(s=>{if(s==='\n')tap('enter');else if(s)send({t:'text',s})});
  typed=v};

/* analog sticks */
const stickResets=[];
$$('.stick').forEach(el=>{let id=null;const knob=el.firstElementChild,s=el.dataset.s;
  function put(x,y){knob.style.transform=`translate(${x*el.clientWidth*.3}px,${y*el.clientWidth*.3}px)`;sticks[s]={x:+x.toFixed(2),y:+(-y).toFixed(2)};queue()}
  function at(e){const r=el.getBoundingClientRect(),R=r.width*.36;let x=(e.clientX-r.left-r.width/2)/R,y=(e.clientY-r.top-r.height/2)/R;const n=Math.hypot(x,y);if(n>1){x/=n;y/=n}put(x,y)}
  el.onpointerdown=e=>{if(id!==null)return;id=e.pointerId;el.setPointerCapture(id);feedback();at(e)};
  el.onpointermove=e=>{if(e.pointerId===id)at(e)};
  el.onpointerup=el.onpointercancel=el.onlostpointercapture=e=>{if(e.pointerId===id){id=null;put(0,0);flush()}};
  stickResets.push(()=>{id=null;knob.style.transform=''})});

/* direction pad: one surface, so you can slide and press diagonals */
const dpad=$('#dpad');let dirs=new Set(),dId=null;
function setDirs(next){for(const d of ['UP','DOWN','LEFT','RIGHT']){const on=next.has(d);
    if(on!==dirs.has(d)){send({t:'pad',b:d,d:on});dpad.querySelector(`[data-d=${d}]`).classList.toggle('down',on);if(on)feedback()}}
  dirs=next}
function dirAt(e){const r=dpad.getBoundingClientRect(),x=(e.clientX-r.left)/r.width-.5,y=(e.clientY-r.top)/r.height-.5,n=new Set();
  if(Math.hypot(x,y)>.08){const a=Math.atan2(y,x)/RAD;
    if(a>-157.5&&a<-22.5)n.add('UP');if(a>22.5&&a<157.5)n.add('DOWN');if(Math.abs(a)>112.5)n.add('LEFT');if(Math.abs(a)<67.5)n.add('RIGHT')}
  setDirs(n)}
dpad.onpointerdown=e=>{if(dId!==null)return;dId=e.pointerId;dpad.setPointerCapture(dId);dirAt(e)};
dpad.onpointermove=e=>{if(e.pointerId===dId)dirAt(e)};
dpad.onpointerup=dpad.onpointercancel=dpad.onlostpointercapture=e=>{if(e.pointerId===dId){dId=null;setDirs(new Set())}};

/* let go of everything */
function releaseAll(){
  downKeys.forEach(k=>{clearTimeout(k.timer);clearInterval(k.timer)});downKeys.clear();holding.clear();
  for(const n in mods)delete mods[n];paintMods();
  dId=null;dirs=new Set();mx=my=sx=sy=0;for(const s in sticks)delete sticks[s];
  stickResets.forEach(f=>f());$$('.down').forEach(e=>e.classList.remove('down'));setAim(false)}
document.addEventListener('visibilitychange',()=>{if(document.hidden){send({t:'release'});releaseAll()}});
document.addEventListener('contextmenu',e=>e.preventDefault());
