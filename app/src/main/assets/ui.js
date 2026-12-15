'use strict';
// Navigation, own form controls, settings, theme editor and pairing sheets.
const el=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!=null)e.textContent=text;return e};
const button=(text,fn,cls)=>{const b=el('button',cls,text);b.type='button';b.onclick=()=>{feedback();fn(b)};return b};

function openSheet(title,...nodes){$('#shTitle').textContent=title;$('#shClose').className='ghost';$('#shBody').replaceChildren(...nodes);$('#sheet').hidden=false}
function closeSheet(){$('#sheet').hidden=true}
$('#shClose').onclick=closeSheet;

function segmented(options,value,change){const g=el('div','seg');g.setAttribute('role','radiogroup');
  options.forEach(([v,label])=>{const b=button(label,()=>{[...g.children].forEach(x=>x.setAttribute('aria-checked',x===b));change(v)});
    b.setAttribute('role','radio');b.setAttribute('aria-checked',v===value);b.dataset.v=v;g.append(b)});return g}
function row(label,control){const r=el('div','opt');r.append(el('span','',label),control);return r}
function toggle(label,key,after){const b=button('',()=>{S[key]=!S[key];b.setAttribute('aria-checked',S[key]);save();after&&after()},'switch');
  b.setAttribute('role','switch');b.setAttribute('aria-checked',S[key]);b.setAttribute('aria-label',label);b.dataset.key_=key;return row(label,b)}
function slider(label,min,max,step,get,set){const r=el('div','slide'),t=el('div','track'),knob=el('i');t.append(knob);r.append(el('span','',label),t);
  t.tabIndex=0;t.setAttribute('role','slider');t.setAttribute('aria-label',label);t.setAttribute('aria-valuemin',min);t.setAttribute('aria-valuemax',max);
  const show=v=>{knob.style.left=(v-min)/(max-min)*100+'%';t.setAttribute('aria-valuenow',v)};
  const put=v=>{v=Math.min(max,Math.max(min,Math.round((v-min)/step)*step+min));v=+v.toFixed(3);set(v);show(v)};
  const at=e=>{const b=t.getBoundingClientRect();put(min+(e.clientX-b.left)/b.width*(max-min))};
  t.onpointerdown=e=>{t.setPointerCapture(e.pointerId);at(e)};
  t.onpointermove=e=>{if(t.hasPointerCapture(e.pointerId))at(e)};
  t.onpointerup=()=>{save();feedback()};
  t.onkeydown=e=>{const d={ArrowLeft:-step,ArrowRight:step}[e.key];if(d){put(get()+d);save()}};
  show(get());return r}
const setting=(label,key,min,max,step,after)=>slider(label,min,max,step,()=>S[key],v=>{S[key]=v;after&&after()});

/* theme */
const rgb=h=>[1,3,5].map(i=>parseInt(h.slice(i,i+2),16));
const hex=a=>'#'+a.map(v=>Math.round(v).toString(16).padStart(2,'0')).join('');
function hsv2rgb(h,s,v){const f=n=>{const k=(n+h/60)%6;return 255*v*(1-s*Math.max(0,Math.min(k,4-k,1)))};return[f(5),f(3),f(1)]}
function rgb2hsv([r,g,b]){r/=255;g/=255;b/=255;const v=Math.max(r,g,b),d=v-Math.min(r,g,b);
  const h=!d?0:v===r?((g-b)/d+6)%6:v===g?(b-r)/d+2:(r-g)/d+4;return[h*60,v?d/v:0,v]}
function apply(){const st=document.documentElement.style;
  for(const k in S.colors)st.setProperty('--'+k,S.colors[k]);
  const [r,g,b]=rgb(S.colors.accent);st.setProperty('--onaccent',r*.299+g*.587+b*.114>140?'#14101f':'#ffffff');
  st.setProperty('--size',S.size);document.body.classList.toggle('lefty',S.lefty)}
function picker(name,label){
  let [h,s,v]=rgb2hsv(rgb(S.colors[name]));
  const wheel=el('div'),canvas=el('canvas'),dot=el('i'),code=el('div','code');wheel.id='wheel';wheel.append(canvas,dot);
  canvas.width=canvas.height=220;const ctx=canvas.getContext('2d');
  function paint(){const img=ctx.createImageData(220,220);
    for(let y=0;y<220;y++)for(let x=0;x<220;x++){const dx=x-110,dy=y-110,d=Math.hypot(dx,dy)/110;if(d>1)continue;
      const c=hsv2rgb((Math.atan2(dy,dx)*180/Math.PI+360)%360,d,v),i=(y*220+x)*4;img.data.set([...c,255],i)}
    ctx.putImageData(img,0,0)}
  function show(){const a=h*Math.PI/180;dot.style.left=(50+Math.cos(a)*s*50)+'%';dot.style.top=(50+Math.sin(a)*s*50)+'%';code.textContent=S.colors[name].toUpperCase()}
  function update(){S.colors={...S.colors,[name]:hex(hsv2rgb(h,s,v))};apply();show()}
  const at=e=>{const r=wheel.getBoundingClientRect(),x=(e.clientX-r.left)/r.width*2-1,y=(e.clientY-r.top)/r.height*2-1;
    h=(Math.atan2(y,x)*180/Math.PI+360)%360;s=Math.min(1,Math.hypot(x,y));update()};
  wheel.onpointerdown=e=>{wheel.setPointerCapture(e.pointerId);at(e)};
  wheel.onpointermove=e=>{if(wheel.hasPointerCapture(e.pointerId))at(e)};
  wheel.onpointerup=save;
  const bright=slider('Brightness',0,1,.01,()=>v,x=>{v=x;paint();update()});
  paint();show();openSheet(label,wheel,bright,code,button('Done',()=>{save();closeSheet();build()}));
}

/* key mapping picker */
const KEYNAMES=[...'abcdefghijklmnopqrstuvwxyz0123456789','space','enter','esc','tab','shift','ctrl','alt','win','up','down','left','right','backspace','delete','pgup','pgdn','home','end'];
function pickKey(control){const g=el('div','keys');g.style.gridTemplateColumns='repeat(6,1fr)';
  KEYNAMES.forEach(k=>g.append(button(k,()=>{S.map[control]=k;save();sendMap();closeSheet();build()})));openSheet('Key for '+control.replace('_',' '),g)}

function build(){
  const root=$('#settings'),top=root.parentElement.scrollTop;root.replaceChildren();
  let card;const h=t=>{card=el('div','card');card.append(el('h2','',t));root.append(card)},add=n=>card.append(n);
  h('Theme');
  const match=Object.keys(PRESETS).find(n=>JSON.stringify(PRESETS[n])===JSON.stringify(S.colors));
  add(segmented(Object.keys(PRESETS).map(n=>[n,n]),match,n=>{S.colors=clone(PRESETS[n]);save();apply();build()}));
  [['bg','Background'],['well','Panels'],['key','Keys'],['keyink','Key text'],['ink','Text'],['accent','Highlight']].forEach(([k,label])=>{
    const b=button('',()=>picker(k,label),'swatch');b.style.background=S.colors[k];b.setAttribute('aria-label','Change '+label);b.dataset.color=k;add(row(label,b))});
  add(setting('Gamepad size','size',.7,1.1,.05,apply));add(toggle('Left-handed','lefty',apply));
  h('Sound and touch');
  add(segmented([['click','Click'],['pop','Pop'],['arcade','Arcade'],['soft','Soft'],['off','Off']],S.sound,v=>{S.sound=v;save();feedback()}));
  add(setting('Volume','volume',0,100,5));add(toggle('Vibration','vibrate'));
  h('Mouse');
  add(setting('Touchpad speed','speed',4,40,1));add(setting('Scroll speed','scroll',.3,3,.1));
  add(setting('Air sensitivity','airSpeed',5,50,1));add(setting('Air smoothing','smooth',0,1,.05));
  add(toggle('Invert up and down','invert'));add(toggle('Tap to lock aiming','aimLock',()=>setAim(false)));
  h('Gamepad keys');
  add(el('p','','Used when the gamepad is set to Keys. Tap a key to change it.'));
  Object.keys(S.map).forEach(k=>add(row(k.replace('LS_','Left stick ').replace('_',' '),button(S.map[k],()=>pickKey(k),'small'))));
  root.append(button('Restore default settings',()=>{S=clone(DEF);save();apply();build();modes();sendMap()},'ghost'));
  root.parentElement.scrollTop=top;
}
function modes(){
  $('#mouseMode').replaceChildren(segmented([['normal','Normal Mouse'],['air','Air Mouse']],S.mouseMode,async v=>{S.mouseMode=v;save();showMouse();if(v==='air')await motion()}));
  $('#padMode').replaceChildren(segmented([[false,'Controller'],[true,'Keys']],S.asKeys,v=>{send({t:'release'});releaseAll();S.asKeys=v;save();sendMap()}));
  $('#airSens').replaceChildren(setting('Sensitivity','airSpeed',5,50,1,()=>{}));
  showMouse();
}
function showMouse(){$('#airBox').hidden=S.mouseMode!=='air';setAim(false)}

$$('nav button').forEach(b=>b.onclick=()=>{send({t:'release'});releaseAll();feedback();
  document.body.classList.toggle('settings',b.dataset.tab==='set');
  $$('nav button').forEach(x=>x.setAttribute('aria-selected',x===b));
  $$('section').forEach(s=>s.classList.toggle('show',s.id===b.dataset.tab));
  if(b.dataset.tab==='set')build();if(b.dataset.tab==='mouse')modes();fitKeyboard()});

/* pairing */
function askNetCode(){
  let value='';const out=el('div','code'),g=el('div','keys');
  const show=()=>out.textContent=value.padEnd(6,'_').split('').join(' ');
  [...LETTERS].forEach(c=>g.append(button(c,()=>{if(value.length<6){value+=c;show()}})));
  show();openSheet('Enter the pairing code',out,g,button('Delete',()=>{value=value.slice(0,-1);show()}),
    button('Connect',()=>{if(value.length!==6){toast('The code has 6 letters.');return}closeSheet();netConnect(value)}));
}
function showDevices(){
  const nodes=[];
  if($('#status').classList.contains('on'))nodes.push(button('Disconnect',()=>{closeSheet();disconnectAll()},'ghost'));
  nodes.push(button('Enter pairing code',askNetCode,'primary'));
  if(S.lastCode)nodes.push(button('Reconnect to '+S.lastCode,()=>{closeSheet();netConnect(S.lastCode)}));
  if(native){
    nodes.push(button('Let another device control this one',hostSheet),el('h2','','Bluetooth'),el('p','','Nothing to install on the other device.'));
    const list=JSON.parse(native.devices());
    if(!list.length)nodes.push(el('p','','No paired devices yet.'));
    list.forEach(d=>nodes.push(button(d.name,()=>{closeSheet();netStop();link='bt';native.connect(d.address)})));
    nodes.push(button('Pair a new Bluetooth device',()=>{closeSheet();netStop();link='bt';native.action('discover')}));
  }
  openSheet('Connect',...nodes);
}
function disconnectAll(){send({t:'release'});releaseAll();netStop();if(native)native.disconnect();$('#ping').textContent='';state('ready')}
$('#stSkip').onclick=()=>{$('#state').hidden=true};
$('#pair').onclick=showDevices;
let wide=false;$('#rotate').onclick=()=>{wide=!wide;native.landscape(wide)};
$('#stGo').onclick=()=>{if(action==='devices')showDevices();else if(action==='netcode')askNetCode();else if(action==='cancel'){netStop();state('ready')}else native.action(action)};

apply();modes();build();start();
