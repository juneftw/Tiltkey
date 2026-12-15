'use strict';
// Settings, connection and states.
const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const native=window.TiltkeyNative;
const DEFMAP={A:'space',B:'shift',X:'e',Y:'r',LB:'q',RB:'f',LT:'ctrl',RT:'enter',START:'esc',BACK:'tab',HOME:'win',L3:'c',R3:'v',UP:'up',DOWN:'down',LEFT:'left',RIGHT:'right',LS_UP:'w',LS_DOWN:'s',LS_LEFT:'a',LS_RIGHT:'d'};
const PRESETS={
  Grape:{bg:'#4b3a8f',well:'#33276a',key:'#efeaff',keyink:'#241a52',ink:'#ffffff',accent:'#ffcf3f'},
  Graphite:{bg:'#2b3036',well:'#1c2025',key:'#424a54',keyink:'#ffffff',ink:'#eef2f6',accent:'#5ad1c4'},
  Bone:{bg:'#d9dbd3',well:'#c3c6bc',key:'#f7f8f3',keyink:'#1d2430',ink:'#1d2430',accent:'#a8235a'},
  Arcade:{bg:'#0d2b6b',well:'#081b47',key:'#e8323c',keyink:'#ffffff',ink:'#ffffff',accent:'#ffe14d'}};
const DEF={relay:'',lastCode:'',hostCode:'',colors:PRESETS.Grape,sound:'click',volume:40,vibrate:true,speed:14,invert:false,scroll:1,size:1,lefty:false,asKeys:false,mouseMode:'normal',airSpeed:18,smooth:.4,dead:.03,aimLock:false,map:DEFMAP};
const clone=o=>JSON.parse(JSON.stringify(o));
let S=clone(DEF);
try{const s=JSON.parse(localStorage.getItem('tiltkey2'));if(s)S={...S,...s,colors:{...S.colors,...s.colors},map:{...S.map,...s.map}}}catch(e){}
function save(){try{localStorage.setItem('tiltkey2',JSON.stringify(S))}catch(e){}}

let link='bt';
function send(o){if(net.client){if(o.t!=='ping')net.client.send(o);return}if(native)native.send(JSON.stringify(o))}
const sendMap=()=>send({t:'map',map:S.map,asKeys:S.asKeys});
const tap=(k)=>{send({t:'key',k,d:true});send({t:'key',k,d:false})};

const STATES={
  starting:['loading','Starting up','Getting ready.'],
  ready:['idle','No device connected','Enter the pairing code shown on the other device.','Connect','devices'],
  pairing:['loading','Waiting to be paired','On the other device, open Bluetooth settings and pick this phone. Then choose it here.','Choose device','devices'],
  connecting:['loading','Connecting','This can take a few seconds.'],
  netting:['loading','Connecting','The first connection can take a minute.'],
  nohost:['loading','Waiting for that device','No device with this code is online. Check the code and that Tiltkey is open there.','Change code','netcode'],
  approve:['loading','Allow on the other device','Check that it shows the same number.','Cancel','cancel'],
  denied:['error','Request refused','The other device did not allow the connection.','Enter code','netcode'],
  netlost:['error','Connection lost','Trying again. Both devices need internet.','Change code','netcode'],
  off:['error','Bluetooth is off','Turn it on, or connect with a pairing code.','Turn on Bluetooth','enable'],
  permission:['error','Permission needed','Allow Nearby devices to use Bluetooth, or connect with a pairing code.','Allow access','permission'],
  unsupported:['error','Bluetooth control is not supported','Connect with a pairing code instead.','Enter code','netcode'],
  failed:['error','Could not connect','Check the other device is on and nearby. For Bluetooth, remove the pairing on both and pair again.','Try again','devices'],
  stalled:['error','Bluetooth did not respond','Turn Bluetooth off and on, then try again.','Try again','retry'],
  preview:['idle','Preview only','This build has no pairing server.']};
let action='';
function state(code,detail){
  const on=code==='connected';
  $('#status').className=on?'on':'';$('#state').hidden=on;
  if($('#pair'))$('#pair').textContent=on?'Devices':'Connect';
  if(on){$('#status').textContent='Connected to '+detail;closeSheet();return}
  const [kind,title,text,label,act]=STATES[code]||STATES.stalled;
  $('#status').textContent=title;$('#art').className=kind;$('#art').textContent=kind==='error'?'!':kind==='idle'?'T':'';
  $('#stTitle').textContent=title;$('#stText').textContent=code==='approve'?text+' Number: '+detail:text;
  $('#stGo').hidden=!label;$('#stGo').textContent=label||'';action=act;
}
window.tiltkeyState=(code,detail,via)=>{if(net.client)return;   // Bluetooth news must not cover a code connection
  if(via)link=via;state(code,detail);if(code==='connected')sendMap();else releaseAll()};

function start(){
  if(native){
    if(native.isTV()){document.body.classList.add('tv');hostSheet();return}
    $('#pair').hidden=$('#rotate').hidden=false;native.ready();return}
  $('#pair').hidden=!relayURL();state(relayURL()?'ready':'preview');
}

let audio;
function feedback(){
  if(S.vibrate&&navigator.vibrate)navigator.vibrate(10);
  if(S.sound==='off'||!+S.volume)return;
  const AC=window.AudioContext||window.webkitAudioContext;if(!AC)return;
  audio=audio||new AC();audio.resume();
  const o=audio.createOscillator(),g=audio.createGain(),t=audio.currentTime;
  const [type,from,to,len]={click:['square',1800,900,.025],pop:['sine',500,140,.09],arcade:['square',440,1320,.08],soft:['triangle',320,300,.06]}[S.sound]||['square',1800,900,.025];
  o.type=type;o.frequency.setValueAtTime(from,t);o.frequency.exponentialRampToValueAtTime(to,t+len);
  g.gain.setValueAtTime(S.volume/400,t);g.gain.exponentialRampToValueAtTime(.0001,t+len);
  o.connect(g).connect(audio.destination);o.start(t);o.stop(t+len);
}
let toastTimer;
function toast(text){const t=$('#toast');t.textContent=text;t.hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>t.hidden=true,3500)}
