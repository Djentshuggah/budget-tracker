'use strict';
const encoder=new TextEncoder();
const randomBytes=n=>crypto.getRandomValues(new Uint8Array(n));
function encode(bytes) {
  let s='';
  for(let i=0;i<bytes.length;i+=8192) s+=String.fromCharCode(...bytes.subarray(i,i+8192));
  return btoa(s);
}
function decode(s) {
  check(typeof s==='string');
  const raw=atob(s);
  check(btoa(raw)===s);
  const bytes=new Uint8Array(raw.length);
  for(let i=0;i<raw.length;i++) bytes[i]=raw.charCodeAt(i);
  return bytes;
}
async function derive(password,salt=encode(randomBytes(16))) {
  const bytes=decode(salt);
  check(bytes.length===16);
  const base=await crypto.subtle.importKey('raw',encoder.encode(password),'PBKDF2',false,['deriveKey']);
  const key=await crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt:bytes,iterations:600000},
    base,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
  return {key,salt};
}
const cipher=(iv,format)=>({name:'AES-GCM',iv,additionalData:encoder.encode(format),tagLength:128});
async function seal(value,secret,format) {
  const iv=randomBytes(12);
  const result=await crypto.subtle.encrypt(cipher(iv,format),secret.key,encoder.encode(JSON.stringify(value)));
  return {format,salt:secret.salt,iv:encode(iv),body:encode(new Uint8Array(result))};
}
async function unseal(box,secret,format) {
  try {
    exact(box,['format','salt','iv','body']);
    const iv=decode(box.iv);
    check(iv.length===12 && box.format===format && box.salt===secret.salt);
    const bytes=await crypto.subtle.decrypt(cipher(iv,format),secret.key,decode(box.body));
    return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
  } catch {throw Error('Incorrect password or damaged file. Nothing changed.');}
}
const defaults=()=>({idle:5,reminder:7,last:'',size:0,count:0,changes:0,banks:[],forecastBalance:null});
let prefs=defaults(), secret=null, busy=false, lastActive=Date.now(), hasSafety=false;
const countRecords=d=>d.entries.length+d.plans.length+d.projects.length;
const bytesOf=x=>new Blob([JSON.stringify(x)]).size;
const sizeText=n=>n<1024?n+' B':n<1048576?(n/1024).toFixed(1)+' KB':(n/1048576).toFixed(1)+' MB';
function checked(value) {
  exact(value,['data','prefs']);
  validate(value.data);
  const p=value.prefs;
  if(p && !Object.hasOwn(p,'banks')) p.banks=[];
  if(p && !Object.hasOwn(p,'forecastBalance')) p.forecastBalance=null;
  exact(p,Object.keys(defaults()));
  if(p.forecastBalance!==null) {
    const b=p.forecastBalance;
    exact(b,['month','amount','includesSaved']);
    check(validMonth(b.month) && Number.isSafeInteger(b.amount) && Math.abs(b.amount)<100000000000 &&
      typeof b.includesSaved==='boolean');
  }
  check(Array.isArray(p.banks) && p.banks.length<=30);
  const destinations=new Set();
  for(const b of p.banks) {
    exact(b,['label','url']);
    check(validBankLabel(b.label) && typeof b.url==='string' && bankURL(b.url)===b.url && !destinations.has(b.url));
    destinations.add(b.url);
  }
  for(const k of ['idle','reminder','size','count','changes']) check(Number.isSafeInteger(p[k]) && p[k]>=0);
  check(p.idle>=1 && p.idle<=1440 && p.reminder<=3650 && (p.last==='' ||
    (typeof p.last==='string' && new Date(p.last).toISOString()===p.last)));
  return value;
}
function readLocal(key) {
  return new Promise((resolve,reject)=>{
    const r=db.transaction('local').objectStore('local').get(key);
    r.onsuccess=()=>resolve(r.result);
    r.onerror=()=>reject(r.error);
  });
}
async function openStore() {
  db=await new Promise((resolve,reject)=>{
    const r=indexedDB.open('pocket-ledger:'+new URL('.',location.href).pathname,2);
    r.onblocked=()=>main.textContent='Close other ledger windows to finish updating.';
    r.onupgradeneeded=event=>{
      if(!event.oldVersion) {r.result.createObjectStore('local');return;}
      const store=r.transaction.objectStore('local'), old=store.get('ledger');
      old.onsuccess=()=>{
        if(old.result===undefined) return;
        try {
          const {revision,data}=old.result;
          exact(old.result,['revision','data']);
          check(Number.isSafeInteger(revision) && revision>=0);
          store.put({schema:2,revision,value:checked({data,prefs:defaults()})},'ledger');
        } catch {r.transaction.abort();}
      };
    };
    r.onsuccess=()=>resolve(r.result);
    r.onerror=()=>reject(r.error);
  });
  db.onversionchange=()=>{db.close();location.reload();};
  const saved=await readLocal('ledger');
  hasSafety=!!(await readLocal('safety'));
  if(saved!==undefined) {
    check(saved.schema===2 && Number.isSafeInteger(saved.revision) && saved.revision>=0);
    revision=saved.revision;
  }
  function start(stored,key) {
    const {pair=null,...value}=stored;
    if(pair) check(!!key);
    pairing=pair?verifyPair(pair,value.data):null;
    checked(value);
    data=value.data;
    prefs=value.prefs;
    secret=key;
    lastActive=Date.now();
    $('header').hidden=$('nav').hidden=false;
    render();
    navigator.storage?.persist?.().catch(()=>{});
  }
  if(saved?.box) {
    $('header').hidden=true;
    main.innerHTML=card('<h1>Pocket Ledger</h1><p>Encrypted on this device</p>'+passwordField('pass','Password',false)+'<button id="unlock" class="primary">Unlock</button>');
    const field=$('main input');
    field.onkeydown=e=>{if(e.key==='Enter') $('#unlock').click();};
    $('#unlock').onclick=async event=>{
      const button=event.target;
      button.disabled=true;
      try {
        const key=await derive(field.value,saved.box.salt);
        field.value='';
        start(await unseal(saved.box,key,'ledger-local-2'),key);
      } catch {notice('Unable to unlock. Check your password or stored data.');}
      finally {button.disabled=false;}
    };
  } else start(saved===undefined?{data:blank(),prefs:defaults()}:saved.value,null);
}
function lock() {
  endTransfer();
  pairing=secret=data=saveAction=resume=null;
  document.body.replaceChildren();
  location.reload();
}
function checkIdle(event) {
  if(secret && Date.now()-lastActive>=prefs.idle*60000) return lock();
  if(event?.isTrusted && ['keydown','pointerdown','input','scroll'].includes(event.type)) lastActive=Date.now();
}
for(const name of ['keydown','pointerdown','input','scroll','visibilitychange','pageshow','focus'])
  window.addEventListener(name,checkIdle,true);
setInterval(checkIdle,5000);
window.addEventListener('pagehide',event=>{
  if(secret && event.persisted) {
    document.body.replaceChildren();
    window.addEventListener('pageshow',lock,{once:true});
  }
});

async function commit(next,options={}) {
  if(busy || stale) throw Error('Busy or out of date. Reload before editing.');
  busy=true;
  try {
    const key=options.key||secret;
    const value=checked({data:next,prefs:options.prefs||{...prefs,changes:prefs.changes+1}});
    const wrap=async v=>key?{box:await seal(v,key,'ledger-local-2')}:{value:v};
    const pair=Object.hasOwn(options,'pair')?options.pair:trackEdits(pairing,data,next,options.planEdit);
    if(pair) check(!!key);
    const record={schema:2,revision:revision+1,...await wrap(pair?{...value,pair}:value)};
    let safety;
    if(options.safety) safety=await wrap({data,prefs});
    else if(options.key && hasSafety) safety=await wrap(await getSafety());
    if(!data) throw Error('Ledger locked.');
    await new Promise((resolve,reject)=>{
      const tx=db.transaction('local','readwrite');
      const store=tx.objectStore('local'), read=store.get('ledger');
      read.onsuccess=()=>{
        try {
          if((read.result?.revision??0)!==revision) {stale=true;tx.abort();return;}
          if(safety) store.put(safety,'safety');
          store.put(record,'ledger');
          if(options.verifyWrite || options.safety) {
            const verify=store.get('ledger');
            verify.onsuccess=()=>{if(JSON.stringify(verify.result)!==JSON.stringify(record)) tx.abort();};
          }
        } catch {
          try {tx.abort();} catch { /* Already aborted. */ }
        }
      };
      tx.oncomplete=resolve;
      tx.onabort=()=>reject(Error(stale?'A newer copy exists. Reload before editing.':'Write interrupted or storage full. Nothing saved. Free space and try again.'));
    });
    revision++;
    data=next;
    prefs=value.prefs;
    secret=key;
    pairing=pair;
    hasSafety ||= !!safety;
    byMonth.delete(data);
    dialog.close();
    render();
    notice(options.message||'Saved on this device');
  } finally {busy=false;}
}
async function getSafety() {
  const saved=await readLocal('safety');
  return checked(secret?await unseal(saved.box,secret,'ledger-local-2'):saved.value);
}
function passwordField(name,label,fresh=true) {
  return input(name,label,'','password','required autocomplete="off" '+(fresh?'minlength="12"':''));
}
function protect(local) {
  edit(local?'Encrypt this ledger':'Create encrypted backup',
    '<p>Choose at least 12 characters. Save the password separately. There is no password reset. Losing it can permanently lock you out.</p>'+
    (local?'<p>Close other tabs first. Keep a separate encrypted backup. Old unencrypted copies may remain on disk.</p>':
    '<p>This file uses its own password. Store a copy away from this device.</p>')+
    passwordField('pass','New password')+passwordField('again','Confirm password'),async (_,v)=>{
      if(v.pass!==v.again) throw Error('Passwords do not match.');
      const key=await derive(v.pass);
      if(local) await commit(data,{key});
      else {
        const snap=snapshot(), box=await seal(snap,key,'ledger-backup-1');
        if(!data || revision!==snap.revision) throw Error('Ledger changed. Try again.');
        const size=download(JSON.stringify(box),'ledger');
        await commit(data,{prefs:{...prefs,last:snap.date,count:countRecords(data),size,changes:0},
          message:'File generated. Check that it was saved.'});
      }
      return false;
    },local?'Enable encryption':'Download backup');
}
const snapshot=()=>({format:'ledger-snapshot-1',date:new Date().toISOString(),schema:2,revision,data,prefs});
function download(raw,type) {
  const file=new Blob([raw],{type:'application/octet-stream'});
  const link=document.createElement('a');
  link.href=URL.createObjectURL(file);
  link.download='ledger-'+new Date().toISOString().replace(/[^0-9]/g,'')+'.'+type;
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),30000);
  return file.size;
}
function mergeData(source) {
  const next=structuredClone(data);
  for(const type of ['entries','plans','projects']) {
    const map=new Map(next[type].map(r=>[r.id,r]));
    for(const r of source[type]) {
      const existing=map.get(r.id);
      if(!existing) next[type].push(r);
      else if(schema[type].some(k=>JSON.stringify(r[k])!==JSON.stringify(existing[k])))
        throw Error('Conflicting versions. Keep separate exports and review them before replacing.');
    }
  }
  return validate(next);
}
function preview(value,date) {
  checked(value);
  const d=value.data;
  edit('Review restore','<p>'+esc(date)+' · '+d.entries.length+' stored entries · '+d.plans.length+' plan versions · '+d.projects.length+' projects</p>'+
    '<p>Merge keeps local settings and skips matching IDs. Replace restores the file’s settings. Your device lock stays unchanged. A recovery copy replaces the previous undo point.</p>'+
    (pairing?'<p>Replacing this ledger also disconnects QR sync. Pair both phones again after replacement.</p>':'')+
    (value.prefs.banks.length?'<p>Replacement includes '+value.prefs.banks.length+' bank shortcuts. Verify every address before opening.</p>':'')+
    (!secret?'<p class="bad">Device encryption is off. Restored records will be readable on disk.</p>':'')+
    select('mode','Restore mode',['Merge','Replace all'],'Merge')+toggle('agree','I confirm replacement of all local records and settings',false),
    async (_,v)=>{
      const replace=v.mode==='Replace all';
      if(replace && !v.agree) throw Error('Confirm replacement before proceeding.');
      await commit(replace?d:mergeData(d),{safety:true,...(replace?{pair:null}:{}),prefs:replace?{...value.prefs,changes:value.prefs.changes+1}:undefined,message:'Restore verified and saved'});
      return false;
    },'Restore');
}
function reviewSnapshot(s) {
  exact(s,['format','date','schema','revision','data','prefs']);
  check(s.format==='ledger-snapshot-1' && s.schema===2 && Number.isSafeInteger(s.revision) && new Date(s.date).toISOString()===s.date);
  preview({data:s.data,prefs:s.prefs},new Date(s.date).toLocaleString());
}
async function restore(file,encrypted) {
  if(!file) return;
  const raw=await file.text();
  if(!encrypted && file.name.toLowerCase().endsWith('.csv')) return preview({data:readCsv(raw),prefs},'CSV · date unavailable');
  const s=JSON.parse(raw);
  if(s?.format==='ledger-backup-1') {
    edit('Open backup',passwordField('pass','Backup password',false),async (_,v)=>{
      reviewSnapshot(await unseal(s,await derive(v.pass,s.salt),'ledger-backup-1'));
      return false;
    },'Review');
  } else if(encrypted) throw Error('Select an encrypted ledger file.');
  else if(s?.version===1) preview({data:validate(s),prefs},'Legacy JSON · date unavailable');
  else reviewSnapshot(s);
}
openStore().catch(()=>{main.textContent='Storage unavailable or incompatible. Keep your site data. Reopen with a compatible browser or version.';});
