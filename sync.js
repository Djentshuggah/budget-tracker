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
  check([0,1].includes(pair.side) && decode(pair.material).length===32 && Array.isArray(pair.versions));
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
    if(period && !date.startsWith(period)) continue;
    const e=entries.get(id);
    rows.push(e?[id,a,b,date,e.name,e.amount,e.kind,e.category,e.pending]:[id,a,b,date]);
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
async function makeCodes(rows,pair,period,plans=[],includeEmptyPlan=false) {
  const hasPlan=plans.length>0 || includeEmptyPlan;
  checkSize(rows,plans,hasPlan);
  // Keep transaction-only transfers readable by 2.3. An older receiver
  // rejects a combined packet instead of silently dropping its plan.
  const packet=[pair.side,period,rows];
  if(hasPlan) packet.push(plans);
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
  const packet=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
  check(Array.isArray(packet) && [3,4].includes(packet.length));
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
  return {entries:changes,plans:groups,hasPlan};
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
    if(kind==='possible' && choice!=='add') continue;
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
    '<p>Use the same currency on both phones. Plans include automatic payments. Projects, settings and bank shortcuts stay private.</p>';
  return heading+card(row('<h2>Paired</h2>','<small>'+esc(pairing.match)+'</small>')+
    '<p>'+(pairing.last?'Last import · '+esc(new Date(pairing.last).toLocaleString()):'Ready for your first transfer')+'</p>'+
    '<div class="sync-actions">'+btn('sendQr','Share updates','','primary')+btn('readQr','Scan updates')+'</div>')+
    card('<h3>Two-way updates</h3><p>Show a code on one phone and scan it on the other. Review changes, then swap roles to send changes back. Repeated scans skip records already received.</p>'+
    '<p>Use version 2.5 or later on both phones for plan replacement. Match currencies first. Projects, settings and bank shortcuts stay private.</p>')+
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
  let shareMonth=month, rows=[], plans=[], emptyPlan=false;
  syncView('Share updates',card('<label>Share<select id="contents"><option value="both">Transactions and plan</option><option value="plan">Plan only</option><option value="entries">Transactions only</option></select></label>'+
    '<div id="transactionOptions"><label>Transaction period<select id="scope"><option>One month</option><option>All months</option></select></label>'+
    '<input type="month" id="shareMonth" aria-label="Month to share" min="1900-01" max="2199-12" value="'+month+'">'+
    '<p>Includes descriptions and categories. Moved entries appear in their new month. Deletions use the last recorded month.</p></div>'+
    '<p id="planInfo">The full plan covers all months. It includes past versions, deletions, automatic schedules and saved changes to individual payments.</p>'+
    '<p id="summary" aria-live="polite"></p><button type="button" id="showCodes" class="primary">Show QR code</button>'));
  function update() {
    const contents=$('#contents').value, includeEntries=contents!=='plan', includePlan=contents!=='entries';
    const all=$('#scope').selectedIndex===1 || !includeEntries;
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
    $('#summary').textContent=emptyPlan?'Your plan is empty. The other phone can choose to clear its plan.':
      !valid?'Choose a transaction month.':!rows.length && !plans.length?
      'Nothing to share for this selection.':summary.join(' · ');
    $('#showCodes').disabled=!valid || !(rows.length || plans.length || emptyPlan);
  }
  $('#contents').onchange=$('#scope').onchange=$('#shareMonth').onchange=update;
  $('#showCodes').onclick=()=>shareCodes(shareMonth,rows,plans,emptyPlan);
  update();
}
async function shareCodes(period,rows,plans,emptyPlan) {
  const token=syncView('Share updates','<p>Encrypting…</p>');
  try {
    const [frames,qr]=await Promise.all([makeCodes(rows,pairing,period,plans,emptyPlan),import('./index.js')]);
    if(token!==session) return;
    const multi=frames.length>1;
    syncView('Share updates','<p>On the other phone tap Scan updates. '+(multi?'Hold steady until all frames arrive.':'')+'</p>'+
      canvasQR+'<div id="frame" aria-live="off"></div>'+
      (multi?'<div class="qr-controls"><button id="prev">Previous</button><button id="pause">Pause</button><button id="next">Next</button></div>':'')+
      '<p>Encrypted'+(rows.length?' · '+(period?monthName(period):'All months'):'')+
      (emptyPlan?' · Empty plan':plans.length?' · Full plan':'')+'</p>');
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
  } catch {if(page==='sync' && data) syncError('Could not create codes. Try sharing the plan separately, sending one month of transactions or reconnecting to finish setup.');}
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
      await commit(next,{pair,safety:true,message:'Plan replaced. Transactions unchanged.'});
      return false;
    },'Replace plan');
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
      kind==='possible'?'<label><input data-pick="'+i+'" type="checkbox"> Add as a separate transaction</label>':'';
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
  syncView('Review changes',replacement+(changes.hasPlan && items.length?'<h2>Merge updates</h2>':'')+'<p>'+summary+'</p>'+
    (pending?'<p>'+pending+'</p>':'')+
    (count('same')?'<p>Matching records will be marked as synced.</p>':'')+
    bulk+preview+(items.length?'<p>Import saves a local recovery copy first. This replaces the previous undo point.</p><button id="applyQr" class="primary">Import updates</button>':
      changes.hasPlan?'<h2>No updates to merge</h2>':'<h2>Already up to date</h2>'));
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
        return notice('Resolve each conflict before importing.');
      }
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

