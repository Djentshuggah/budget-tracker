'use strict';

// changePlan gives each edit a new ID and can keep the previous version for
// past months. One pairing-local key follows the category through these edits.
// Keep its stored automatic payments with it, never its generated occurrences.
const planId=id=>typeof id==='string' && /^[\w@-]{1,120}$/.test(id);
const scheduleId=e=>e.id.endsWith('@'+e.date)?e.id.slice(0,-11):'';
const planMembers=g=>new Set([...g.plans.map(p=>p.id),...g.scheduled.map(scheduleId)]);
const planVersion=g=>[g.key,[g.x,g.y,[...planMembers(g)]]];
function planGroups(d,versions=[],edit) {
  const groups=new Map(), owners=new Map();
  function add(key,x=0,y=0) {
    const group={key,x,y,plans:[],scheduled:[]};
    groups.set(key,group);
    return group;
  }
  for(const [key,[x,y,ids]] of versions) {
    const group=add(key,x,y);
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
    if(id) owners.get(id)?.scheduled.push(e);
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
  const after=planGroups(next,pair.planVersions,edit);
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
  for(const [key,[x,y,members]] of pair.planVersions) {
    check(planId(key) && !keys.has(key) && validCounts(x,y) && Array.isArray(members));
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
  return [...planGroups(d,pair.planVersions).values()].map(g=>[g.key,g.x,g.y,g.plans,g.scheduled]);
}
function readPlans(rows,d) {
  const keys=new Set(), members=new Set();
  return rows.map(row=>{
    check(Array.isArray(row) && row.length===5);
    const [key,x,y,plans,scheduled]=row;
    check(planId(key) && !keys.has(key) && validCounts(x,y) && Array.isArray(plans) && Array.isArray(scheduled));
    keys.add(key);
    const group={key,x,y,plans,scheduled};
    for(const id of planMembers(group)) {
      check(planId(id) && !members.has(id));
      members.add(id);
    }
    d.plans.push(...plans);
    d.entries.push(...scheduled);
    return group;
  });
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
  const result=[];
  for(const keys of relatedPlans(here,there)) {
    const newer=(a,b)=>keys.some(k=>a.has(k) && (!b.has(k) || a.get(k).x>b.get(k).x || a.get(k).y>b.get(k).y));
    if(!newer(there,here)) continue;
    const local=keys.map(k=>here.get(k)).filter(Boolean), remote=keys.map(k=>there.get(k)).filter(Boolean);
    const active=list=>list.some(g=>activePlans(g,current()).length);
    const same=keys.every(k=>samePlan(here.get(k),there.get(k)));
    const kind=same?'same':newer(here,there)?'conflict':active(local)&&!active(remote)?'delete':
      !local.some(g=>g.plans.length||g.scheduled.length)?'add':'edit';
    const versions=keys.map(key=>{
      const a=here.get(key), b=there.get(key);
      return {key,x:Math.max(a?.x||0,b?.x||0),y:Math.max(a?.y||0,b?.y||0)};
    });
    result.push({id:'plan:'+keys[0],type:'plan',kind,local,remote,versions});
  }
  return result;
}
function applyPlans(d,pair,items,choices,entries) {
  const plans=new Map(d.plans.map(p=>[p.id,p])), versions=new Map(pair.planVersions);
  for(const item of items) {
    const choice=choices.get(item.id);
    if(item.kind==='conflict') check(['keep','take'].includes(choice));
    for(const g of item.local) {
      for(const p of g.plans) plans.delete(p.id);
      for(const e of g.scheduled) entries.delete(e.id);
    }
    const selected=new Map((choice==='keep'?item.local:item.remote).map(g=>[g.key,g]));
    for(const {key,x,y} of item.versions) {
      const g=selected.get(key)||{plans:[],scheduled:[]};
      for(const p of g.plans) plans.set(p.id,p);
      for(const e of g.scheduled) entries.set(e.id,e);
      // Record the rejected IDs too, so a return scan removes the losing copy.
      const counts=item.kind==='conflict'?nextVersion(pair.side,x,y):[x,y];
      versions.set(key,[...counts,[...planMembers(g)]]);
    }
  }
  return {plans:[...plans.values()],planVersions:[...versions]};
}
