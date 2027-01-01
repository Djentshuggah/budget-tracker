'use strict';

const kinds = ['Expense','Income','Savings'];
const repeats = ['Monthly','Weekly','Every two weeks','Twice monthly','Yearly','Every N months','Every N years','Selected months'];
const blank = () => ({version:1,settings:{currency:'',dark:false},plans:[],entries:[],projects:[]});
const pad = n => String(n).padStart(2,'0');
function today() {
  const d = new Date();
  return [d.getFullYear(), pad(d.getMonth()+1), pad(d.getDate())].join('-');
}
const current = () => today().slice(0,7);
const index = m => Number(m.slice(0,4))*12 + Number(m.slice(5,7))-1;
function shift(m,n) {
  const i = index(m)+n;
  return Math.floor(i/12)+'-'+pad(i%12+1);
}
const days = m => new Date(Date.UTC(Number(m.slice(0,4)),Number(m.slice(5,7)),0)).getUTCDate();
const calendarDay=d=>Date.UTC(+d.slice(0,4),+d.slice(5,7)-1,+d.slice(8))/86400000;
const sum = (list,fn) => list.reduce((total,row) => total+fn(row),0);
const validMonth = m => typeof m==='string' && /^(19|20|21)\d\d-(0[1-9]|1[0-2])$/.test(m);
const validDate = d => typeof d==='string' && /^\d{4}-\d\d-\d\d$/.test(d) &&
  validMonth(d.slice(0,7)) && +d.slice(8)>0 && +d.slice(8)<=days(d.slice(0,7));
const activePlans = (data,m) => data.plans.filter(p=>p.from<=m && (!p.until || m<p.until));
const categoryKey = p => p.kind+'|'+p.name.trim().toLowerCase();
function dates(p,m) {
  const n = days(m), a = p.anchor;
  if (p.repeat==='Selected months' && !p.months.includes(+m.slice(5))) return [];
  if (p.repeat==='Weekly' || p.repeat==='Every two weeks') {
    const step = p.repeat==='Weekly'?7:14;
    const delta = calendarDay(a)-calendarDay(m+'-01');
    const result = [];
    for(let d=1+(delta%step+step)%step;d<=n;d+=step) result.push(d);
    return result;
  }
  const interval = {'Yearly':12,'Every N months':p.interval,'Every N years':12*p.interval}[p.repeat] || 1;
  if (a && (index(m)-index(a))%interval) return [];
  const first = Math.min(n,Number(a.slice(8))||1);
  return p.repeat==='Twice monthly' ? [first,Math.min(p.second,n)] : [first];
}
function target(p,m) {
  if (!p.anchor) {
    const rate = {'Weekly':52/12,'Every two weeks':26/12,'Yearly':1/12,
      'Every N months':1/p.interval,'Every N years':1/(12*p.interval)}[p.repeat];
    if (rate) return Math.round(p.amount*rate);
  }
  return p.amount*dates(p,m).length;
}
const byMonth=new WeakMap();
function* automaticPayments(p,m,through) {
  if(!p.auto) return;
  for(const day of dates(p,m)) {
    const date=m+'-'+pad(day);
    if(date<=through && date>=p.auto)
      yield {id:p.id+'@'+date,date,kind:p.kind,name:p.name,category:p.name,amount:p.amount,pending:false,skip:false};
  }
}
function transactions(data,m,through=today()) {
  if(byMonth.get(data)?.count!==data.entries.length) {
    const months=new Map();
    for(const e of data.entries) {
      const key=e.date.slice(0,7);
      if(!months.has(key)) months.set(key,[]);
      months.get(key).push(e);
    }
    byMonth.set(data,{months,count:data.entries.length});
  }
  const rows=[...(byMonth.get(data).months.get(m)||[])];
  const seen = new Set(rows.map(e=>e.id));
  for(const p of activePlans(data,m))
    for(const e of automaticPayments(p,m,through)) if(!seen.has(e.id)) rows.push(e);
  // ISO dates sort without a device locale. Keep stored order for ties.
  return rows.filter(e=>!e.skip).sort((a,b)=>a.date===b.date?0:a.date>b.date?-1:1);
}
function cashFlow(income,expenses,savings) {
  return {income,expenses,savings,net:income-expenses-savings};
}
const isPosted=(e,through)=>!e.pending && e.date<=through;
const entryKey=e=>categoryKey({kind:e.kind,name:e.category});
function groupTotals(groups,field) {
  const total=kind=>sum(groups,g=>g.kind===kind?g[field]:0);
  return cashFlow(total('Income'),total('Expense'),total('Savings'));
}
function report(data,m,through=today()) {
  const rows = transactions(data,m,through);
  const posted = rows.filter(e=>isPosted(e,through));
  const groups = activePlans(data,m).map(p=>({...p,limit:target(p,m),spent:0,count:0}));
  const byCategory=new Map(groups.map(g=>[categoryKey(g),g]));
  for(const e of posted) {
    const key=entryKey(e);
    let g=byCategory.get(key);
    if(!g) {
      g={kind:e.kind,name:e.category,limit:0,spent:0,count:0,repeat:'Unplanned'};
      groups.push(g);
      byCategory.set(key,g);
    }
    g.spent+=e.amount;
    g.count++;
  }
  const expenses = groups.filter(g=>g.kind==='Expense');
  const fixed = g=>g.auto || g.repeat==='Selected months' || (g.anchor && g.repeat!=='Monthly');
  const planned=groupTotals(groups,'limit'), actual=groupTotals(groups,'spent');
  const limit=planned.expenses, spent=actual.expenses;
  for(const g of expenses) g.reserved=fixed(g)?Math.max(0,g.limit-Math.max(0,g.spent)):0;
  const reserve=sum(expenses,g=>g.reserved);
  // Posted savings and paid bills have already reduced actual net cash.
  const savingsLeft=planned.savings?Math.max(0,planned.savings-actual.savings):0;
  const pace=Math.round(sum(expenses,g=>fixed(g)?Math.min(g.limit,Math.max(0,g.spent)):
    g.limit*Number(through.slice(8))/days(m)));
  return {rows,groups,expenses,limit,spent,reserve,pace,count:posted.length,left:limit-spent,
    planned,actual,savingsLeft,afterReserves:actual.net-reserve-savingsLeft};
}

// Plan edits create new IDs. Combine the same category across months using
// the ledger's name and type rules, keeping each month's original target.
function addCategoryMonth(categories,month,groups) {
  for(const g of groups) {
    const key=categoryKey(g);
    if(!categories.has(key))
      categories.set(key,{kind:g.kind,name:g.name,planned:0,actual:0,hasPlan:false,months:[]});
    const category=categories.get(key);
    if(g.repeat!=='Unplanned') {
      category.name=g.name;
      category.hasPlan=true;
    }
    let part=category.months.at(-1);
    if(part?.month!==month) {
      part={month,planned:0,actual:0,count:0};
      category.months.push(part);
    }
    part.planned+=g.limit;
    part.actual+=g.spent;
    part.count+=g.count;
    category.planned+=g.limit;
    category.actual+=g.spent;
  }
}
function categoryEntries(data,month,key,through=today()) {
  return transactions(data,month,through).filter(e=>isPosted(e,through) && entryKey(e)===key);
}

const canIncludeCurrentMonth=period=>period==='ytd'||period==='12m';
function cashHistory(data,period='ytd',through=today(),includeCurrentMonth=true) {
  const currentMonth=through.slice(0,7), year=through.slice(0,4);
  check(canIncludeCurrentMonth(period) || (validMonth(period+'-01') && period<year));
  const cutoff=includeCurrentMonth?currentMonth:shift(currentMonth,-1);
  const end=canIncludeCurrentMonth(period)?cutoff:period+'-12';
  // Roll both boundaries for 12 months. YTD always starts in this year's January.
  const start=period==='12m'?shift(end,-11):(period==='ytd'?year:period)+'-01';
  const months=[], categories=new Map();
  let cumulative=0;
  for(let m=start;m<=end;m=shift(m,1)) {
    const {planned,actual,count,groups}=report(data,m,through);
    addCategoryMonth(categories,m,groups);
    cumulative+=actual.net;
    months.push({month:m,planned,actual,count,cumulative});
  }
  const totals=field=>cashFlow(sum(months,r=>r[field].income),sum(months,r=>r[field].expenses),
    sum(months,r=>r[field].savings));
  return {start,end:months.length?end:null,months,categories:[...categories.values()],planned:totals('planned'),
    actual:totals('actual'),count:sum(months,r=>r.count)};
}
// Only completed months roll a saved opening balance forward. The current
// month always uses its full plan, so today's transactions cannot count twice.
function openingForMonth(data,balance,start) {
  if(!balance || balance.month>start) return null;
  let amount=balance.amount;
  for(let m=balance.month;m<start;m=shift(m,1))
    amount+=report(data,m,start+'-01').actual.net;
  return amount;
}
function monthlyPlan(data,month) {
  const groups=activePlans(data,month).map(p=>({...p,limit:target(p,month)}));
  return {groups,planned:groupTotals(groups,'limit')};
}
function planProjection(data,start=current(),balance=null) {
  const opening=openingForMonth(data,balance,start);
  const months=[];
  let cumulative=0, lowest=null;
  for(let i=0;i<12;i++) {
    const month=shift(start,i);
    const {groups,planned}=monthlyPlan(data,month);
    cumulative+=planned.net;
    const point={month,groups,planned,cumulative,closing:(opening??0)+cumulative};
    months.push(point);
    if(!lowest || point.cumulative<lowest.cumulative) lowest=point;
  }
  return {months,opening,net:cumulative,lowest,buffer:Math.max(0,-lowest.closing)};
}
function estimate(data,start=current(),balance=null) {
  const opening=openingForMonth(data,balance,start);
  const reserved=opening!==null && balance.includesSaved?sum(data.projects,p=>p.saved):0;
  const available=(opening??0)-reserved;
  // Without an opening balance, keep the original next-month start. With
  // one, use the same whole current month as Forecast before moving on.
  const cash=[];
  let total=available, average=0, next=0;
  for(let i=opening===null?1:0;i<=600;i++) {
    const m=shift(start,i);
    const change=monthlyPlan(data,m).planned.net;
    total+=change;
    cash.push({month:m,total});
    if(i===1) next=change;
    if(i>=1 && i<=12) average+=change;
  }
  let needed=0;
  const projects=data.projects.map(p=>{
    const remaining=Math.max(0,p.amount-p.saved);
    const fromBalance=Math.min(remaining,Math.max(0,available-needed));
    needed+=remaining;
    const funded=cash.find(r=>r.total>=needed);
    return {...p,remaining,fromBalance,start:!remaining||available>=needed?'ready':funded?shift(funded.month,1):''};
  });
  return {projects,opening,reserved,available,average:Math.round(average/12),next};
}

function check(ok) {
  if(!ok) throw Error('Invalid record or unsupported backup format.');
}
const schema = {
  settings:['currency','dark'],
  plans:['id','name','kind','amount','from','until','repeat','anchor','interval','second','months','auto'],
  entries:['id','name','kind','amount','date','category','pending','skip'],
  projects:['id','name','amount','saved']
};
const exact=(obj,keys)=>check(obj && Object.keys(obj).length===keys.length && keys.every(k=>Object.hasOwn(obj,k)));
function validate(data) {
  exact(data,['version',...Object.keys(schema)]);
  check(data.version===1);
  exact(data.settings,schema.settings);
  check(typeof data.settings.dark==='boolean' && typeof data.settings.currency==='string' &&
    /^(?:[A-Z]{3})?$/.test(data.settings.currency));
  const label=s=>typeof s==='string' && s.trim() && s.length<=500 && !/[\u0000-\u001f]/.test(s);
  const amount=n=>Number.isSafeInteger(n) && Math.abs(n)<100000000000;
  for(const type of ['plans','projects','entries']) {
    check(Array.isArray(data[type]) && data[type].length<=500000);
    const ids=new Set();
    for(const r of data[type]) {
      exact(r,schema[type]);
      check(label(r.id) && /^[\w@-]{1,120}$/.test(r.id) && !ids.has(r.id));
      ids.add(r.id);
      check(label(r.name) && amount(r.amount));
      if(type==='projects') {
        check(r.amount>0 && amount(r.saved) && r.saved>=0);
        continue;
      }
      check(kinds.includes(r.kind));
      if(type==='entries') {
        check(validDate(r.date) && label(r.category) && typeof r.pending==='boolean' && typeof r.skip==='boolean');
        continue;
      }
      check(validMonth(r.from) && (r.until==='' || (validMonth(r.until) && r.until>r.from)));
      check(r.amount>=0 && repeats.includes(r.repeat) && (r.anchor==='' || validDate(r.anchor)));
      check(r.auto==='' || (validDate(r.auto) && r.anchor));
      check(Number.isInteger(r.interval) && r.interval>=1 && r.interval<=1200);
      check(Number.isInteger(r.second) && r.second>=1 && r.second<=31);
      check(r.repeat!=='Twice monthly' || (+r.anchor.slice(8)<=27 && r.second>(+r.anchor.slice(8)||1)));
      check(Array.isArray(r.months) && r.months.every(n=>Number.isInteger(n)&&n>=1&&n<=12));
      check(r.repeat!=='Selected months' || r.months.length);
    }
  }
  const ends=new Map();
  for(const p of [...data.plans].sort((a,b)=>a.from.localeCompare(b.from))) {
    const key=categoryKey(p);
    if(ends.get(key)>p.from) throw Error('A category with this name already exists.');
    ends.set(key,p.until||'9999-12');
  }
  return data;
}

// All CSV cells are typed. Prefix text to prevent spreadsheet formula evaluation.
const columns=['version','table',...new Set(Object.values(schema).flat())];
function csv(data) {
  const quote=s=>'"'+String(s).replaceAll('"','""')+'"';
  const lines=[columns.join(',')];
  for(const [type,keys] of Object.entries(schema)) {
    for(const row of type==='settings'?[data.settings]:data[type]) {
      const values=columns.slice(2).map(k=>keys.includes(k)?quote('v:'+JSON.stringify(row[k])):'');
      lines.push([1,type,...values].join(','));
    }
  }
  return lines.join('\r\n');
}
function readCsv(raw) {
  const lines=raw.replace(/^\uFEFF/,'').trimEnd().split(/\r?\n/);
  check(lines.shift()===columns.join(','));
  const data=blank();
  let settings=false;
  for(const line of lines) {
    const cells=[];
    let value='',quoted=false;
    for(let i=0;i<line.length;i++) {
      const ch=line[i];
      if(ch==='"') {
        if(quoted && line[i+1]==='"') {value+='"';i++;}
        else quoted=!quoted;
      } else if(ch===',' && !quoted) {cells.push(value);value='';}
      else value+=ch;
    }
    cells.push(value);
    const type=cells[1];
    check(!quoted && cells.length===columns.length && cells[0]==='1' && Object.hasOwn(schema,type));
    const row={};
    for(let i=2;i<columns.length;i++) {
      const k=columns[i];
      if(schema[type].includes(k)) {
        check(cells[i].startsWith('v:'));
        row[k]=JSON.parse(cells[i].slice(2));
      } else check(!cells[i]);
    }
    if(type==='settings') {check(!settings);settings=true;data.settings=row;}
    else data[type].push(row);
  }
  check(settings);
  return validate(data);
}
