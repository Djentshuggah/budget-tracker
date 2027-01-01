'use strict';

// Pair metadata lives only inside the encrypted local ledger, never in portable exports.
let pairing=null;
const eligible=e=>!e.skip && !e.id.includes('@');
const indexedEntries=d=>new Map(d.entries.filter(eligible).map(e=>[e.id,e]));
const identical=(a,b)=>schema.entries.every(k=>a?.[k]===b?.[k]);
const nextVersion=(side,x=0,y=0)=>[x+Number(side===0),y+Number(side===1)];
const validCounts=(x,y)=>[x,y].every(n=>Number.isSafeInteger(n)&&n>=0&&n<Number.MAX_SAFE_INTEGER) && x+y>0;
function trackEdits(pair,old,next,planEdit) {
  if(!pair || (old.entries===next.entries && old.plans===next.plans)) return pair;
  const before=indexedEntries(old), after=indexedEntries(next), versions=new Map(pair.versions);
  for(const id of new Set([...before.keys(),...after.keys()])) {
    const a=before.get(id), b=after.get(id);
    if(identical(a,b)) continue;
    const [x,y]=versions.get(id)||[0,0];
    versions.set(id,[...nextVersion(pair.side,x,y),(b||a).date]);
  }
  return {...pair,versions:[...versions],planVersions:trackPlans(pair,old,next,planEdit)};
}
function verifyPair(pair,d) {
  check([0,1].includes(pair.side) && decode(pair.material).length===32);
  return verifyClocks(pair,d);
}
function verifyClocks(pair,d) {
  check(Array.isArray(pair.versions));
  const ids=new Set();
  for(const [id,[x,y,date]] of pair.versions) {
    check(typeof id==='string' && /^[\w-]{1,120}$/.test(id) && !ids.has(id) && validDate(date) &&
      [x,y].every(n=>Number.isSafeInteger(n)&&n>=0) && x+y>0);
    ids.add(id);
  }
  check(d.entries.every(e=>!eligible(e)||ids.has(e.id)));
  return verifyPlans(pair,d);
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
    const e=entries.get(id);
    const recorded=e?.date||date;
    if(period && !recorded.startsWith(period)) continue;
    rows.push(e?[id,a,b,recorded,e.name,e.amount,e.kind,e.category,e.pending]:[id,a,b,recorded]);
  }
  return rows;
}
function checkSize(rows,plans,hasPlan) {
  check(Array.isArray(rows) && Array.isArray(plans) && (rows.length || hasPlan));
  let size=rows.length;
  for(const row of plans) {
    check(Array.isArray(row) && Array.isArray(row[3]) && Array.isArray(row[4]));
    size+=Math.max(1,row[3].length+row[4].length);
  }
  check(size<=5000);
}
// Only a full, explicitly labelled snapshot can authorize replacing both lists.
// Keep source order and every stored row, including pinned or orphaned payments
// that are intentionally outside normal plan merges. Never send pairing keys.
function fullPacket(d,pair) {
  // Carry live counters in entry order to avoid transmitting every UUID twice.
  // Only deletions need their own ID and date.
  const deleted=new Map(pair.versions), counts=[];
  for(const e of d.entries) if(eligible(e)) {
    const version=deleted.get(e.id);
    check(version && version[2]===e.date);
    counts.push(version.slice(0,2));
    deleted.delete(e.id);
  }
  return [pair.side,'full-1',today(),d.settings.currency,d.plans,d.entries,counts,pair.planVersions,[...deleted]];
}
function readFullPacket(packet,expectedSide) {
  const [side,format,day,currency,plans,entries,counts,planVersions,deleted]=packet;
  check(packet.length===9 && format==='full-1' && side===expectedSide && validDate(day));
  check([plans,entries,counts,planVersions,deleted].every(a=>Array.isArray(a) && a.length<=5000));
  check(deleted.every(r=>Array.isArray(r)&&r.length===2&&Array.isArray(r[1])&&r[1].length===3&&validCounts(r[1][0],r[1][1])));
  check(planVersions.every(r=>Array.isArray(r)&&r.length===2&&Array.isArray(r[1])&&[3,4].includes(r[1].length)));
  check(plans.length+entries.length+deleted.length<=5000);
  const source=validate({...blank(),settings:{currency,dark:false},plans,entries});
  const versions=entries.filter(eligible).map((e,i)=>{
    const v=counts[i];
    check(Array.isArray(v)&&v.length===2&&validCounts(v[0],v[1]));
    return [e.id,[v[0],v[1],e.date]];
  });
  check(versions.length===counts.length);
  versions.push(...deleted);
  const clocks=verifyClocks({side,versions,planVersions},source);
  return {source,clocks,day};
}
async function makeFullCodes(d,pair) {
  const packet=fullPacket(d,pair);
  readFullPacket(packet,pair.side);
  checkSize(outgoing(d,pair,''),outgoingPlans(d,pair),true);
  return encodePacket(packet,pair);
}
async function makeCodes(rows,pair,period,plans=[],includeEmptyPlan=false) {
  const hasPlan=plans.length>0 || includeEmptyPlan;
  checkSize(rows,plans,hasPlan);
  // Keep transaction-only transfers readable by 2.3. An older receiver
  // rejects a combined packet instead of silently dropping its plan.
  const packet=[pair.side,period,rows];
  if(hasPlan) packet.push(plans);
  return encodePacket(packet,pair);
}
async function encodePacket(packet,pair) {
  const bytes=encoder.encode(JSON.stringify(packet));
  if(bytes.length>2000000) throw Error('Too many changes. Choose one month.');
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
  let packet=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
  check(Array.isArray(packet));
  let full=null;
  if(packet[1]==='full-1') {
    full=readFullPacket(packet,1-pair.side);
    const {source,clocks}=full;
    packet=[clocks.side,'',outgoing(source,clocks,''),outgoingPlans(source,clocks)];
  }
  check([3,4].includes(packet.length));
  const [side,period,rows,plans=[]]=packet;
  check(side===1-pair.side && (period==='' || validMonth(period)));
  const hasPlan=packet.length===4;
  checkSize(rows,plans,hasPlan);
  const ids=new Set(), d=blank();
  const changes=rows.map(row=>{
    check(Array.isArray(row) && [4,9].includes(row.length));
    const [id,x,y,date,name,amount,kind,category,pending]=row;
    check(typeof id==='string' && /^[\w-]{1,120}$/.test(id) && !ids.has(id) && validDate(date) && date.startsWith(period) &&
      validCounts(x,y));
    ids.add(id);
    const entry=row.length===4?null:{id,name,date,amount,kind,category,pending,skip:false};
    if(entry) d.entries.push(entry);
    return {id,x,y,date,entry};
  });
  const groups=readPlans(plans,d);
  validate(d);
  return {entries:changes,plans:groups,hasPlan,period,full};
}

// Keep clocks for removed records so an older scan cannot resurrect them.
// A deliberate override of a newer local change must also win on a return scan.
function replacementCounts(side,local,remote,same) {
  const [a,b]=local||[0,0], [x,y]=remote||[0,0];
  const counts=[Math.max(a,x),Math.max(b,y)];
  return !same && (a>x || b>y)?nextVersion(side,...counts):counts;
}
function replaceLedger(d,pair,changes) {
  check(changes.full && changes.hasPlan && changes.period==='');
  const {source,clocks}=changes.full;
  const next=validate({...d,settings:{...d.settings,currency:source.settings.currency},plans:source.plans,entries:source.entries});
  const local=indexedEntries(d), incoming=indexedEntries(next);
  const mergeClocks=(before,after,equal,removed)=>{
    const prior=new Map(before), received=new Map(after), merged=[];
    for(const id of new Set([...received.keys(),...prior.keys()])) {
      const a=prior.get(id), b=received.get(id);
      const counts=replacementCounts(pair.side,a,b,equal(id));
      merged.push([id,[...counts,...(b?b.slice(2):[removed(a)])]]);
    }
    return merged;
  };
  const versions=mergeClocks(pair.versions,clocks.versions,id=>identical(local.get(id),incoming.get(id)),a=>a[2]);
  const here=planGroups(d,pair.planVersions), there=planGroups(next,clocks.planVersions);
  const planVersions=mergeClocks(pair.planVersions,clocks.planVersions,id=>samePlan(here.get(id),there.get(id)),()=>[]);
  const updated=verifyPair({...pair,versions,planVersions,last:new Date().toISOString()},next);
  return {next,pair:updated};
}

// Each phone increments only its own counter. Neither clock time nor scan order decides conflicts.
function reviewChanges(d,pair,changes) {
  const versions=new Map(pair.versions), entries=indexedEntries(d), result=[];
  const signature=e=>JSON.stringify([e.date,e.name.toLowerCase(),e.amount,e.kind,e.category]);
  const known=new Set([...entries.values()].map(signature));
  for(const change of changes.entries) {
    const {id,x,y,entry}=change, local=entries.get(id);
    const [a,b]=versions.get(id)||[0,0];
    if(x<=a && y<=b) continue;
    const counts=[Math.max(x,a),Math.max(y,b)];
    const same=identical(local,entry);
    const kind=same?'same':x<a || y<b?'conflict':!entry?'delete':local?'edit':known.has(signature(entry))?'possible':'add';
    result.push({...change,kind,local,counts});
  }
  return result.concat(reviewPlans(d,pair,changes.plans));
}
function applyChanges(d,pair,items,choices) {
  const versions=new Map(pair.versions), rows=new Map(d.entries.map(e=>[e.id,e]));
  for(const item of items) {
    if(item.type==='plan') continue;
    const {id,entry,kind,local,counts,date}=item;
    const choice=choices.get(id);
    if(kind==='possible') {
      check(['add','skip'].includes(choice));
      if(choice==='skip') continue;
    }
    if(kind==='conflict') check(['keep','take'].includes(choice));
    const resolved=kind==='conflict'?nextVersion(pair.side,...counts):counts;
    const value=choice==='keep'?local:entry;
    if(value) rows.set(id,value);
    else rows.delete(id);
    versions.set(id,[...resolved,value?.date||date]);
  }
  const {plans,planVersions}=applyPlans(d,pair,items.filter(i=>i.type==='plan'),choices,rows);
  const next=validate({...d,plans,entries:[...rows.values()]});
  return {next,pair:verifyPair({...pair,versions:[...versions],planVersions,last:new Date().toISOString()},next)};
}

let stopTransfer=null, session=0;
function endTransfer() {
  session++;
  if(stopTransfer) stopTransfer();
  stopTransfer=null;
}
function syncPage() {
  const heading='<h1>Sync</h1>';
  if(!pairing) return heading+card('<h2>Pair two phones</h2><p>Share transactions and your plan in person. No account, server or internet needed once installed.</p>'+
    (secret?'<p>Start on one phone and choose Scan pairing code on the other. Only pair with someone you trust.</p>'+
    btn('pairStart','Start pairing','','primary')+' '+btn('pairScan','Scan pairing code'):
    '<p>Enable device encryption first to protect the pairing key. Each phone can have its own password.</p>'+btn('encrypt','Enable encryption','','primary')))+
    '<p>Match currencies first. Full copies include the currency label. Projects, device preferences and bank shortcuts stay private.</p>';
  return heading+card(row('<h2>Paired</h2>','<small>'+esc(pairing.match)+'</small>')+
    '<p>'+(pairing.last?'Last import · '+esc(new Date(pairing.last).toLocaleString()):'Ready for your first transfer')+'</p>'+
    '<div class="sync-actions">'+btn('sendQr','Share updates','','primary')+btn('readQr','Scan updates')+'</div>')+
    card('<h3>Two-way updates</h3><p>Show a code on one phone and scan it on the other. Review changes, then swap roles to send changes back. Repeated scans skip records already received.</p>'+
    '<p>For an exact copy, use version 2.8 or later on both phones. Share transactions and plan for all months, then review full replacement on the receiving phone.</p>')+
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
  syncView('Sync paused',card('<p>'+esc(message)+'</p><p>No changes were saved.</p>'));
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
  let shareMonth=month, rows=[], plans=[], emptyPlan=false, full=false;
  syncView('Share updates',card('<label>Share<select id="contents"><option value="both">Transactions and plan</option><option value="plan">Plan only</option><option value="entries">Transactions only</option></select></label>'+
    '<div id="transactionOptions"><label>Transaction period<select id="scope"><option>One month</option><option>All months</option></select></label>'+
    '<input type="month" id="shareMonth" aria-label="Month to share" min="1900-01" max="2199-12" value="'+month+'">'+
    '<p id="scopeInfo"></p></div>'+
    '<p id="planInfo">The full plan covers all months. It includes past versions, deletions, automatic schedules and saved changes to individual payments.</p>'+
    '<p id="summary" aria-live="polite"></p><button type="button" id="showCodes" class="primary">Show QR code</button>'));
  function update() {
    const contents=$('#contents').value, includeEntries=contents!=='plan', includePlan=contents!=='entries';
    const all=$('#scope').selectedIndex===1 || !includeEntries;
    full=all && includePlan && includeEntries;
    $('#scopeInfo').textContent=full?
      'Full copy · Requires 2.8 or later on both phones. Includes all saved payments, skips, the plan and currency label. The other phone can merge or replace both lists.':
      all?'All manual and scanned transactions. Automatic payments travel with the plan.':
      'Only this month’s transactions. Moved entries use their new month. Choose Transactions and plan + All months for a full copy.';
    $('#transactionOptions').hidden=!includeEntries;
    $('#shareMonth').hidden=all;
    $('#planInfo').hidden=!includePlan;
    shareMonth=all?'':$('#shareMonth').value;
    const valid=all || validMonth(shareMonth);
    rows=includeEntries && valid?outgoing(data,pairing,shareMonth):[];
    plans=includePlan?outgoingPlans(data,pairing):[];
    emptyPlan=contents==='plan' && !plans.length;
    const summary=[];
    if(includeEntries) {
      const removed=rows.filter(r=>r.length===4).length, stored=rows.length-removed;
      summary.push(stored+(stored===1?' transaction':' transactions'),removed+' deleted');
    }
    if(includePlan) {
      const count=activePlans(data,current()).length;
      summary.push(count+(count===1?' current category':' current categories'));
      if(plans.length && !count) summary.push('Includes plan history or removals');
    }
    if(full) summary.push(data.entries.filter(e=>!eligible(e)).length+' saved payment overrides',
      transactions(data,current()).length+' activity entries in '+monthName(current()));
    $('#summary').textContent=full?summary.join(' · '):emptyPlan?'Your plan is empty. The other phone can choose to clear its plan.':
      !valid?'Choose a transaction month.':!rows.length && !plans.length?
      'Nothing to share for this selection.':summary.join(' · ');
    $('#showCodes').disabled=!valid || !(rows.length || plans.length || emptyPlan || full);
  }
  $('#contents').onchange=$('#scope').onchange=$('#shareMonth').onchange=update;
  $('#showCodes').onclick=()=>shareCodes(shareMonth,rows,plans,emptyPlan,full);
  update();
}
async function shareCodes(period,rows,plans,emptyPlan,full) {
  const token=syncView('Share updates','<p>Encrypting…</p>');
  try {
    const codes=full?makeFullCodes(data,pairing):makeCodes(rows,pairing,period,plans,emptyPlan);
    const [frames,qr]=await Promise.all([codes,import('./index.js')]);
    if(token!==session) return;
    const multi=frames.length>1;
    syncView('Share updates','<p>On the other phone tap Scan updates. '+(multi?'Hold steady until all frames arrive.':'')+'</p>'+
      canvasQR+'<div id="frame" aria-live="off"></div>'+
      (multi?'<div class="qr-controls"><button id="prev">Previous</button><button id="pause">Pause</button><button id="next">Next</button></div>':'')+
      '<p>Encrypted'+(full?' · Full copy · All months':(rows.length?' · '+(period?monthName(period):'All months'):'')+
      (emptyPlan?' · Empty plan':plans.length?' · Full plan':''))+'</p>');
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
  } catch {if(page==='sync' && data) syncError(full?
    'Could not create a full copy. Check that both phones are updated. Large ledgers may exceed the 300-code limit. Smaller transfers support merges only.':
    'Could not create codes. Try sharing the plan separately, sending one month of transactions or reconnecting to finish setup.');}
}

async function camera(mode,local) {
  const receive=mode==='receive', batch={};
  const token=syncView(receive?'Scan updates':mode==='reply'?'Scan reply':'Scan pairing code',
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
function describePlans(groups) {
  const plans=groups.flatMap(g=>g.plans);
  const month=current(), currentPlans=activePlans({plans},month);
  const details=p=>'<p><strong>'+esc(p.name)+'</strong> · '+esc([p.kind,money(p.amount),schedule(p),
    p.repeat==='Selected months'?'Months '+p.months.join(', '):'',
    p.anchor?'Reference '+p.anchor:'',p.repeat==='Twice monthly'?'Second day '+p.second:'',
    p.auto?'Log from '+p.auto:'',p.from+' – '+(p.until?shift(p.until,-1):'ongoing'),
    currentPlans.includes(p) && p.repeat!=='Monthly'?monthName(month)+' target '+money(target(p,month)):''
  ].filter(Boolean).join(' · '))+'</p>';
  const history=plans.filter(p=>!currentPlans.includes(p));
  const saved=groups.flatMap(g=>g.scheduled);
  return (currentPlans.map(details).join('')||'<p>No current category</p>')+
    (history.length?'<details><summary>Other plan versions ('+history.length+')</summary>'+history.map(details).join('')+'</details>':'')+
    (saved.length?'<details><summary>Saved automatic payments ('+saved.length+')</summary>'+
      saved.map(e=>'<p>'+(e.skip?'Skipped · ':'')+describe(e)+'</p>').join('')+'</details>':'');
}
function confirmPlanReplacement(changes) {
  if(busy || !changes.hasPlan) return;
  const plans=changes.plans.flatMap(g=>g.plans), m=current();
  const before=activePlans(data,m), after=activePlans({plans},m);
  const names=new Set(after.map(categoryKey));
  const removed=before.filter(p=>!names.has(categoryKey(p)));
  const list=removed.map(p=>'<li>'+esc(p.name)+' · '+esc(p.kind)+'</li>').join('');
  const version=revision;
  edit('Replace my plan?',
    '<p>Copy the other phone’s full plan for all months, including its history and schedules. This overwrites newer changes on this phone too.</p>'+
    row('Current categories',before.length+' → '+after.length)+
    (!plans.length?'<p class="bad">The other plan is empty. This will clear every plan version on this phone.</p>':'')+
    (removed.length?'<h3>Categories leaving this month’s plan</h3><ul>'+list+'</ul>':'')+
    (plans.length?'<details><summary>View incoming plan</summary>'+describePlans([{plans,scheduled:[]}])+'</details>':'')+
    '<p>All your transactions and category labels stay as they are. No transactions will be imported. New automatic payments start after today.</p>'+
    '<p>A recovery copy will replace the previous undo point.</p>'+
    toggle('agree','Replace my entire plan, including categories only on this phone',false),
    async (_,v)=>{
      if(!v.agree) throw Error('Confirm plan replacement before continuing.');
      if(version!==revision || !pairing) throw Error('Ledger changed. Scan again.');
      const {next,pair}=replacePlan(data,pairing,changes);
      await commit(next,{pair,safety:true,verifyWrite:true,message:'Plan replaced. Transactions unchanged.'});
      return false;
    },'Replace plan');
}
function confirmLedgerReplacement(changes) {
  if(busy || !changes.full) return;
  const {source,day}=changes.full, version=revision;
  const compare=(label,count)=>row(label,count(data)+' → '+count(source));
  const incoming=new Set(source.entries.map(e=>e.id));
  const removed=data.entries.filter(e=>!incoming.has(e.id)).length;
  const currency=source.settings.currency;
  edit('Replace plan and transactions?',
    '<p>Copy every month from the other phone, including the order, pending entries, refunds and saved or skipped automatic payments.</p>'+
    compare('Manual &amp; scanned',d=>d.entries.filter(eligible).length)+
    compare('Saved payment overrides',d=>d.entries.filter(e=>!eligible(e)).length)+
    compare('Plan versions',d=>d.plans.length)+
    compare('Activity in '+monthName(day.slice(0,7)),d=>transactions(d,day.slice(0,7),day).length)+
    '<p class="bad">This removes '+removed+' local-only saved records and overwrites newer changes. Local-only categories and their automatic payments will also disappear.</p>'+
    (!source.plans.length&&!source.entries.length?'<p class="bad">The incoming ledger is empty. This clears all transactions and plans.</p>':'')+
    (currency!==data.settings.currency?'<p class="bad">Currency label changes from '+(data.settings.currency||'none')+' to '+(currency||'none')+' for this ledger, including projects. No amounts will be converted.</p>':'')+
    '<p>Your projects, bank shortcuts, pairing and device preferences stay here. A recovery copy replaces the previous undo point.</p>'+
    toggle('agree','Replace all transactions and the entire plan on this phone',false),
    async (_,v)=>{
      if(!v.agree) throw Error('Confirm full replacement before continuing.');
      if(version!==revision || !pairing) throw Error('Ledger changed. Scan again.');
      const {next,pair}=replaceLedger(data,pairing,changes);
      await commit(next,{pair,safety:true,verifyWrite:true,message:'Full copy saved and verified. All months replaced.'});
      return false;
    },'Replace all');
}
function showReview(changes) {
  const items=reviewChanges(data,pairing,changes);
  const count=k=>items.filter(i=>i.kind===k).length;
  const summary=count('add')+' new · '+count('edit')+' edited · '+count('delete')+' removed';
  const planConflicts=[];
  const preview=items.map((item,i)=>{
    if(item.kind==='same') return '';
    const {kind,local,entry}=item;
    const controls=kind==='conflict'?'<label>Keep which version?<select data-pick="'+i+'"><option value="">Choose…</option><option value="keep">This phone</option><option value="take">Other phone</option></select></label>':
      kind==='possible'?'<label>Same details as a local transaction<select data-pick="'+i+'"><option value="">Choose…</option><option value="add">Add as a separate transaction</option><option value="skip">Skip this time</option></select></label>':'';
    const title=({add:'New',edit:'Edit',delete:'Remove',possible:'Possible duplicate',conflict:'Both phones changed this'})[kind];
    if(item.type==='plan') {
      const plan=card('<h3>Plan · '+title+'</h3>'+
        (local.length?'<h4>This phone</h4>'+describePlans(local):'')+
        '<h4>Other phone</h4>'+describePlans(item.remote)+controls);
      if(kind!=='conflict') return plan;
      planConflicts.push(plan);
      return '';
    }
    return card('<h3>Transaction · '+title+'</h3>'+
      (kind==='conflict'||local?'<p>This phone · '+describe(local)+'</p>':'')+
      '<p>Other phone · '+describe(entry)+'</p>'+controls);
  }).join('');
  const bulk=planConflicts.length?card('<h3>'+planConflicts.length+' plan conflict'+(planConflicts.length===1?'':'s')+'</h3>'+
    '<p>The other phone’s choices include any conflicting deletions. You can make exceptions before importing.</p>'+
    '<button type="button" id="takeAllPlans">Use other phone for all plan conflicts</button>'+
    '<p id="planSelection" role="status"></p>')+
    '<details id="planConflicts" open><summary>Review individual plan choices</summary>'+planConflicts.join('')+'</details>':'';
  const transactionConflicts=count('conflict')-planConflicts.length, duplicates=count('possible');
  const pending=[
    transactionConflicts && transactionConflicts+' transaction conflict'+(transactionConflicts===1?'':'s'),
    duplicates && duplicates+' possible duplicate'+(duplicates===1?'':'s')
  ].filter(Boolean).join(' · ');
  const replacement=changes.hasPlan?card('<h3>Replace my plan only</h3>'+
    '<p>Remove categories unique to this phone and copy the full plan. Keep all transactions on this phone unchanged.</p>'+
    '<button type="button" id="replacePlanOnly">Review plan replacement</button>'):'';
  const complete=changes.full?card('<h3>Full copy · All months</h3>'+
    '<p>'+changes.full.source.entries.filter(eligible).length+' manual or scanned transactions · '+
    activePlans(changes.full.source,changes.full.day.slice(0,7)).length+' current categories</p>'+
    '<p>Replace this phone’s plan and transactions with the other phone’s exact lists, including their order.</p>'+
    (changes.full.day!==today()?'<p class="bad">Sender date '+changes.full.day+' differs from this phone. Check both dates. Automatic payments and pace depend on today’s date.</p>':'')+
    '<button type="button" id="replaceLedger">Review full replacement</button>'):
    '<p>'+(changes.period && changes.entries.length?'Transactions for '+monthName(changes.period)+' only. ':'')+
    'For full replacement, share Transactions and plan → All months from version 2.8 or later.</p>';
  syncView('Review changes',complete+replacement+(changes.hasPlan && items.length?'<h2>Merge updates</h2>':'')+
    (changes.full?'<p>Merge keeps local-only items and any automatic payment history protected by a past plan-only replacement.</p>':'')+
    '<p>'+summary+'</p>'+
    (pending?'<p>'+pending+'</p>':'')+
    (count('same')?'<p>Matching records will be marked as synced.</p>':'')+
    bulk+preview+(items.length?'<p>Import saves a local recovery copy first. This replaces the previous undo point.</p><button id="applyQr" class="primary">Import updates</button>':
      changes.hasPlan?'<h2>No updates to merge</h2>':'<h2>Already up to date</h2>'));
  if(changes.full) $('#replaceLedger').onclick=()=>confirmLedgerReplacement(changes);
  if(changes.hasPlan) $('#replacePlanOnly').onclick=()=>confirmPlanReplacement(changes);
  if(!items.length) return;
  if(planConflicts.length) {
    const panel=$('#planConflicts'), picks=[...panel.querySelectorAll('select[data-pick]')];
    function updateSelection() {
      const taken=picks.filter(el=>el.value==='take').length;
      $('#planSelection').textContent='Other phone selected for '+taken+' of '+picks.length+'.';
    }
    $('#takeAllPlans').onclick=()=>{
      for(const el of picks) el.value='take';
      updateSelection();
      panel.open=false;
    };
    panel.onchange=updateSelection;
  }
  $('#applyQr').onclick=async()=>{
    if(busy) return;
    const choices=new Map();
    for(const el of main.querySelectorAll('[data-pick]')) {
      if(!el.value) {
        const panel=el.closest('details');
        if(panel) panel.open=true;
        el.focus();
        return notice('Choose what to do with each conflict or possible duplicate.');
      }
      choices.set(items[+el.dataset.pick].id,el.value);
    }
    try {
      const {next,pair}=applyChanges(data,pairing,items,choices);
      const skipped=[...choices.values()].filter(v=>v==='skip').length;
      await commit(next,{pair,safety:true,verifyWrite:true,message:skipped?'Import complete · '+skipped+' possible duplicates skipped':'Import complete'});
    } catch(e) {fail(e);}
  };
}
document.addEventListener('visibilitychange',()=>{
  if(document.hidden && page==='sync' && data && !busy) render();
});
window.addEventListener('pagehide',endTransfer);

