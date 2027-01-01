'use strict';

// changePlan gives each edit a new ID and can keep the previous version for
// past months. One pairing-local key follows the category through these edits.
// Keep its stored automatic payments with it, never its generated occurrences.
const planId=id=>typeof id==='string' && /^[\w@-]{1,120}$/.test(id);
const scheduleId=e=>e.id.endsWith('@'+e.date)?e.id.slice(0,-11):'';
const planMembers=g=>new Set([...g.plans.map(p=>p.id),...g.scheduled.map(scheduleId)]);
// A plan-only replacement leaves past automatic payments on their own phone.
// Carry this boundary in later transfers so a return scan cannot erase them.
const withBoundary=(fields,through)=>through?[...fields,through]:fields;
const planVersion=g=>[g.key,withBoundary([g.x,g.y,[...planMembers(g)]],g.through)];
function paymentBoundary(groups,day) {
  let through='';
  for(const g of groups) if(g?.through>through) through=g.through;
  // The other phone can be a calendar day ahead of this one.
  return through>day?day:through;
}
function planGroups(d,versions=[],edit,initial=false) {
  const groups=new Map(), owners=new Map();
  function add(key,x=0,y=0,through='') {
    const group={key,x,y,through,plans:[],scheduled:[]};
    groups.set(key,group);
    return group;
  }
  for(const [key,[x,y,ids,through]] of versions) {
    const group=add(key,x,y,through);
    for(const id of ids) owners.set(id,group);
  }
  if(edit) owners.set(edit.replacement,owners.get(edit.previous));
  for(const p of d.plans) {
    const group=owners.get(p.id)||groups.get(p.id)||add(p.id);
    owners.set(p.id,group);
    group.plans.push(p);
  }
  for(const e of d.entries) {
    const id=scheduleId(e);
    let group=owners.get(id);
    // A schedule removed before pairing can leave a genuine stored payment
    // with no live plan ID. Give it a clock at pairing, without reattaching
    // history intentionally kept private by later plan-only replacements.
    if(initial && id && !group) {
      group=add(id);
      owners.set(id,group);
    }
    if(group && e.date>group.through) group.scheduled.push(e);
  }
  return groups;
}
function samePlan(a,b) {
  function records(rows,fields) {
    return JSON.stringify(rows.map(r=>fields.map(k=>r[k])).sort(([i],[j])=>i<j?-1:i>j?1:0));
  }
  return records(a?.plans||[],schema.plans)===records(b?.plans||[],schema.plans) &&
    records(a?.scheduled||[],schema.entries)===records(b?.scheduled||[],schema.entries);
}
function trackPlans(pair,old,next,edit) {
  const before=planGroups(old,pair.planVersions);
  const after=planGroups(next,pair.planVersions,edit,pair.planVersions===undefined);
  for(const g of after.values()) {
    if(!samePlan(before.get(g.key),g)) [g.x,g.y]=nextVersion(pair.side,g.x,g.y);
  }
  return [...after.values()].map(planVersion);
}
function verifyPlans(pair,d) {
  // Existing 2.3 pairings have transaction clocks only. Seed the local plan
  // before the first edit, including a deletion made before the first scan.
  if(pair.planVersions===undefined)
    return {...pair,planVersions:trackPlans(pair,blank(),d)};
  check(Array.isArray(pair.planVersions));
  const keys=new Set(), ids=new Set();
  for(const [key,[x,y,members,through='']] of pair.planVersions) {
    check(planId(key) && !keys.has(key) && validCounts(x,y) && Array.isArray(members));
    check(through==='' || validDate(through));
    keys.add(key);
    for(const id of members) {
      check(planId(id) && !ids.has(id));
      ids.add(id);
    }
  }
  check(d.plans.every(p=>ids.has(p.id)));
  return pair;
}
function outgoingPlans(d,pair) {
  return [...planGroups(d,pair.planVersions).values()].map(g=>withBoundary([g.key,g.x,g.y,g.plans,g.scheduled],g.through));
}
function readPlans(rows,d) {
  const keys=new Set(), members=new Set();
  return rows.map(row=>{
    check(Array.isArray(row) && [5,6].includes(row.length));
    const [key,x,y,plans,scheduled,through='']=row;
    check(planId(key) && !keys.has(key) && validCounts(x,y) && Array.isArray(plans) && Array.isArray(scheduled));
    check(row.length===5 || (validDate(through) && scheduled.every(e=>e.date>through)));
    keys.add(key);
    const group={key,x,y,plans,scheduled,through};
    for(const id of planMembers(group)) {
      check(planId(id) && !members.has(id));
      members.add(id);
    }
    d.plans.push(...plans);
    d.entries.push(...scheduled);
    return group;
  });
}

// Store payments already shown by a disappearing schedule and suppress any
// backfill from its replacement. Existing rows (including skips) always win.
function preservePayments(before,after,entries,through) {
  const old=new Map(before.map(p=>[p.id,p])), incoming=new Map(after.map(p=>[p.id,p]));
  function pin(p,skip) {
    if(!p.auto) return;
    const start=p.auto.slice(0,7)>p.from?p.auto.slice(0,7):p.from;
    for(let m=start;m<=through.slice(0,7) && (!p.until || m<p.until);m=shift(m,1)) {
      for(const e of automaticPayments(p,m,through)) {
        if(entries.has(e.id)) continue;
        if(entries.size>=500000 || !planId(e.id))
          throw Error('Cannot preserve the full payment history. Nothing changed.');
        entries.set(e.id,skip?{...e,skip:true}:e);
      }
    }
  }
  for(const [id,p] of old) {
    const other=incoming.get(id);
    if(other && samePlan({plans:[p]},{plans:[other]})) incoming.delete(id);
    else pin(p,false);
  }
  for(const p of incoming.values()) pin(p,true);
}

// Use the complete authenticated plan, including unchanged or older versions.
// A transaction-only packet must never be interpreted as an empty plan.
function replacePlan(d,pair,changes) {
  check(changes.hasPlan===true);
  const plans=changes.full?.source.plans||changes.plans.flatMap(g=>g.plans), entries=new Map(d.entries.map(e=>[e.id,e]));
  const through=today();
  preservePayments(d.plans,plans,entries,through);
  const next=validate({...d,plans,entries:[...entries.values()]});
  const local=planGroups(d,pair.planVersions), versions=new Map();
  for(const g of changes.plans) {
    const prev=local.get(g.key);
    let x=Math.max(g.x,prev?.x||0), y=Math.max(g.y,prev?.y||0);
    if((x>g.x || y>g.y) && !samePlan({plans:prev.plans},{plans:g.plans}))
      [x,y]=nextVersion(pair.side,x,y);
    const automatic=g.plans.some(p=>p.auto) || g.scheduled.length || prev?.scheduled.length;
    const boundary=automatic?through:paymentBoundary([prev,g],through);
    versions.set(g.key,withBoundary([x,y,g.plans.map(p=>p.id)],boundary));
    local.delete(g.key);
  }
  // Keep deletion clocks for categories absent from the sender, even when
  // the normal merge has nothing to review or the local version is newer.
  for(const g of local.values()) {
    const counts=g.plans.length||g.scheduled.length?nextVersion(pair.side,g.x,g.y):[g.x,g.y];
    versions.set(g.key,[...counts,[]]);
  }
  const updated={...pair,planVersions:[...versions],last:new Date().toISOString()};
  return {next,pair:verifyPair(updated,next)};
}

// A category may already exist on both phones under different IDs. Group
// overlapping versions for a single choice, including renames and removals.
// Non-overlapping histories and unrelated categories can merge independently.
function relatedPlans(local,remote) {
  const links=new Map(), owners=new Map(), ranges=[];
  function root(k) {
    while(links.has(k)) k=links.get(k);
    return k;
  }
  function join(a,b) {
    a=root(a);
    b=root(b);
    if(a!==b) links.set(b,a);
  }
  for(const g of [...local.values(),...remote.values()]) {
    for(const id of planMembers(g)) {
      if(owners.has(id)) join(g.key,owners.get(id));
      owners.set(id,g.key);
    }
    for(const p of g.plans) ranges.push({key:g.key,name:categoryKey(p),from:p.from,end:p.until||'9999-12'});
  }
  const last=new Map();
  for(const range of ranges.sort((a,b)=>a.from.localeCompare(b.from))) {
    const prev=last.get(range.name);
    if(prev && prev.end>range.from) join(prev.key,range.key);
    if(!prev || prev.end<range.end) last.set(range.name,range);
  }
  const groups=new Map();
  for(const key of new Set([...local.keys(),...remote.keys()])) {
    const id=root(key);
    if(!groups.has(id)) groups.set(id,[]);
    groups.get(id).push(key);
  }
  return groups.values();
}
function reviewPlans(d,pair,groups) {
  if(!groups.length) return [];
  const here=planGroups(d,pair.planVersions), there=new Map(groups.map(g=>[g.key,g]));
  const result=[], day=today();
  for(const keys of relatedPlans(here,there)) {
    const newer=(a,b)=>keys.some(k=>a.has(k) && (!b.has(k) || a.get(k).x>b.get(k).x || a.get(k).y>b.get(k).y));
    if(!newer(there,here)) continue;
    const through=paymentBoundary(keys.flatMap(k=>[here.get(k),there.get(k)]),day);
    const shared=g=>g && through?{...g,scheduled:g.scheduled.filter(e=>e.date>through)}:g;
    const local=keys.map(k=>shared(here.get(k))).filter(Boolean), remote=keys.map(k=>shared(there.get(k))).filter(Boolean);
    const active=list=>list.some(g=>activePlans(g,current()).length);
    const same=keys.every(k=>samePlan(shared(here.get(k)),shared(there.get(k))));
    const kind=same?'same':newer(here,there)?'conflict':active(local)&&!active(remote)?'delete':
      !local.some(g=>g.plans.length||g.scheduled.length)?'add':'edit';
    const versions=keys.map(key=>{
      const a=here.get(key), b=there.get(key);
      return {key,x:Math.max(a?.x||0,b?.x||0),y:Math.max(a?.y||0,b?.y||0)};
    });
    result.push({id:'plan:'+keys[0],type:'plan',kind,local,remote,versions,through});
  }
  return result;
}
function applyPlans(d,pair,items,choices,entries) {
  const plans=new Map(d.plans.map(p=>[p.id,p])), versions=new Map(pair.planVersions);
  for(const item of items) {
    const choice=choices.get(item.id);
    if(item.kind==='conflict') check(['keep','take'].includes(choice));
    const selected=choice==='keep'?item.local:item.remote;
    const through=item.through;
    // Acknowledging equal records must not move them to the end of a list.
    if(item.kind!=='same') {
      if(through) preservePayments(item.local.flatMap(g=>g.plans),selected.flatMap(g=>g.plans),entries,through);
      for(const g of item.local) {
        for(const p of g.plans) plans.delete(p.id);
        for(const e of g.scheduled) entries.delete(e.id);
      }
    }
    const chosen=new Map(selected.map(g=>[g.key,g]));
    for(const {key,x,y} of item.versions) {
      const g=chosen.get(key)||{plans:[],scheduled:[]};
      for(const p of g.plans) plans.set(p.id,p);
      for(const e of g.scheduled) entries.set(e.id,e);
      // Record the rejected IDs too, so a return scan removes the losing copy.
      const counts=item.kind==='conflict'?nextVersion(pair.side,x,y):[x,y];
      versions.set(key,withBoundary([...counts,[...planMembers(g)]],through));
    }
  }
  return {plans:[...plans.values()],planVersions:[...versions]};
}
