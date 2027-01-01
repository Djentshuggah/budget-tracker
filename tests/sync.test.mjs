// Run with node --test tests/sync.test.mjs (Node 22+). No server or packages required.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import encodeQR from '../index.js';
import decodeQR from '../decode.js';

// Load the same classic scripts in their shared scope, without starting a UI or database.
const scripts=['ledger','app','plan-sync','sync','storage'].map(file=>
  readFileSync(new URL('../'+file+'.js',import.meta.url),'utf8')).join('\n');
const stub={addEventListener(){},querySelector(){return stub;}};
const api=Function('document','window','navigator','indexedDB','setInterval',scripts+`
  return {blank,validate,current,today,shift,transactions,report,activePlans,changePlan,
    handshake,finishHandshake,verifyPair,trackEdits,outgoing,outgoingPlans,makeCodes,
    collectFrame,receiveBatch,reviewChanges,applyChanges};
`)(stub,stub,{},{open:()=>({})},()=>{});
const now=api.current(), past=api.shift(now,-1);
const plan=(id,name,extra={})=>({id,name,kind:'Expense',amount:50000,from:now,until:'',
  repeat:'Monthly',anchor:'',interval:1,second:15,months:[],auto:'',...extra});
const entry=(id,date=api.today())=>({id,date,name:'Shop',category:'Food',amount:1250,kind:'Expense',pending:false,skip:false});
const ledger=(plans=[],entries=[])=>api.validate({...api.blank(),plans,entries});
const active=phone=>api.activePlans(phone.data,now);

async function phones(first=ledger(),second=ledger()) {
  const a=await api.handshake(), b=await api.handshake();
  const devices=await Promise.all([first,second].map(async(data,side)=>{
    const keys=await api.finishHandshake(side?b:a,side?a.point:b.point,side);
    const pair=api.trackEdits({...keys,versions:[],last:''},ledger(),data);
    return {data,pair:api.verifyPair(pair,data)};
  }));
  assert.equal(devices[0].pair.match,devices[1].pair.match);
  return devices;
}
function save(phone,update,edit) {
  const next=structuredClone(phone.data);
  update(next);
  const pair=api.trackEdits(phone.pair,phone.data,api.validate(next),edit);
  phone.data=next;
  phone.pair=api.verifyPair(JSON.parse(JSON.stringify(pair)),next);
}
function replace(phone,id,replacement) {
  const old=phone.data.plans.find(p=>p.id===id);
  assert.ok(old);
  save(phone,next=>api.changePlan(next,old,replacement),
    replacement?{previous:id,replacement:replacement.id}:undefined);
}
function send(phone,scope='both',period=now) {
  const rows=scope==='plan'?[]:api.outgoing(phone.data,phone.pair,period);
  const plans=scope==='entries'?[]:api.outgoingPlans(phone.data,phone.pair);
  return api.makeCodes(rows,phone.pair,period,plans);
}
async function scan(phone,frames) {
  const batch={};
  for(const frame of [...frames,frames[0]].reverse()) assert.ok(api.collectFrame(batch,frame));
  const changes=await api.receiveBatch(batch,phone.pair);
  return api.reviewChanges(phone.data,phone.pair,changes);
}
function apply(phone,items,conflict) {
  const picks=new Map(items.filter(i=>i.kind==='conflict').map(i=>[i.id,conflict]));
  const {next,pair}=api.applyChanges(phone.data,phone.pair,items,picks);
  phone.data=next;
  phone.pair=pair;
}
async function sync(a,b,conflict) {
  const items=await scan(b,await send(a));
  if(items.length) apply(b,items,conflict);
  return items.map(i=>i.kind);
}

test('combined transfer passes through the bundled QR encoder and decoder, with month filtering only for transactions',async()=>{
  const [a,b]=await phones(ledger([
    plan('food','Food',{from:past}),plan('salary','Salary',{kind:'Income',repeat:'Every two weeks',anchor:past+'-01'}),
    plan('goal','Fund',{kind:'Savings',repeat:'Selected months',months:[1,5,9]})
  ],[entry('food'),entry('old',past+'-05')]));
  a.data.projects.push({id:'private',name:'Project',amount:10000,saved:0});
  a.data.settings.currency='CAD';
  const frames=await send(a);
  assert.ok(frames.length>1);
  const codes=frames.map(frame=>{
    const qr=encodeQR(frame,'raw',{border:4,ecc:'medium'}),width=qr.length*5;
    const data=new Uint8ClampedArray(width*width*4).fill(255);
    for(let y=0;y<width;y++) for(let x=0;x<width;x++) {
      const pos=(y*width+x)*4;
      if(qr[Math.floor(y/5)][Math.floor(x/5)]) data.fill(0,pos,pos+3);
    }
    return decodeQR({data,width,height:width});
  });
  assert.deepEqual(codes,frames);
  const items=await scan(b,codes);
  assert.equal(items.length,4);
  assert.deepEqual(b.data,ledger());
  apply(b,items);
  assert.deepEqual(b.data,ledger(a.data.plans,[entry('food')]));
  assert.equal(api.report(b.data,now).left,48750);
  assert.deepEqual(await scan(b,codes),[]);
  assert.deepEqual(await sync(b,a),[]);
});

test('plan only works with no transactions, keeps earlier months, handles rename, later edits and deletion',async()=>{
  const [a,b]=await phones(ledger([plan('v1','Rent',{from:past})]));
  const original=await send(a,'plan');
  apply(b,await scan(b,original));
  replace(b,'v1',plan('v2','Mortgage',{amount:65000}));
  assert.deepEqual(await sync(b,a),['edit']);
  assert.deepEqual(active(a),active(b));
  assert.equal(api.report(a.data,past).limit,50000);
  assert.equal(api.report(a.data,now).limit,65000);
  replace(a,'v2',plan('v3','Mortgage',{amount:73000}));
  assert.deepEqual(await sync(a,b),['edit']);
  assert.equal(api.report(b.data,now).limit,73000);
  replace(b,'v3',null);
  assert.deepEqual(await sync(b,a),['delete']);
  assert.equal(active(a).length,0);
  assert.equal(api.report(a.data,past).limit,50000);
  assert.deepEqual(await scan(b,original),[]);
  assert.deepEqual(await sync(a,b),[]);
});

test('a deletion remains shareable when the last item disappears, including after upgrading a pairing',async()=>{
  const [a,b]=await phones(ledger([plan('x','Rent')]));
  delete a.pair.planVersions;
  delete b.pair.planVersions;
  for(const phone of [a,b]) phone.pair=api.verifyPair(phone.pair,phone.data);
  await sync(a,b);
  const old=await send(a);
  replace(a,'x',null);
  assert.deepEqual(await sync(a,b),['delete']);
  assert.deepEqual(b.data,ledger());
  assert.deepEqual(await scan(b,old),[]);
  assert.deepEqual(await sync(b,a),[]);
});

test('two unrelated offline edits merge, including a new category, without duplicating either',async()=>{
  const [a,b]=await phones(ledger([plan('x','Rent'),plan('y','Fuel')]));
  await sync(a,b);
  replace(a,'x',plan('x2','Rent',{amount:90000}));
  replace(b,'y',plan('y2','Fuel',{amount:8000}));
  save(b,d=>d.plans.push(plan('z','Water')));
  assert.deepEqual(await sync(a,b),['edit']);
  assert.deepEqual((await sync(b,a)).sort(),['add','edit']);
  assert.deepEqual(active(a).map(p=>p.id).sort(),['x2','y2','z']);
  assert.deepEqual(await sync(a,b),[]);
});

for(const choice of ['keep','take']) test('simultaneous rename vs deletion resolves once and returns to sender: '+choice,async()=>{
  const [a,b]=await phones(ledger([plan('x','Rent')]));
  await sync(a,b);
  replace(a,'x',plan('new','Home'));
  replace(b,'x',null);
  const incoming=await send(a), items=await scan(b,incoming);
  assert.deepEqual(items.map(i=>i.kind),['conflict']);
  assert.throws(()=>apply(b,items));
  apply(b,items,choice);
  await sync(b,a);
  assert.deepEqual(a.data,b.data);
  assert.equal(active(a).length,choice==='keep'?0:1);
  assert.deepEqual(await scan(b,incoming),[]);
});

test('overlapping same-name categories entered separately resolve to one version on both phones',async()=>{
  const [a,b]=await phones(ledger([plan('a','Rent')]),ledger([plan('b','RENT',{amount:90000})]));
  assert.deepEqual(await sync(a,b,'take'),['conflict']);
  await sync(b,a);
  assert.deepEqual(a.data,b.data);
  assert.equal(active(a).length,1);
  assert.equal(active(a)[0].id,'a');
  replace(a,'a',plan('next','Rent',{amount:23400}));
  assert.deepEqual(await sync(a,b),['edit']);
  assert.deepEqual(a.data,b.data);
  assert.deepEqual(await sync(b,a),[]);
});

test('first sync can take all conflicting plans while keeping local-only categories and independent transaction choices',async()=>{
  const incoming=[plan('a1','Food'),plan('a2','Rent'),plan('a3','Fuel')];
  const local=[plan('b1','Food',{amount:100}),plan('b2','Rent',{amount:200}),plan('b3','Fuel',{amount:300})];
  const extra=plan('b4','Water'), purchase=entry('x');
  const [a,b]=await phones(ledger(incoming,[purchase]),ledger([...local,extra],[{...purchase,amount:99}]));
  const items=await scan(b,await send(a));
  const conflicts=items.filter(i=>i.type==='plan' && i.kind==='conflict');
  assert.equal(conflicts.length,3);
  const choices=new Map(conflicts.map(i=>[i.id,'take']));
  assert.throws(()=>api.applyChanges(b.data,b.pair,items,choices));
  choices.set(purchase.id,'keep');
  const {next,pair}=api.applyChanges(b.data,b.pair,items,choices);
  assert.equal(next.entries[0].amount,99);
  assert.deepEqual(next.plans,[extra,...incoming]);
  b.data=next;
  b.pair=pair;
  await sync(b,a);
  assert.deepEqual(a.data.plans.map(p=>p.id).sort(),['a1','a2','a3','b4']);
  assert.deepEqual(await sync(a,b),[]);
});

test('stored automatic payments, skips and frozen payments survive edits without extra occurrences',async()=>{
  const day=now+'-01', auto={anchor:day,auto:day};
  const [a,b]=await phones(ledger([plan('bill','Bill',auto),plan('tax','Tax',auto)]));
  await sync(a,b);
  assert.equal(api.transactions(b.data,now).length,2);
  save(b,d=>d.entries.push({...api.transactions(d,now).find(e=>e.category==='Tax'),skip:true}));
  await sync(b,a);
  replace(a,'bill',plan('newBill','Bill',{...auto,amount:30000}));
  await sync(a,b);
  const posted=api.transactions(b.data,now);
  assert.equal(posted.length,1);
  assert.equal(posted[0].amount,50000);
  assert.equal(api.report(b.data,now).limit,80000);
  assert.deepEqual(await sync(b,a),[]);
});

test('transaction-only transfers work with the earlier packet format and do not change the plan',async()=>{
  const [a,b]=await phones(ledger([plan('a','Food')],[entry('x')]),ledger([plan('b','Rent')]));
  const transfer=async()=>apply(b,await scan(b,await send(a,'entries')));
  await transfer();
  assert.deepEqual(b.data.entries,a.data.entries);
  save(a,d=>d.entries[0].amount=999);
  await transfer();
  assert.equal(b.data.entries[0].amount,999);
  save(a,d=>d.entries=[]);
  await transfer();
  assert.deepEqual(b.data,ledger([plan('b','Rent')]));
});

test('incomplete, malformed, duplicate or oversized plan updates fail before import',async()=>{
  const [a,b]=await phones(ledger([plan('x','Rent')]));
  const group=api.outgoingPlans(a.data,a.pair)[0];
  const bad=async groups=>scan(b,await api.makeCodes([],a.pair,'',groups));
  await assert.rejects(bad([group,group]));
  await assert.rejects(bad([['x',1,0,[plan('x','Rent',{amount:-1})],[]]]));
  await assert.rejects(bad([['x',1,0,[],[entry('manual')]]]));
  await assert.rejects(bad([['x',1,0,Array(5001).fill(group[3][0]),[]]]));
  await assert.rejects(api.receiveBatch({pieces:new Map(),count:1},b.pair));
  assert.deepEqual(b.data,ledger());
});
