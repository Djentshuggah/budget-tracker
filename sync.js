'use strict';

// Pair metadata lives only inside the encrypted local ledger, never in portable exports.
let pairing=null;
const eligible=e=>!e.skip && !e.id.includes('@');
const indexedEntries=d=>new Map(d.entries.filter(eligible).map(e=>[e.id,e]));
const identical=(a,b)=>schema.entries.every(k=>a?.[k]===b?.[k]);
const nextVersion=(side,x=0,y=0)=>[x+Number(side===0),y+Number(side===1)];
function trackEdits(pair,old,next) {
  if(!pair || old.entries===next.entries) return pair;
  const before=indexedEntries(old), after=indexedEntries(next), versions=new Map(pair.versions);
  for(const id of new Set([...before.keys(),...after.keys()])) {
    const a=before.get(id), b=after.get(id);
    if(identical(a,b)) continue;
    const [x,y]=versions.get(id)||[0,0];
    versions.set(id,[...nextVersion(pair.side,x,y),(b||a).date]);
  }
  return {...pair,versions:[...versions]};
}
function verifyPair(pair,d) {
  check([0,1].includes(pair.side) && decode(pair.material).length===32 && Array.isArray(pair.versions));
  const ids=new Set();
  for(const [id,[x,y,date]] of pair.versions) {
    check(typeof id==='string' && /^[\w-]{1,120}$/.test(id) && !ids.has(id) && validDate(date) &&
      [x,y].every(n=>Number.isSafeInteger(n)&&n>=0) && x+y>0);
    ids.add(id);
  }
  check(d.entries.every(e=>!eligible(e)||ids.has(e.id)));
  return pair;
}
const pairingCurve={name:'ECDH',namedCurve:'P-256'};
async function handshake() {
  const keys=await crypto.subtle.generateKey(pairingCurve,false,['deriveBits']);
  return {privateKey:keys.privateKey,point:encode(new Uint8Array(await crypto.subtle.exportKey('raw',keys.publicKey)))};
}
async function finishHandshake(local,remote,side) {
  check(local.point!==remote && remote.length===88);
  const point=await crypto.subtle.importKey('raw',decode(remote),pairingCurve,false,[]);
  const ordered=side===0?[local.point,remote]:[remote,local.point];
  const salt=await crypto.subtle.digest('SHA-256',encoder.encode('ledger-pair-1 '+ordered.join(' ')));
  const bits=await crypto.subtle.deriveBits({name:'ECDH',public:point},local.privateKey,256);
  const base=await crypto.subtle.importKey('raw',bits,'HKDF',false,['deriveBits']);
  const key=await crypto.subtle.deriveBits({name:'HKDF',hash:'SHA-256',salt,info:encoder.encode('ledger-transactions-1')},base,256);
  const match=String(new DataView(salt).getUint32(0)%100000000).padStart(8,'0');
  return {side,material:encode(new Uint8Array(key)),match:match.slice(0,4)+' '+match.slice(4)};
}
const transferKey=pair=>crypto.subtle.importKey('raw',decode(pair.material),'AES-GCM',false,['encrypt','decrypt']);
const transferCipher=iv=>cipher(iv,'ledger-transactions-1');
const maxFrames=300, pieceSize=245;
async function compressBytes(bytes,unpack) {
  const reader=new Blob([bytes]).stream().pipeThrough(unpack?new DecompressionStream('gzip'):new CompressionStream('gzip')).getReader();
  const parts=[];
  let size=0;
  for(;;) {
    const {value,done}=await reader.read();
    if(done) break;
    size+=value.length;
    if(size>2000000) {await reader.cancel();throw Error('Choose a smaller period.');}
    parts.push(value);
  }
  return new Uint8Array(await new Blob(parts).arrayBuffer());
}
function outgoing(d,pair,period) {
  const entries=indexedEntries(d), rows=[];
  for(const [id,[a,b,date]] of pair.versions) {
    if(period && !date.startsWith(period)) continue;
    const e=entries.get(id);
    rows.push(e?[id,a,b,date,e.name,e.amount,e.kind,e.category,e.pending]:[id,a,b,date]);
  }
  return rows;
}
async function makeCodes(rows,pair,period) {
  const bytes=encoder.encode(JSON.stringify([pair.side,period,rows]));
  if(bytes.length>2000000 || rows.length>5000) throw Error('Too many changes. Choose one month.');
  let payload=bytes;
  if(typeof CompressionStream==='function') payload=await compressBytes(bytes,false);
  const iv=randomBytes(12);
  const body=await crypto.subtle.encrypt(transferCipher(iv),await transferKey(pair),payload);
  const text=encode(new Uint8Array(body));
  const n=Math.ceil(text.length/pieceSize);
  if(n>maxFrames) throw Error('Too many changes. Choose one month.');
  return Array.from({length:n},(_,i)=>['PL1',encode(iv),i,n,text.slice(i*pieceSize,(i+1)*pieceSize)].join(':'));
}
function collectFrame(batch,code) {
  const fields=code.split(':');
  if(fields.length!==5 || fields[0]!=='PL1') return false;
  const [,iv,i,n,part]=fields;
  if(!/^[A-Za-z0-9+/]{16}$/.test(iv) || !/^\d{1,3}$/.test(i) || !/^\d{1,3}$/.test(n) ||
    +n<1 || +n>maxFrames || +i>=+n || !/^[a-zA-Z0-9+/=]+$/.test(part) || part.length>pieceSize) return false;
  if(!batch.iv) {batch.iv=iv;batch.count=+n;batch.pieces=new Map();}
  if(batch.iv!==iv || batch.count!==+n) return false;
  batch.pieces.set(+i,part);
  return true;
}
async function receiveBatch(batch,pair) {
  check(batch.count===batch.pieces.size);
  const body=Array.from({length:batch.count},(_,i)=>batch.pieces.get(i)).join('');
  let bytes=new Uint8Array(await crypto.subtle.decrypt(transferCipher(decode(batch.iv)),await transferKey(pair),decode(body)));
  if(bytes[0]===31 && bytes[1]===139) bytes=await compressBytes(bytes,true);
  const packet=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
  check(Array.isArray(packet) && packet.length===3);
  const [side,period,rows]=packet;
  check(side===1-pair.side && (period==='' || validMonth(period)) && Array.isArray(rows) && rows.length>0 && rows.length<=5000);
  const ids=new Set(), d=blank();
  const changes=rows.map(row=>{
    check(Array.isArray(row) && [4,9].includes(row.length));
    const [id,x,y,date,name,amount,kind,category,pending]=row;
    check(typeof id==='string' && /^[\w-]{1,120}$/.test(id) && !ids.has(id) && validDate(date) && date.startsWith(period) &&
      [x,y].every(n=>Number.isSafeInteger(n)&&n>=0&&n<Number.MAX_SAFE_INTEGER) && x+y>0);
    ids.add(id);
    const entry=row.length===4?null:{id,name,date,amount,kind,category,pending,skip:false};
    if(entry) d.entries.push(entry);
    return {id,x,y,date,entry};
  });
  validate(d);
  return changes;
}

// Each phone increments only its own counter. Neither clock time nor scan order decides conflicts.
function reviewChanges(d,pair,changes) {
  const versions=new Map(pair.versions), entries=indexedEntries(d), result=[];
  const signature=e=>JSON.stringify([e.date,e.name.toLowerCase(),e.amount,e.kind,e.category]);
  const known=new Set([...entries.values()].map(signature));
  for(const change of changes) {
    const {id,x,y,entry}=change, local=entries.get(id);
    const [a,b]=versions.get(id)||[0,0];
    if(x<=a && y<=b) continue;
    const counts=[Math.max(x,a),Math.max(y,b)];
    const same=identical(local,entry);
    const kind=same?'same':x<a || y<b?'conflict':!entry?'delete':local?'edit':known.has(signature(entry))?'possible':'add';
    result.push({...change,kind,local,counts});
  }
  return result;
}
function applyChanges(d,pair,items,choices) {
  const versions=new Map(pair.versions), rows=new Map(d.entries.map(e=>[e.id,e]));
  for(const item of items) {
    const {id,entry,kind,local,counts,date}=item;
    const choice=choices.get(id);
    if(kind==='possible' && choice!=='add') continue;
    if(kind==='conflict') check(['keep','take'].includes(choice));
    const resolved=kind==='conflict'?nextVersion(pair.side,...counts):counts;
    const value=choice==='keep'?local:entry;
    if(value) rows.set(id,value);
    else rows.delete(id);
    versions.set(id,[...resolved,value?.date||date]);
  }
  const next=validate({...d,entries:[...rows.values()]});
  return {next,pair:verifyPair({...pair,versions:[...versions],last:new Date().toISOString()},next)};
}

let stopTransfer=null, session=0;
function endTransfer() {
  session++;
  if(stopTransfer) stopTransfer();
  stopTransfer=null;
}
function syncPage() {
  const heading='<h1>Sync</h1>';
  if(!pairing) return heading+card('<h2>Pair two phones</h2><p>Exchange transactions in person. No account, server or internet needed once installed.</p>'+
    (secret?'<p>Start on one phone and choose Scan pairing code on the other. Only pair with someone you trust.</p>'+
    btn('pairStart','Start pairing','','primary')+' '+btn('pairScan','Scan pairing code'):
    '<p>Enable device encryption first to protect the pairing key. Each phone can have its own password.</p>'+btn('encrypt','Enable encryption','','primary')))+
    '<p>Only recorded transactions are shared. Keep plans, automatic payments and projects separate. Use the same currency on both phones.</p>';
  return heading+card(row('<h2>Paired</h2>','<small>'+esc(pairing.match)+'</small>')+
    '<p>'+(pairing.last?'Last import · '+esc(new Date(pairing.last).toLocaleString()):'Ready for your first transfer')+'</p>'+
    '<div class="sync-actions">'+btn('sendQr','Share transactions','','primary')+btn('readQr','Scan transactions')+'</div>')+
    card('<h3>Two-way updates</h3><p>Show a code on one phone and scan it on the other. Swap roles to send changes back. Repeated scans skip records already received.</p>'+
    '<p>Transfers include manual and scanned entries, edits and deletions. Match currencies first. Automatic entries, settings, shortcuts and plans stay local.</p>')+
    btn('unpair','Disconnect phones','','bad');
}
const backSync=()=>btn('sync','Back to Sync');
function syncView(title,html) {
  endTransfer();
  main.innerHTML='<div class="transfer"><h1>'+title+'</h1>'+html+backSync()+'</div>';
  window.scrollTo(0,0);
  return session;
}
function syncError(message) {
  syncView('Sync paused',card('<p>'+esc(message)+'</p><p>No transactions were changed.</p>'));
}
const canvasQR='<canvas id="code" aria-label="QR code"></canvas>';
function paint(canvas,text,encodeQR) {
  const raw=encodeQR(text,'raw',{border:4,ecc:'medium'});
  const unit=8;
  canvas.width=canvas.height=raw.length*unit;
  const ctx=canvas.getContext('2d');
  ctx.fillStyle='#fff';
  ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.fillStyle='#000';
  raw.forEach((line,y)=>line.forEach((cell,x)=>{if(cell)ctx.fillRect(x*unit,y*unit,unit,unit);}));
}
async function startPair() {
  const token=syncView('Pair phones','<p>On the other phone, tap Sync → Scan pairing code.</p>'+canvasQR+
    '<button type="button" class="primary" id="reply" disabled>Scan reply</button>');
  const [local,qr]=await Promise.all([handshake(),import('./index.js')]);
  if(token!==session) return;
  paint($('#code'),'PL-A:'+local.point,qr.default);
  $('#reply').disabled=false;
  $('#reply').onclick=()=>camera('reply',local);
}
async function comparePair(local,remote,side) {
  const token=syncView('Confirm pairing','<p>Preparing…</p>');
  const [pair,qr]=await Promise.all([finishHandshake(local,remote,side),import('./index.js')]);
  if(token!==session) return;
  syncView('Confirm pairing',(side?'<p>On the first phone tap Scan reply and scan this code.</p>'+canvasQR:'')+
    '<div class="digits">'+pair.match+'</div><p>Confirm on both phones only if these numbers match. Otherwise go back.</p>'+
    '<button type="button" id="match" class="primary">Numbers match</button>');
  if(side) paint($('#code'),'PL-B:'+local.point,qr.default);
  $('#match').onclick=async()=>{
    if(busy || pairing || !data) return;
    const initial=trackEdits({...pair,versions:[],last:''},blank(),data);
    try {await commit(data,{pair:initial,prefs,message:'Paired on this phone'});} catch(e){fail(e);}
  };
}
function chooseShare() {
  let shareMonth=month;
  syncView('Share transactions',card('<label>Period<select id="scope"><option>One month</option><option>All months</option></select></label>'+
    '<input type="month" id="shareMonth" aria-label="Month to share" min="1900-01" max="2199-12" value="'+month+'">'+
    '<p id="summary"></p><button type="button" id="showCodes" class="primary">Show QR code</button>')+
    '<p>Includes descriptions and category names. Edits that move a transaction appear in its new month. Deletions use the last recorded month.</p>');
  function update() {
    const all=$('#scope').selectedIndex===1;
    $('#shareMonth').hidden=all;
    shareMonth=all?'':$('#shareMonth').value;
    const rows=all || validMonth(shareMonth)?outgoing(data,pairing,shareMonth):[];
    const removed=rows.filter(r=>r.length===4).length;
    $('#summary').textContent=(rows.length-removed)+' recorded · '+removed+' deleted since pairing';
    $('#showCodes').disabled=!rows.length;
  }
  $('#scope').onchange=$('#shareMonth').onchange=update;
  $('#showCodes').onclick=()=>shareCodes(shareMonth);
  update();
}
async function shareCodes(period) {
  const token=syncView('Share transactions','<p>Encrypting…</p>');
  try {
    const rows=outgoing(data,pairing,period);
    const [frames,qr]=await Promise.all([makeCodes(rows,pairing,period),import('./index.js')]);
    if(token!==session) return;
    const multi=frames.length>1;
    syncView('Share transactions','<p>On the other phone tap Scan transactions. '+(multi?'Hold steady until all frames arrive.':'')+'</p>'+
      canvasQR+'<div id="frame" aria-live="off"></div>'+
      (multi?'<div class="qr-controls"><button id="prev">Previous</button><button id="pause">Pause</button><button id="next">Next</button></div>':'')+
      '<p>Encrypted · '+(period?monthName(period):'All months')+'</p>');
    let i=0, interval;
    function draw(step=0) {
      i=(i+step+frames.length)%frames.length;
      paint($('#code'),frames[i],qr.default);
      $('#frame').textContent='Code '+(i+1)+' of '+frames.length;
    }
    draw();
    if(multi) {
      const pause=()=>{clearInterval(interval);interval=null;$('#pause').textContent='Play';};
      const play=()=>{interval=setInterval(()=>draw(1),700);$('#pause').textContent='Pause';};
      $('#prev').onclick=()=>{pause();draw(-1);};
      $('#next').onclick=()=>{pause();draw(1);};
      $('#pause').onclick=()=>interval?pause():play();
      if(matchMedia('(prefers-reduced-motion: reduce)').matches) pause(); else play();
    }
    stopTransfer=()=>clearInterval(interval);
  } catch {if(page==='sync' && data) syncError('Could not create codes. Try sharing a single month or reconnect to finish setup.');}
}

async function camera(mode,local) {
  const receive=mode==='receive', batch={};
  const token=syncView(receive?'Scan transactions':mode==='reply'?'Scan reply':'Scan pairing code',
    '<video autoplay playsinline muted aria-label="QR scanner"></video><p id="reader">Allow camera access and center the code.</p>'+
    '<progress aria-label="Frames received" hidden></progress>');
  const video=main.querySelector('video'), status=$('#reader'), progress=main.querySelector('progress');
  const canvas=document.createElement('canvas'), ctx=canvas.getContext('2d',{willReadFrequently:true});
  let stream,timer,decodeQR;
  function stop() {
    clearTimeout(timer);
    stream?.getTracks().forEach(t=>t.stop());
    video.srcObject=null;
    canvas.width=canvas.height=0;
  }
  stopTransfer=stop;
  try {
    const request=navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:'environment'},width:{ideal:1280},height:{ideal:1280}}});
    stream=await request;
    if(session!==token) return stop();
    video.srcObject=stream;
    await video.play();
    decodeQR=(await import('./decode.js')).default;
  } catch {
    if(token===session) syncError('Camera unavailable. Allow camera access for this app, close other camera apps and try again.');
    return;
  }
  if(token!==session) return;
  status.textContent='Center the full code. Avoid glare and keep both phones steady.';
  async function read() {
    if(token!==session) return;
    let code='';
    const size=Math.min(video.videoWidth,video.videoHeight);
    if(stream.getVideoTracks?.().every(t=>t.readyState==='ended')) return syncError('Camera stopped. Restart the scan.');
    if(size && video.readyState>=2) {
      const n=Math.min(900,size);
      if(canvas.width!==n) canvas.width=canvas.height=n;
      try {
        ctx.drawImage(video,(video.videoWidth-size)/2,(video.videoHeight-size)/2,size,size,0,0,n,n);
        code=decodeQR(ctx.getImageData(0,0,n,n));
      } catch { /* No readable symbol in this frame. */ }
    }
    try {
      if(code && receive && collectFrame(batch,code)) {
        const done=batch.pieces.size;
        progress.hidden=false;
        progress.max=batch.count;
        progress.value=done;
        status.textContent=done+' of '+batch.count+' codes received';
        if(done===batch.count) {
          stop();
          const changes=await receiveBatch(batch,pairing);
          if(token===session) showReview(changes);
          return;
        }
      } else if(code && !receive && code.startsWith(mode==='reply'?'PL-B:':'PL-A:')) {
        stop();
        const keys=local||await handshake();
        if(token===session) await comparePair(keys,code.slice(5),local?0:1);
        return;
      } else if(code) status.textContent='Different QR code. Check the screen on the other phone.';
      if(token===session) timer=setTimeout(read,115);
    } catch {
      if(token===session) syncError('Code damaged or from a different pairing. Scan again.');
      else if(page==='sync' && data && !stopTransfer) syncError('Unable to verify this code.');
    }
  }
  read();
}
function describe(e) {
  return e?esc([e.date,e.name,e.kind,e.category,money(e.amount),e.pending?'Pending':''].filter(Boolean).join(' · ')):'Deleted';
}
function showReview(changes) {
  const items=reviewChanges(data,pairing,changes);
  const count=k=>items.filter(i=>i.kind===k).length;
  const same=count('same')+changes.length-items.length;
  const summary=count('add')+' new · '+count('edit')+' edited · '+count('delete')+' removed · '+same+' unchanged';
  const preview=items.map((item,i)=>{
    if(item.kind==='same') return '';
    const {kind,local,entry}=item;
    const controls=kind==='conflict'?'<label>Keep which version?<select data-pick="'+i+'"><option value="">Choose…</option><option value="keep">This phone</option><option value="take">Other phone</option></select></label>':
      kind==='possible'?'<label><input data-pick="'+i+'" type="checkbox"> Add as a separate transaction</label>':'';
    return card('<h3>'+({add:'New',edit:'Edit',delete:'Remove',possible:'Possible duplicate',conflict:'Both phones changed this'})[kind]+'</h3>'+
      (kind==='conflict'||local?'<p>This phone · '+describe(local)+'</p>':'')+
      '<p>Other phone · '+describe(entry)+'</p>'+controls);
  }).join('');
  syncView('Review changes','<p>'+summary+'</p>'+
    (count('conflict')||count('possible')?'<p>'+count('conflict')+' conflicts · '+count('possible')+' possible duplicates</p>':'')+
    preview+(items.length?'<p>Import saves a local recovery copy first. This replaces the previous undo point.</p><button id="applyQr" class="primary">Import transactions</button>':'<h2>Already up to date</h2>'));
  if(!items.length) return;
  $('#applyQr').onclick=async()=>{
    if(busy) return;
    const choices=new Map();
    for(const el of main.querySelectorAll('[data-pick]')) {
      if(!el.value) {el.focus();return notice('Resolve each conflict before importing.');}
      choices.set(items[+el.dataset.pick].id,el.type==='checkbox'?(el.checked?'add':'skip'):el.value);
    }
    try {
      const {next,pair}=applyChanges(data,pairing,items,choices);
      await commit(next,{pair,safety:true,message:'Import complete'});
    } catch(e) {fail(e);}
  };
}
document.addEventListener('visibilitychange',()=>{
  if(document.hidden && page==='sync' && data && !busy) render();
});
window.addEventListener('pagehide',endTransfer);

