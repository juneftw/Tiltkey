'use strict';
// Code pairing through the Tiltkey relay, encrypted between the two devices.
// See computer/internet.py for the steps. A device is the controller or the "host".
const LETTERS='ABCDEFGHJKLMNPQRSTUVWXYZ';
const net={client:null,host:null};
const b64=a=>btoa(String.fromCharCode(...new Uint8Array(a))), unb64=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
const utf8=s=>new TextEncoder().encode(s);
const join=(...a)=>{const out=new Uint8Array(a.reduce((n,x)=>n+x.byteLength,0));let i=0;for(const x of a){out.set(new Uint8Array(x),i);i+=x.byteLength}return out};
const sha=async d=>new Uint8Array(await crypto.subtle.digest('SHA-256',d));
const toHex=a=>[...new Uint8Array(a)].map(b=>b.toString(16).padStart(2,'0')).join('');
const relayURL=()=>(RELAY==='same'?location.origin:RELAY).replace(/^http/,'ws').replace(/\/+$/,'');
const newCode=()=>[...crypto.getRandomValues(new Uint32Array(6))].map(v=>LETTERS[v%24]).join('');
const newPair=async()=>{const k=await crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},false,['deriveBits']);return{k,pub:await crypto.subtle.exportKey('raw',k.publicKey)}};

async function sessionKeys(pair,theirs,transcript){
  const other=await crypto.subtle.importKey('raw',theirs,{name:'ECDH',namedCurve:'P-256'},false,[]);
  const shared=await crypto.subtle.deriveBits({name:'ECDH',public:other},pair.k.privateKey,256);
  const key=await crypto.subtle.importKey('raw',await sha(join(utf8('tiltkey-key'),shared,transcript)),'AES-GCM',false,['encrypt','decrypt']);
  const n=new DataView((await sha(join(utf8('tiltkey-check'),shared,transcript))).buffer).getUint32(0);
  return{key,number:String(n%10000).padStart(4,'0')};
}
async function proofFor(token,transcript){
  const k=await crypto.subtle.importKey('raw',utf8(token),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  return toHex(await crypto.subtle.sign('HMAC',k,transcript));
}
async function seal(key,obj){const iv=crypto.getRandomValues(new Uint8Array(12));
  return JSON.stringify({e:b64(join(iv,await crypto.subtle.encrypt({name:'AES-GCM',iv},key,utf8(JSON.stringify(obj)))))})}
async function unseal(key,s){const all=unb64(s);
  return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:all.slice(0,12)},key,all.slice(12))))}

/* one reconnecting, ordered channel */
function channel(code,role,on){
  const host=role==='host';
  const c={closed:false,ready:false,ws:null},tokens=new Set();
  let hs={},out=Promise.resolve(),inbox=Promise.resolve(),retry,beat,heard=0,sent=0,last=0;
  const raw=o=>{if(c.ws&&c.ws.readyState===1)c.ws.send(JSON.stringify(o))};
  const secure=(obj,key)=>{out=out.then(async()=>{const ws=c.ws;if(!ws||ws.readyState!==1||key!==hs.key)return;
    ws.send(await seal(key,{...obj,from:host?'h':'c',n:++sent}))}).catch(()=>{})};
  c.send=obj=>{if(c.ready)secure(obj,hs.key)};
  c.close=()=>{c.closed=true;clearTimeout(retry);clearInterval(beat);hs={};c.ready=false;if(c.ws)c.ws.close()};
  const reset=()=>{hs={};c.ready=false;sent=last=0};
  // host only: answer the question "may this device connect?"
  async function answer(key,yes){if(key!==hs.key||c.ready)return;
    if(!yes){secure({t:'denied'},key);return}
    const token=toHex(crypto.getRandomValues(new Uint8Array(32)));tokens.add(token);accept(key,token)}
  function accept(key,token){secure({t:'ready',name:'phone',gamepad:false,resume:token},key);c.ready=true;on.peer()}

  async function receive(m){
    if(m.relay){
      if(m.relay==='wait')on.wait();
      if(m.relay==='gone'){const was=c.ready;reset();on.gone(was)}
      if(m.relay==='peer'){reset();
        if(!host){const pair=await newPair();hs={pair};raw({commit:b64(await sha(pair.pub))})}}
      return}
    if(host&&m.commit&&!hs.pair){const pair=await newPair();hs={pair,commit:m.commit};raw({pub:b64(pair.pub)});return}
    if(m.pub&&hs.pair&&!hs.key){
      const theirs=unb64(m.pub);
      if(host){if(b64(await sha(theirs))!==hs.commit)return reset();
        hs.transcript=join(hs.pair.pub,theirs);Object.assign(hs,await sessionKeys(hs.pair,theirs,hs.transcript))}
      else{const mine=hs.pair.pub;hs.transcript=join(theirs,mine);Object.assign(hs,await sessionKeys(hs.pair,theirs,hs.transcript));
        raw({pub:b64(mine)});
        const saved=S.resume&&S.resume.code===code?await proofFor(S.resume.token,hs.transcript):'';
        secure({t:'auth',proof:saved},hs.key);on.check(hs.number)}
      return}
    if(!m.e||!hs.key)return;
    const x=await unseal(hs.key,m.e);
    if(x.from!==(host?'c':'h')||!(x.n>last))return;last=x.n;
    if(host){
      if(c.ready){if(x.t==='ping')c.send({t:'pong',at:x.at});else on.message(x)}
      else if(x.t==='auth'){let known=false;for(const t of tokens)if(await proofFor(t,hs.transcript)===x.proof)known=true;
        const key=hs.key;if(known)accept(key,null);else on.ask(hs.number,yes=>answer(key,yes))}
    }else{
      if(x.t==='ready'){c.ready=true;if(x.resume){S.resume={code,token:x.resume};save()}on.peer(x)}
      else if(x.t==='denied')on.denied();
      else if(c.ready)on.message(x)}
  }
  async function open(){
    const room=toHex(await sha(utf8('tiltkey-room:'+code))).slice(0,32);if(c.closed)return;
    const ws=c.ws=new WebSocket(`${relayURL()}/ws?room=${room}&role=${host?'host':'ctl'}`);
    reset();heard=Date.now();
    ws.onmessage=e=>{inbox=inbox.then(()=>{if(ws!==c.ws||c.closed)return;heard=Date.now();return receive(JSON.parse(e.data))}).catch(()=>{})};
    ws.onclose=()=>{if(c.closed||ws!==c.ws)return;reset();on.lost();retry=setTimeout(open,3000)};
    clearInterval(beat);
    beat=setInterval(()=>{if(ws.readyState!==1)return;
      if(c.ready&&!host){c.send({t:'ping',at:performance.now()});if(Date.now()-heard>8000)ws.close()}else raw({relay:'ping'})},2000);
  }
  open().catch(()=>on.lost());
  return c;
}
function netStop(){if(net.client){net.client.close();net.client=null}}

/* this device controls another */
function netConnect(code){
  if(!relayURL()){toast('This build has no pairing server.');return}
  netStop();releaseAll();S.lastCode=code;save();link='net';
  if(native)native.disconnect();
  state('netting');
  net.client=channel(code,'ctl',{
    wait:()=>state('nohost'),
    check:number=>state('approve',number),
    peer:m=>{state('connected',m.name+' by code');sendMap()},
    denied:()=>{netStop();state('denied')},
    message:m=>{if(m.t==='pong')$('#ping').textContent=Math.round(performance.now()-m.at)+' ms'},
    gone:()=>{releaseAll();state('netlost');$('#ping').textContent=''},
    lost:()=>{releaseAll();state('netlost');$('#ping').textContent=''}});
}

/* this device is controlled by another */
let hostCode='',hostText='',hostAsk=null;
function hostStop(){if(net.host){net.host.close();net.host=null;native.receiverShow(false)}hostAsk=null}
function hostStart(){
  if(net.host)return;
  hostCode=newCode();hostText='Connecting to the pairing server.';
  const say=t=>{hostText=t;hostDraw()};
  net.host=channel(hostCode,'host',{
    wait:()=>say('Ready. Waiting for the other device.'),
    ask:(number,answer)=>{hostAsk={number,answer};hostDraw(true)},
    peer:()=>{hostAsk=null;native.receiverShow(true);say('A device is connected.')},
    message:m=>native.inject(JSON.stringify(m)),
    gone:()=>{hostAsk=null;native.receiverShow(false);say('Disconnected. Waiting again.')},
    lost:()=>{hostAsk=null;native.receiverShow(false);say('Reaching the pairing server. This can take a minute.')}});
}
function hostDraw(force){
  if(!force&&($('#sheet').hidden||!$('#hostCode')))return;
  if(hostAsk){const reply=yes=>{const a=hostAsk;hostAsk=null;a.answer(yes);hostText=yes?'Connected.':'Request refused.';hostDraw(true)};
    openSheet('Allow this device?',el('p','','Allow only if the other screen shows this number.'),el('div','code',hostAsk.number),
      button('Allow',()=>reply(true)),button('Refuse',()=>reply(false)));return}
  const code=el('div','code',hostCode);code.id='hostCode';
  const nodes=[el('p','','Type this code into Tiltkey on the other device.'),code,el('p','',hostText)];
  if(!native.receiverReady())nodes.push(el('p','','First turn on Tiltkey under Accessibility, so it can act for the other device.'),button('Open accessibility settings',()=>native.openAccessibility()));
  if(!native.isTV())nodes.push(button('Stop sharing',()=>{hostStop();closeSheet()}));
  openSheet('Control this device',...nodes);
}
function hostSheet(){
  if(!relayURL()){toast('This build has no pairing server.');return}
  hostStart();hostDraw(true);
}
