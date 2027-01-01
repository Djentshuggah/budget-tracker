'use strict';
const $ = selector => document.querySelector(selector);
const main = $('main'), dialog = $('dialog'), form = $('form');
const esc = value => String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const amountFormat = new Intl.NumberFormat(undefined,{minimumFractionDigits:2,maximumFractionDigits:2});
const amountText = cents => amountFormat.format(Math.abs(cents)/100);
const money = cents => (cents<0?'−':'') + (data.settings.currency?data.settings.currency+' ':'') + amountText(cents);
const postedText = cents => (cents<0?'−':'')+amountText(cents);
const signed = cents => (cents>0?'+':cents<0?'−':'')+amountText(cents);
const tone = cents => cents>0?'good':cents<0?'bad':'';
const monthName = m => new Date(m+'-01T12:00:00').toLocaleDateString(undefined,{month:'long',year:'numeric'});
const uid = () => crypto.randomUUID();
const btn = (action,label,id='',style='') => '<button type="button" class="'+style+'" data-action="'+action+'" data-id="'+esc(id)+'">'+label+'</button>';
const row = (a,b) => '<div class="row"><span>'+a+'</span><span class="push">'+b+'</span></div>';
const line = (action,id,label,amount,sub,bar='') => btn(action,row(esc(label),amount)+bar+'<small>'+esc(sub)+'</small>',id,'line');
const meter = (a,b) => '<progress aria-label="Progress" class="'+(a>b?'bad':'')+'" value="'+Math.max(0,Math.min(a,b))+'" max="'+Math.max(b,1)+'"></progress>';
const card = html => '<div class="card">'+html+'</div>';
const group = html => '<section>'+html+'</section>';
const diff = left => '<span class="'+(left<0?'bad':'good')+'">'+money(Math.abs(left))+(left<0?' over':' left')+'</span>';
const emptyPlan = () => card('<h2>Start your plan</h2><p>Add a category and choose how often it repeats. You can include income and savings for project estimates.</p>'+btn('category','+ Add category'));
let db, data, revision=0, page='overview', month=current(), filter='', timer, submitting=false, saveAction, resume, stale=false;
function notice(message) {
  const out=$('output');
  out.textContent=message;
  out.hidden=false;
  clearTimeout(timer);
  timer=setTimeout(()=>out.hidden=true,4000);
}
function fail(error) {
  const message=error.constructor===Error ? error.message : 'Could not complete this change. Check storage or file format.';
  if(dialog.open) $('[role=alert]').textContent=message;
  else notice(message);
}
function picker() {
  return '<div class="row month"><input type="month" aria-label="Month" min="1900-01" max="2199-12" value="'+month+'">'+
    btn('earlier','‹','','push')+btn('later','›')+'</div>';
}
function spendingSplit(r) {
  if(!r.reserve) return '';
  const bills=r.expenses.filter(g=>g.reserved);
  return '<div class="spending-split"><details><summary>'+row('Reserved for bills',money(r.reserve))+'</summary>'+
    bills.map(g=>row(esc(g.name),money(g.reserved))).join('')+
    '<p>These are the unpaid amounts for automatic payments, bills in selected months and other dated, non-monthly bills. Savings appear in cash flow below.</p></details>'+
    row('For other expenses',money(r.left-r.reserve))+'</div>';
}
function cashTable(r,future=false) {
  const cell=(value,net)=>'<td'+(net?' class="'+tone(value)+'"':'')+'>'+
    (net?signed(value):postedText(value))+'</td>';
  const item=(label,key)=>'<tr><th scope="row">'+label+'</th>'+cell(r.planned[key],key==='net')+
    (future?'':cell(r.actual[key],key==='net'))+'</tr>';
  return '<table class="cash-table"><thead><tr><th scope="col">'+esc(data.settings.currency||'Amount')+'</th>'+
    '<th scope="col">Plan</th>'+(future?'':'<th scope="col">Posted</th>')+'</tr></thead><tbody>'+
    item('Income','income')+item('Expenses','expenses')+item('Savings','savings')+item('Net cash','net')+'</tbody></table>';
}
function monthlyCash(r,now,future) {
  if(!r.groups.length) return '';
  const reserves=now && (r.reserve || r.planned.savings)?
    '<div class="cash-reserves">'+row('Bills still reserved',money(-r.reserve))+
      row('Savings still planned',money(-r.savingsLeft))+
      row('After bills &amp; savings','<b class="'+tone(r.afterReserves)+'">'+money(r.afterReserves)+'</b>')+
      '<p>'+(r.actual.income===0?'Posted income is zero so far. ':'')+
      'This sets aside the two amounts above from posted net cash. It excludes your starting balance and future income.</p></div>':'';
  return card('<h3>Monthly cash flow</h3><p>Income − expenses − savings</p>'+cashTable(r,future)+reserves);
}
function overview() {
  const r=report(data,month), future=month>current(), now=month===current();
  const status=future?'Planned spending':!r.count?'No posted transactions':!r.limit?'No expense budget':
    r.left<0?'Over budget':now?(r.spent>r.pace?money(r.spent-r.pace)+' above pace':'On track · '+money(r.pace-r.spent)+' below pace'):'Within budget';
  const hero='<div class="hero"><small>'+(future?'Expense budget':r.left<0?'Over expense budget':'Expense budget left')+'</small><strong>'+
    money(Math.abs(r.left))+'</strong>'+meter(r.spent,r.limit)+row(money(r.spent)+' spent',money(r.limit)+' budget')+
    '<b class="'+(r.left<0 || (now && r.spent>r.pace)?'bad':'')+'">'+status+'</b>'+(now?spendingSplit(r):'')+'</div>';
  const bills=r.expenses.filter(p=>p.limit && ['Yearly','Every N months','Every N years','Selected months'].includes(p.repeat));
  const categories=r.expenses.filter(p=>p.limit||p.spent).sort((a,b)=>b.spent-a.spent);
  return picker()+hero+monthlyCash(r,now,future)+
    (bills.length?card('<h3>Irregular expenses included</h3>'+bills.map(p=>row(esc(p.name)+' · '+schedule(p),money(p.limit))).join('')):'')+
    (categories.length?'<h2>Spending by category</h2>'+group(categories.map(p=>line('filter',p.name,p.name,diff(p.limit-p.spent),
      money(p.spent)+' of '+money(p.limit),meter(p.spent,p.limit))).join('')):!r.groups.length?emptyPlan():'')+
    (r.groups.length?'<p>Pace spreads flexible spending over the month. Scheduled bills count as paid up to their target. Posted figures exclude pending and future entries.</p>':'');
}
let range=null, shown=new Map(), limit=50;
function periodEditor() {
  edit('Activity report',select('period','Period',['Day','Week','Month','Year','Custom'],range?.period||'Month')+
    input('from','Reference or start date',range?.from||month+'-01','date','required')+
    input('to','Custom end date',range?.to||month+'-'+days(month),'date')+
    input('query','Search description or category',range?.query||'')+'<p>Weeks start on Monday. Totals include only posted entries.</p>',(_,v)=>{
      check(validDate(v.from));
      const m=v.from.slice(0,7), y=m.slice(0,4), d=new Date(v.from);
      if(v.period==='Day') v.to=v.from;
      if(v.period==='Week') {
        d.setUTCDate(d.getUTCDate()-(d.getUTCDay()+6)%7);
        v.from=d.toISOString().slice(0,10);
        d.setUTCDate(d.getUTCDate()+6);
        v.to=d.toISOString().slice(0,10);
      }
      if(v.period==='Month') {v.from=m+'-01';v.to=m+'-'+days(m);}
      if(v.period==='Year') {v.from=y+'-01-01';v.to=y+'-12-31';}
      if(!validDate(v.from)||!validDate(v.to)||v.from>v.to) throw Error('Choose a valid range.');
      range=v;
      limit=50;
      dialog.close();
      render();
      return false;
    },'Apply');
}
function activity() {
  const rows=[];
  for(let m=range?range.to.slice(0,7):month;m>=(range?range.from.slice(0,7):month);m=shift(m,-1)) {
    for(const e of transactions(data,m)) {
      if(filter && entryKey(e)!==categoryKey({kind:'Expense',name:filter})) continue;
      if(range && (e.date<range.from || e.date>range.to ||
        !(e.name+' '+e.category).toLowerCase().includes(range.query.toLowerCase()))) continue;
      rows.push(e);
    }
  }
  const posted=rows.filter(e=>!e.pending && e.date<=today());
  shown=new Map(rows.slice(0,limit).map(e=>[e.id,e]));
  return (range?card(esc(range.from+' – '+range.to+' '+range.query)):picker())+
    row('<h1>Activity</h1>',btn('range','Search & dates'))+((filter||range)?btn('activity','Clear filter'):'')+
    (rows.length?card(rows.length+' matches'+kinds.map(k=>row(k,money(sum(posted,e=>e.kind===k?e.amount:0)))).join(''))+
      group([...shown.values()].map(e=>line('entry',e.id,e.name,money(e.amount),
      [e.date,e.category,e.kind,e.pending?'Pending':'',e.id.includes('@')?'Scheduled':''].filter(Boolean).join(' · '))).join(''))+
      (rows.length>limit?btn('more','Show more'):''):card('<p>No entries here yet.</p>'+btn('entry','Add transaction')));
}
let historyPeriod='ytd', historyView='month', includeCurrentMonth=true;
// Keep this display choice local to the app without writing to the ledger.
const currentMonthKey=()=>'pocket-ledger:'+new URL('.',location.href).pathname+':includeCurrentMonth';
try {includeCurrentMonth=localStorage.getItem(currentMonthKey())!=='false';}
catch { /* Storage may be disabled. The switch still works for this session. */ }
const shortMonthFormat=new Intl.DateTimeFormat(undefined,{month:'short'});
function shortMonth(m,acrossYears) {
  const label=shortMonthFormat.format(new Date(m+'-01T12:00:00'));
  return esc(label)+(acrossYears?' ’'+m.slice(2,4):'');
}
function cashChart(period) {
  if(!period.count) return card('<h3>Monthly net cash</h3><p>Posted transactions will appear here as you record them.</p>');
  const peak=Math.max(1,...period.months.map(r=>Math.abs(r.actual.net)));
  const acrossYears=period.start.slice(0,4)!==period.end.slice(0,4);
  const bars=period.months.map(r=>{
    const net=r.actual.net, width=net?Math.max(2,Math.abs(net)/peak*98):0;
    const plot='<svg viewBox="0 0 200 40" preserveAspectRatio="none" aria-hidden="true" class="net-plot">'+
      '<path d="M100 0V40"/>'+(net?
        '<rect x="'+(net<0?100-width:100)+'" y="12" width="'+width+'" height="16" rx="3"/>':
        r.count?'<rect x="98" y="16" width="4" height="8" rx="1"/>':'')+'</svg>';
    return '<details class="net-month"><summary><span>'+shortMonth(r.month,acrossYears)+'</span>'+
      '<span class="'+tone(net)+'">'+plot+'</span><span class="'+tone(net)+'">'+(r.count?signed(net):'—')+'</span></summary>'+
      '<div class="net-detail"><h3>'+monthName(r.month)+'</h3>'+
      (r.count?'':'<p>No posted transactions.</p>')+cashTable(r)+
      row('Running net cash','<b class="'+tone(r.cumulative)+'">'+money(r.cumulative)+'</b>')+
      btn('month','Open month',r.month)+'</div></details>';
  }).join('');
  return card('<h3>Monthly net cash'+(data.settings.currency?' · '+esc(data.settings.currency):'')+'</h3>'+
    '<p>Tap a month for the breakdown and running total.</p>'+
    '<div class="net-key"><span class="bad">← Deficit</span><span>0</span><span class="good">Surplus →</span></div>'+
    '<div class="net-bars">'+bars+'</div>'+
    (period.months.some(r=>!r.count)?'<small>— No posted transactions</small>':''));
}
const planResult = (kind,r) => (kind==='Expense'?-1:1)*(r.actual-r.planned);
function categoryBreakdown(c,acrossYears,date) {
  const delta=c.actual-c.planned;
  const result=delta?amountText(delta)+(delta>0?' over':' under'):c.hasPlan?'On plan':'Net zero';
  const totals=(c.hasPlan?amountText(c.planned)+' planned':'Unplanned')+' · '+postedText(c.actual)+' posted';
  const months=c.months.map(r=>{
    const values='<span>'+shortMonth(r.month,acrossYears)+'</span>'+
      '<span><span class="sr-only">Plan </span>'+amountText(r.planned)+'</span>'+
      '<span><span class="sr-only">Posted </span>'+postedText(r.actual)+'</span>'+
      '<span class="'+tone(planResult(c.kind,r))+'"><span class="sr-only">Difference </span>'+signed(r.actual-r.planned)+'</span>';
    if(!r.count) return '<div class="month-values">'+values+'</div>';
    return '<details class="category-month" data-month="'+r.month+'"><summary class="month-values">'+values+
      '</summary><div class="category-posts"></div></details>';
  }).join('');
  return '<details class="history-category" data-key="'+esc(categoryKey(c))+'" data-through="'+date+'">'+
    '<summary><span>'+esc(c.name)+'</span><span class="'+tone(planResult(c.kind,c))+'">'+result+'</span>'+
    '<small>'+totals+'</small></summary>'+
    '<div class="month-values month-labels"><span>Month</span><span>Plan</span><span>Posted</span>'+
    '<span aria-label="Posted minus plan">+/−</span></div>'+months+'</details>';
}
function categoryHistory(period,date) {
  if(!period.categories.length) return card('No categories or posted transactions in this period.');
  const acrossYears=period.start.slice(0,4)!==period.end.slice(0,4);
  return '<p class="history-hint">Tap a category, then a month to see transactions.'+
    (period.end===date.slice(0,7)?' The plan includes all of '+monthName(period.end)+'.':'')+'</p>'+
    kinds.map(kind=>{
      const items=period.categories.filter(c=>c.kind===kind);
      if(!items.length) return '';
      items.sort((a,b)=>planResult(kind,a)-planResult(kind,b)||a.name.localeCompare(b.name));
      return '<h2>'+(kind==='Expense'?'Expenses':kind)+(data.settings.currency?' · '+esc(data.settings.currency):'')+
        '</h2>'+group(items.map(c=>categoryBreakdown(c,acrossYears,date)).join(''));
    }).join('');
}
// Only load individual transactions for a month the user opens.
main.addEventListener('toggle',event=>{
  const el=event.target;
  if(!el.open || !el.matches('.category-month')) return;
  const posts=el.querySelector('.category-posts');
  if(posts.hasChildNodes()) return;
  const {key,through}=el.closest('.history-category').dataset;
  const entries=categoryEntries(data,el.dataset.month,key,through);
  posts.innerHTML=entries.map(e=>{
    const day=new Date(e.date+'T12:00:00').toLocaleDateString(undefined,{day:'numeric',month:'short'});
    return '<div class="row"><span>'+esc(day)+'</span><span>'+esc(e.name)+'</span><span class="push">'+
      postedText(e.amount)+'</span></div>';
  }).join('');
},true);
function historyHeadline(period,date) {
  if(!period.months.length)
    return '<div>No completed months yet</div><small>January will appear on February 1.</small>';
  const net=period.actual.net;
  const status=!period.count?'No posted activity':net>0?'Surplus':net<0?'Deficit':'Break-even';
  const end=period.end===date.slice(0,7)?date:period.end+'-'+pad(days(period.end));
  const format=d=>new Date(d+'T12:00:00').toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric'});
  const range=period.start+'-01'===end?format(end):format(period.start+'-01')+' – '+format(end);
  return '<strong>'+(net>0?'+':'')+money(net)+'</strong><div>'+status+'</div><small>'+range+'</small>';
}
function cashHistoryView(date,years) {
  const options=[['ytd','Year to date'],['12m','Last 12 months'],...[...years].map(y=>[y,y])];
  if(!options.some(([key])=>key===historyPeriod)) historyPeriod='ytd';
  const picker='<select id="historyPeriod" aria-label="Cash flow period">'+options.map(([key,name])=>
    '<option value="'+key+'"'+(key===historyPeriod?' selected':'')+'>'+name+'</option>').join('')+'</select>';
  const period=cashHistory(data,historyPeriod,date,includeCurrentMonth);
  const title=historyPeriod==='ytd'?'YTD net cash':historyPeriod==='12m'?'12-month net cash':historyPeriod+' net cash';
  const openMonth=period.end===date.slice(0,7);
  const toggle=canIncludeCurrentMonth(historyPeriod)?'<label class="current-month-toggle">Include current month'+
    '<input type="checkbox" role="switch" id="includeCurrentMonth"'+(includeCurrentMonth?' checked':'')+'></label>':'';
  const views='<div class="entry-tabs history-switch" role="group" aria-label="Group history">'+
    ['month','category'].map(view=>'<button type="button" data-action="historyView" data-id="'+view+
      '" aria-pressed="'+(historyView===view)+'">By '+view+'</button>').join('')+'</div>';
  const header=row('<h1>History</h1>',picker)+
    '<div class="hero cash-hero'+(period.actual.net<0?' deficit':'')+'"><small>'+title+'</small>'+
    historyHeadline(period,date)+toggle+'</div>'+views;
  if(!period.months.length) return header;
  if(historyView==='category') return header+categoryHistory(period,date);
  return header+cashChart(period)+card('<h3>Income − expenses − savings</h3>'+cashTable(period)+
      '<p>Posted totals exclude pending and future entries.'+(openMonth?' The plan includes all of '+monthName(period.end)+'.':'')+'</p>');
}
function history() {
  const date=today(), rows=[], years=new Set();
  let first=date;
  for(const e of data.entries) if(!e.skip && !e.pending && e.date<first) first=e.date;
  for(const p of data.plans) if(p.auto && p.auto<first) first=p.auto;
  let count=0, within=0, net=0;
  for(let m=shift(date.slice(0,7),-1);m>=first.slice(0,7);m=shift(m,-1)) {
    const r=report(data,m,date);
    if(!r.count) continue;
    if(m.slice(0,4)<date.slice(0,4)) years.add(m.slice(0,4));
    if(historyView==='category') continue;
    if(r.limit) {count++;within+=Number(r.left>=0);net+=r.left;}
    rows.push(line('month',m,monthName(m),r.limit?diff(r.left).replace(' left',' under'):'No budget',
      money(r.spent)+' spent of '+money(r.limit),meter(r.spent,r.limit)));
  }
  const view=cashHistoryView(date,years);
  if(historyView==='category') return view;
  return view+'<h2>Completed months · All years</h2>'+(count?card('<h3>'+within+' of '+count+' months within expense budget</h3><strong>'+diff(net).replace(' left',' under')+'</strong>'):'')+
    (rows.length?group(rows.join('')):card('Completed months with posted entries will appear here.'));
}
function schedule(p) {
  const label=p.repeat.replace(' N ',' '+p.interval+' ');
  return label+(!p.anchor && !['Monthly','Selected months','Twice monthly'].includes(p.repeat)?' · average':'')+(p.auto?' · automatic':'');
}
function plan() {
  const plans=activePlans(data,current());
  return row('<h1>Plan</h1>',btn('category','+ Category'))+'<p>'+monthName(current())+' targets · Changes apply from this month.</p>'+
    (plans.length?kinds.map(kind=>{
      const rows=plans.filter(p=>p.kind===kind);
      return rows.length?'<h2>'+kind+'</h2>'+group(rows.map(p=>line('category',p.id,p.name,money(target(p,current())),schedule(p))).join('')):'';
    }).join(''):emptyPlan());
}
function saveForecastBalance(forecastBalance) {
  return commit(data,{prefs:{...prefs,forecastBalance,changes:prefs.changes+1},verifyWrite:true,
    message:forecastBalance?'Forecast and Projects updated':'Starting balance cleared'});
}
function editForecastBalance() {
  const start=current(), saved=prefs.forecastBalance;
  const opening=openingForMonth(data,saved,start);
  edit('Starting balance',
    input('opening','Balance at the start of '+monthName(start)+(data.settings.currency?' ('+data.settings.currency+')':''),
      opening===null?'':(opening/100).toFixed(2),'number','required step="0.01" min="-999999999.99" max="999999999.99" inputmode="decimal"')+
    '<p>Use the balance before this month’s income, expenses and savings. Each new month carries forward the previous month’s posted net cash.</p>'+
    toggle('includesSaved','This account includes money already set aside for projects',saved?.includesSaved)+
    '<p>Tick this to keep those savings reserved for their projects. This balance stays on this device and in your backups.</p>'+
    (saved?btn('clearForecastBalance','Clear starting balance','','bad'):''),
    async (_,v)=>{
      if(current()!==start) throw Error('The month changed. Reopen Starting balance.');
      const amount=cents(v.opening);
      if(!v.opening || !Number.isSafeInteger(amount) || Math.abs(amount)>=100000000000)
        throw Error('Enter a valid opening balance.');
      await saveForecastBalance({month:start,amount,includesSaved:!!v.includesSaved});
      return false;
    },'Save balance');
}
function forecast() {
  const start=current(), saved=prefs.forecastBalance;
  const {months,net,lowest,buffer,opening}=planProjection(data,start,saved);
  const hasBalance=opening!==null, final=months.at(-1);
  const heading=row('<h1>Forecast</h1>',btn('plan','Review plan','','push'));
  const balanceButton=group(btn('forecastBalance',
    row('Starting balance','<span class="'+(opening<0?'bad':'good')+'">'+(hasBalance?money(opening)+' · Edit':'+ Add balance')+'</span>')+
    (hasBalance && saved.month<start?'<small>Carried forward from '+monthName(saved.month)+' using posted net cash.</small>':''),
    '','line forecast-balance'));
  if(!months.some(r=>r.groups.length) && !hasBalance) return heading+balanceButton+emptyPlan();
  const peak=Math.max(1,...months.flatMap(r=>[Math.abs(r.planned.net),Math.abs(r.closing)]));
  const secondLabel=hasBalance?'End balance':'Running total';
  const negative=months.filter(r=>r.planned.net<0).length;
  const bar=(value,running)=>{
    const width=value?Math.max(2,Math.abs(value)/peak*98):0;
    return '<svg viewBox="0 0 200 24" preserveAspectRatio="none" aria-hidden="true" class="forecast-bar '+tone(value)+'">'+
      '<path d="M100 0V24"/>'+(width?'<rect x="'+(value<0?100-width:100)+'" y="5" width="'+width+
        '" height="14" rx="3"'+(running?' class="running"':'')+'/>':'')+'</svg>';
  };
  const series=months.map(r=>{
    const items=r.groups.filter(g=>g.kind!=='Income' && g.limit).sort((a,b)=>b.limit-a.limit);
    return '<details class="forecast-month"><summary><span>'+shortMonth(r.month,true)+'</span>'+
      '<span>'+bar(r.planned.net,false)+bar(r.closing,true)+'</span>'+
      '<span><span class="'+tone(r.planned.net)+'"><span class="sr-only">Month </span>'+signed(r.planned.net)+'</span>'+
      '<span class="'+tone(r.closing)+'"><span class="sr-only">'+secondLabel+' </span>'+(hasBalance?postedText(r.closing):signed(r.closing))+'</span></span></summary>'+
      '<div class="net-detail"><h3>'+monthName(r.month)+'</h3>'+
      (hasBalance?row('Opening balance',money(r.closing-r.planned.net)):'')+cashTable(r,true)+
      (hasBalance?row('End balance','<b class="'+tone(r.closing)+'">'+money(r.closing)+'</b>'):'')+
      row('Running change','<b class="'+tone(r.cumulative)+'">'+money(r.cumulative)+'</b>')+
      (items.length?'<h4>Expenses &amp; savings</h4>'+items.map(g=>row(esc(g.name)+(g.kind==='Savings' && g.name.toLowerCase()!=='savings'?' · Savings':''),money(g.limit))).join(''):'')+
      '</div></details>';
  }).join('');
  const shortfalls=negative+(negative===1?' monthly shortfall':' monthly shortfalls');
  const summary=hasBalance?(negative?shortfalls+' · ':'')+'Lowest month-end '+money(lowest.closing)+' in '+monthName(lowest.month):
    buffer?shortfalls+' · An opening balance of '+money(buffer)+' covers the low point in '+monthName(lowest.month)+'.':
    negative?shortfalls+' covered by earlier surpluses.':'No monthly shortfalls';
  return heading+
    '<div class="hero cash-hero'+(final.closing<0?' deficit':'')+'"><small>'+
    (hasBalance?'Projected balance · '+monthName(final.month):'12-month net change')+'</small>'+
    '<strong>'+(!hasBalance && net>0?'+':'')+money(final.closing)+'</strong><small>'+
    (hasBalance?'12-month net change · '+(net>0?'+':'')+money(net):monthName(start)+' – '+monthName(final.month))+'</small>'+
    '<b class="'+(buffer?'bad':'')+'">'+summary+'</b></div>'+balanceButton+
    '<p>Planned income − expenses − savings. Includes this whole month. Project purchases are excluded.</p>'+
    '<section class="forecast-series"><div class="forecast-key"><span>Monthly net</span><span>'+secondLabel+'</span></div>'+
    '<small>Tap a month for the breakdown. Both bars use the same scale.</small>'+series+'</section>';
}
function projects() {
  const r=estimate(data,current(),prefs.forecastBalance);
  const hasBalance=r.opening!==null;
  const funds=hasBalance?row('Starting balance',money(r.opening))+
    (r.reserved?row('Reserved for projects',money(-r.reserved))+row('Available at start',money(r.available)):''):'';
  return row('<h1>Projects</h1>',btn('project','+ Project'))+
    (r.projects.length?card(funds+row('Next month’s net cash',money(r.next))+row('12-month average',money(r.average))+
      btn('forecast',hasBalance?'View forecast':'Add starting balance in Forecast'))+
      r.projects.map((p,i)=>card(row('<h3>'+(i+1)+'. '+esc(p.name)+'</h3>',btn('project','Edit',p.id))+
        '<small>Estimated start</small><strong class="good">'+(p.start==='ready'?(p.fromBalance?'Funded at month start':'Ready now'):p.start?monthName(p.start):'No date within 50 years')+'</strong>'+
        meter(Math.min(p.saved+p.fromBalance,p.amount),p.amount)+
        (p.fromBalance?row('From starting balance',money(p.fromBalance)):'')+
        row(money(p.saved)+' saved',money(p.remaining-p.fromBalance)+' to go')+
        (i?btn('first','Make first',p.id):''))).join(''):card('<h2>When can we afford it?</h2><p>Set a cost and the amount you’ve saved.</p>'+btn('project','Add project')))+
    '<p>'+(hasBalance?'Starting cash funds projects in order, followed by planned net cash from this month onward.':
      'Starting next month, planned income covers expenses and savings first. Surplus funds projects in order.')+
    ' Shortfalls carry forward. Start dates follow the month funding is complete. Update saved amounts manually.</p>'+btn('plan','Review plan');
}
const frequencies=['Disabled','Daily','Weekly','Every two weeks','Monthly','Custom'];
const intervals=[0,1,7,14,30];
function frequency() {return frequencies[intervals.indexOf(prefs.reminder)]||'Custom';}
function elapsed() {return prefs.last?Math.max(0,Math.floor((Date.now()-Date.parse(prefs.last))/86400000)):null;}
function due() {return prefs.reminder && (elapsed()===null || elapsed()>=prefs.reminder);}
function configure() {
  edit('Backup & lock',select('rate','Remind me in the app',frequencies,frequency())+
    input('days','Custom interval in days',prefs.reminder||7,'number','min="1" max="3650" required')+
    '<p>Monthly reminders use 30 days.</p>'+input('idle','Lock after inactivity (minutes)',prefs.idle,'number','min="1" max="1440" required')+
    '<p>Automatic locking requires device encryption.</p>',async (_,v)=>{
      await commit(data,{prefs:{...prefs,reminder:intervals[frequencies.indexOf(v.rate)]??Number(v.days),idle:Number(v.idle),changes:prefs.changes+1}});
      return false;
    });
}
const bankPanel=$('#banks');
const validBankLabel=s=>typeof s==='string' && s===s.trim() && s.length>0 && s.length<=40 &&
  !/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/.test(s);
function bankURL(raw) {
  const url=raw.trim();
  const invalid=()=>{throw Error('Use an official HTTPS website with no login details, query or fragment.');};
  if(url.length>512 || !/^https:\/\/(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}(?:\/[a-z0-9._~/-]*)?$/i.test(url)) invalid();
  const dest=new URL(url);
  if(dest.hostname.length>253 || dest.hostname.split('.').some(part=>part.startsWith('xn--')) ||
    /\/\.{1,2}(\/|$)/.test(url) || dest.pathname.includes('//')) invalid();
  return dest.href;
}
function showBanks() {
  bankPanel.innerHTML=row('<h2 id="bankTitle">Bank shortcuts</h2>',btn('closeBanks','Done'))+
    '<p>Check the address before opening. Your device may open the bank app or a new browser tab. Return here to log entries manually.</p>'+
    (prefs.banks.length?prefs.banks.map((b,i)=>'<div class="shortcut">'+
      btn('openBank',row(esc(b.label),'↗')+'<small>'+esc(b.url.slice(8))+'</small>',i,'line')+
      btn('editBank','Edit',i)+'</div>').join(''):'<p>Add a public link once to use it every month.</p>')+
    (prefs.banks.length<30?btn('editBank','+ Add shortcut','','primary'):'');
  if(!bankPanel.open) bankPanel.showModal();
}
async function saveBanks(banks) {
  await commit(data,{prefs:{...prefs,banks,changes:prefs.changes+1},safety:banks.length<=prefs.banks.length});
  showBanks();
  return false;
}
function editBank(id) {
  const old=id===''?null:prefs.banks[id];
  edit(old?'Edit shortcut':'Add shortcut',
    input('label','Display name',old?.label,'text','maxlength="40" required')+
    input('url','Official public HTTPS link',old?.url||'','url','required maxlength="512" autocapitalize="off"')+
    '<p>Use a public page from your bank. Never paste an account number, sign-in session, password or one-time link. Shortcuts are included in JSON and encrypted backups.</p>'+
    (secret?'':'<p>Device encryption is off. Enable it in Settings to protect saved links.</p>')+
    (old?btn('removeBank','Remove',id,'bad'):''),(_,v)=>{
      const label=v.label.trim(), url=bankURL(v.url);
      if(!validBankLabel(label)) throw Error('Choose a short display name.');
      const banks=[...prefs.banks];
      if(banks.some((b,i)=>String(i)!==id && b.url===url)) throw Error('This link is already saved.');
      banks[old?Number(id):banks.length]={label,url};
      return saveBanks(banks);
    },'Save shortcut');
}
function openBank(id) {
  const link=document.createElement('a');
  link.href=bankURL(prefs.banks[id].url);
  link.target='_blank';
  link.rel='noopener noreferrer';
  link.referrerPolicy='no-referrer';
  link.click();
  bankPanel.close();
}
function settings() {
  return '<h1>Settings</h1>'+card(row('Dark mode',btn('theme',data.settings.dark?'Turn off':'Turn on'))+
    row('Currency label',btn('currency',esc(data.settings.currency||'Set currency'))))+
    card('<h2>Device protection</h2>'+(secret?row('Encrypted · locks after '+prefs.idle+' min',btn('lock','Lock now')):
    '<p>Records are unencrypted on this device.</p>'+btn('encrypt','Enable encryption')))+
    '<h2>Data &amp; Backups</h2>'+card(btn('backup','Create encrypted backup','','primary')+
    '<p>Browser storage can be lost. Keep an encrypted copy off this device. Generation does not confirm that you saved the file.</p>'+
    row('Last generated',prefs.last?esc(new Date(prefs.last).toLocaleString()):'Never')+
    (prefs.last?row(elapsed()+' days ago',sizeText(prefs.size)+' · '+prefs.count+' records'):'')+
    row('Changes since backup',prefs.changes)+row('Reminder',frequency()+(frequency()==='Custom'?' · '+prefs.reminder+' days':'')+(due()?' · due':''))+
    btn('options','Reminders & auto-lock')+
    '<label>Restore from backup<input id="backup" type="file" accept=".ledger"></label>'+
    (hasSafety?btn('undo','Review recovery copy'):'') )+
    card('<h3>Readable files</h3><p>These exports are unencrypted.</p>'+btn('json','Export JSON')+' '+btn('csv','Export CSV')+
    '<label>Import data<input id="import" type="file" accept=".json,.csv"></label>')+
    card('<h3>Device storage</h3>'+row(countRecords(data)+' records',sizeText(bytesOf({data,prefs}))+' before encryption')+
    '<p id="storage">Checking storage…</p>'+btn('persist','Request persistent storage')+
    '<h3>Pocket Ledger 2.9.0</h3><p id="offline">Checking offline access…</p><p>Install from your browser. Each device has its own ledger.</p>');
}
async function storageInfo() {
  const persistent=await navigator.storage?.persisted?.().catch(()=>false);
  const stats=await navigator.storage?.estimate?.().catch(()=>null);
  if($('#storage')) $('#storage').textContent=(persistent?'Persistent storage granted. ':'Storage may be reclaimed. ')+
    (stats?'Origin uses about '+sizeText(stats.usage)+' of '+sizeText(stats.quota)+'.':'');
  const reg=await navigator.serviceWorker?.getRegistration();
  if($('#offline')) $('#offline').textContent=reg?.waiting?'Update ready. Close all app windows and reopen.':
    navigator.serviceWorker?.controller?'Offline app ready. No update waiting.':'Connect once and reload to finish offline setup.';
}
let renderedDay=today();
document.addEventListener('visibilitychange',()=>{
  if(document.hidden || !data || dialog.open || busy || page==='sync' || page==='settings') return;
  const day=today();
  if(renderedDay===day) return;
  if(month===renderedDay.slice(0,7)) month=day.slice(0,7);
  render();
});
function render() {
  endTransfer();
  renderedDay=today();
  document.documentElement.classList.toggle('dark',data.settings.dark);
  main.innerHTML=(page==='overview' && (!secret || due())?row(btn('settings',!secret?'Protect your ledger':'Backup due'),secret?btn('lock','Lock now'):(due()?btn('settings','Backup due'):'')):'')+({overview,activity,history,plan,projects,forecast,settings,sync:syncPage})[page]();
  document.querySelectorAll('nav button').forEach(b=>{
    if(b.dataset.action===page) b.setAttribute('aria-current','page');
    else b.removeAttribute('aria-current');
  });
  $('[data-action=add]').setAttribute('aria-label',page==='projects'?'Add project':page==='plan'?'Add category':'Add transaction');
  if(page==='settings') storageInfo().catch(()=>notice('Storage estimate unavailable.'));
}
function input(key,label,value='',type='text',options='') {
  return '<label>'+label+'<input name="'+key+'" type="'+type+'" value="'+esc(value)+'" '+options+'></label>';
}
const field=(key,label,val)=>input(key,label,val,'text','required maxlength="500"');
const amount=(key,label,val)=>input(key,label,val==null?'':(val/100).toFixed(2),'number','required step="0.01" inputmode="decimal"');
const toggle=(key,label,on)=>'<label><input type="checkbox" name="'+key+'" '+(on?'checked':'')+'>'+label+'</label>';
function select(key,label,values,value) {
  return '<label>'+label+'<select name="'+key+'">'+values.map(v=>'<option '+(v===value?'selected':'')+'>'+esc(v)+'</option>').join('')+'</select></label>';
}
const cents=s=>Math.round(Number(s)*100);
function edit(title,html,save,label='Save') {
  form.dataset.safety=String(title.startsWith('Edit ') || label==='Remove');
  saveAction=save;
  $('#fields').innerHTML='<h2>'+esc(title)+'</h2>'+html;
  $('[role=alert]').textContent='';
  const submit=$('button[type=submit]');
  submit.textContent=label;
  submit.classList.toggle('bad',['Remove','Replace all','Replace plan'].includes(label));
  if(!dialog.open) dialog.showModal();
  dialog.scrollTop=0;
}
function confirmChange(title,detail,save,label='Remove') {
  if(dialog.open) {
    const draft=Array.from($('#fields').children), previous=saveAction;
    const top=dialog.scrollTop, previousLabel=$('button[type=submit]').textContent;
    resume=()=>{
      $('#fields').replaceChildren(...draft);
      saveAction=previous;
      form.dataset.safety='true';
      resume=null;
      $('[role=alert]').textContent='';
      $('button[type=submit]').textContent=previousLabel;
      $('button[type=submit]').classList.remove('bad');
      dialog.scrollTop=top;
    };
  }
  edit(title,'<p>'+esc(detail)+'</p>',save,label);
}
function removeButton(action,p) {
  return p.id?btn(action,'Remove',p.id,'bad'):'';
}
function changePlan(next,old,p) {
  const m=current();
  if(old) {
    // Freeze payments already due before replacing the current schedule.
    const ids=new Set(next.entries.map(e=>e.id));
    for(const e of transactions(next,m)) {
      if(e.id.startsWith(old.id+'@') && !ids.has(e.id)) next.entries.push(e);
    }
    if(old.from===m) next.plans=next.plans.filter(x=>x.id!==old.id);
    else next.plans.find(x=>x.id===old.id).until=m;
    if(p) {
      for(const e of next.entries) {
        if(e.date.startsWith(m) && e.category===old.name && e.kind===old.kind) e.category=p.name;
      }
      if(p.auto && old.auto && p.auto<=today()) p.auto=shiftDay(today());
    }
  }
  if(p) next.plans.push(p);
}
function shiftDay(d) {
  return new Date(Date.parse(d)+86400000).toISOString().slice(0,10);
}
function category(p={}) {
  edit(p.id?'Edit category':'New category',field('name','Category name',p.name)+select('kind','Type',kinds,p.kind)+
    amount('amount','Amount per payment',p.amount)+select('repeat','Repeats',repeats,p.repeat)+
    input('interval','Interval',p.interval||1,'number','min="1" max="1200" required')+
    input('months','Month numbers, separated by commas',(p.months||[]).join(','))+
    input('anchor','Reference payment date',p.anchor,'date')+
    input('second','Second day of month',p.second||15,'number','min="1" max="31" required')+
    '<p>For irregular bills, choose a payment date to budget the full amount when due. Leave blank for a monthly average.</p>'+
    toggle('automatic','Log automatically',p.auto)+input('auto','Log from',p.auto||today(),'date')+
    '<p>Automatic payments are assumed paid. Do not enter them again. Changes keep payments already due.</p>'+
    removeButton('removePlan',p),(next,v,options)=>{
      if(v.automatic && (!v.auto || !v.anchor)) throw Error('Choose both dates for automatic logging.');
      if(v.automatic && v.auto!==p.auto && v.auto.slice(0,7)<current()) throw Error('Start automatic logging this month or later.');
      if(v.repeat==='Twice monthly' && (+v.anchor.slice(8)>27 || +v.second<=(+v.anchor.slice(8)||1)))
        throw Error('Use a first day up to 27 and a later second day.');
      const item={id:uid(),name:v.name.trim(),kind:v.kind,amount:cents(v.amount),from:current(),until:'',
        repeat:v.repeat,anchor:v.anchor,interval:Number(v.interval),second:Number(v.second),
        months:v.repeat==='Selected months'?v.months.split(',').map(Number):[],auto:v.automatic?v.auto:''};
      changePlan(next,p.id?p:null,item);
      if(p.id) options.planEdit={previous:p.id,replacement:item.id};
    });
  const el=form.elements;
  function options() {
    el.interval.parentElement.hidden=!el.repeat.value.includes(' N ');
    el.months.parentElement.hidden=el.repeat.value!=='Selected months';
    el.second.parentElement.hidden=el.repeat.value!=='Twice monthly';
    el.auto.parentElement.hidden=!el.automatic.checked;
  }
  el.repeat.onchange=el.automatic.onchange=options;
  options();
}
function entry(e={}) {
  const date=e.date||(month===current()?today():month+'-01');
  const plans=activePlans(data,date.slice(0,7));
  const options=[...new Set([e.category||filter,...plans.map(p=>p.name),'Other'].filter(Boolean))];
  edit(e.id?'Edit transaction':'New transaction',amount('amount','Amount',e.amount)+
    select('category','Category',options,e.category||filter)+select('kind','Type',kinds,e.kind)+
    input('date','Date',date,'date','required')+input('name','Description (optional)',e.name,'text','maxlength="500"')+
    toggle('pending','Pending',e.pending)+toggle('duplicate','Allow an identical transaction',false)+'<p>Use negative amounts for refunds. Check scheduled entries before adding a payment.</p>'+removeButton('removeEntry',e),(next,v)=>{
      if(e.id?.includes('@') && v.date!==date) throw Error('Remove the scheduled entry first to change its date.');
      const item={id:e.id||uid(),name:v.name.trim()||v.category,category:v.category,amount:cents(v.amount),kind:v.kind,date:v.date,pending:!!v.pending,skip:false};
      if(!item.amount) throw Error('Enter a nonzero amount.');
      if(!v.duplicate && transactions(data,item.date.slice(0,7)).some(x=>x.id!==item.id &&
        ['name','date','amount','kind','category'].every(k=>x[k]===item[k])))
        throw Error('Possible duplicate. Check Allow an identical transaction to continue.');
      next.entries=next.entries.filter(x=>x.id!==e.id);
      next.entries.push(item);
    });
  const choose=()=>{
    form.elements.kind.value=plans.find(p=>p.name===form.elements.category.value)?.kind||'Expense';
  };
  form.elements.category.onchange=choose;
  if(!e.id) {choose();attachScanner();}
  if(e.id?.includes('@')) form.elements.date.readOnly=true;
}
function project(p={}) {
  edit(p.id?'Edit project':'New project',field('name','Project name',p.name)+amount('amount','Estimated cost',p.amount)+
    amount('saved','Already set aside',p.saved||0)+removeButton('removeProject',p),(next,v)=>{
      const item={id:p.id||uid(),name:v.name.trim(),amount:cents(v.amount),saved:cents(v.saved)};
      if(p.id) next.projects[next.projects.findIndex(x=>x.id===p.id)]=item;
      else next.projects.push(item);
    });
}
form.addEventListener('submit',async event=>{
  event.preventDefault();
  if(submitting || form.querySelector('.scanner:not([hidden])')) return;
  submitting=true;
  const button=$('button[type=submit]');
  button.disabled=true;
  try {
    const next=['Save','Remove'].includes(button.textContent)?structuredClone(data):null;
    const options={safety:form.dataset.safety==='true'};
    const result=await saveAction(next,Object.fromEntries(new FormData(form)),options);
    if(result!==false) await commit(result||next,options);
  } catch(error) {fail(error);}
  finally {submitting=false;button.disabled=false;}
});
dialog.addEventListener('cancel',event=>{
  if(submitting || resume) event.preventDefault();
  if(!submitting && resume) resume();
});
dialog.addEventListener('close',()=>{
  if(dialog.open) return;
  resume=saveAction=null;
  $('#fields').replaceChildren();
});
document.addEventListener('change',event=>{
  const t=event.target;
  if(t.id==='historyPeriod') {historyPeriod=t.value;render();$('#historyPeriod').focus();return;}
  if(t.id==='includeCurrentMonth') {
    includeCurrentMonth=t.checked;
    try {localStorage.setItem(currentMonthKey(),String(includeCurrentMonth));}
    catch {notice('This choice will last until the app reloads.');}
    render();
    $('#includeCurrentMonth').focus({preventScroll:true});
    return;
  }
  if(t.type==='month' && t.id!=='shareMonth' && validMonth(t.value)) {month=t.value;filter='';render();}
  if(t.type==='file') {
    const file=t.files[0]; t.value='';
    restore(file,t.id==="backup").catch(fail);
  }
});
async function act(action,id) {
  if(submitting||busy||!data) return;
  if(action==='add' && page==='sync') {page='activity';render();}
  if(action==='add') action=page==='projects'?'project':page==='plan'?'category':'entry';
  const p=activePlans(data,current()).find(x=>x.id===id);
  const e=id && shown.get(id);
  const goal=data.projects.find(x=>x.id===id);
  switch(action) {
    case 'pairStart':if(secret && !pairing) return startPair();return;
    case 'pairScan':if(secret && !pairing) return camera('start');return;
    case 'sendQr':if(pairing) return chooseShare();return;
    case 'readQr':if(pairing) return camera('receive');return;
    case 'unpair':return confirmChange('Disconnect this phone?', 'Plans and transactions stay on both phones. Disconnect on the other phone too. Pair again to resume sharing.',async()=>{
      await commit(data,{pair:null,prefs,message:'Disconnected on this phone'});
      return false;
    },'Disconnect');
    case 'banks':if(page==='sync') render();return showBanks();
    case 'closeBanks':return bankPanel.close();
    case 'openBank':return openBank(id);
    case 'editBank':return editBank(id);
    case 'removeBank':return confirmChange('Remove shortcut?',prefs.banks[id].label+' will be removed from this ledger.',()=>
      saveBanks(prefs.banks.filter((_,i)=>String(i)!==id)));
    case 'cancel':return resume?resume():dialog.close();
    case 'forecastBalance':return editForecastBalance();
    case 'clearForecastBalance':return saveForecastBalance(null);
    case 'historyView':
      if(historyView===id) return;
      historyView=id;
      render();
      $('.history-switch [aria-pressed=true]').focus({preventScroll:true});
      return;
    case 'sync':case 'plan':case 'settings':case 'activity':case 'projects':case 'forecast':case 'overview':case 'history':
      if(page==='overview' && action==='overview') month=current();
      page=action; range=null;limit=50;filter='';break;
    case 'earlier':case 'later': {
      const m=shift(month,action==='earlier'?-1:1);
      if(validMonth(m)) month=m;
      filter='';break;
    }
    case 'month':month=id;page='overview';filter='';break;
    case 'filter':range=null;page='activity';filter=id;break;
    case 'entry':return entry(e||{});
    case 'project':return project(goal);
    case 'category':return category(p);
    case 'removePlan':return confirmChange('Remove category?',p.name+' will leave this month and future plans. Past budgets and recorded transactions stay saved.',next=>changePlan(next,p,null));
    case 'removeEntry':return confirmChange('Remove transaction?',e.name+' · '+money(e.amount),next=>{
      next.entries=next.entries.filter(x=>x.id!==id);
      if(id.includes('@')) next.entries.push({...e,skip:true});
    });
    case 'removeProject':return confirmChange('Remove project?',goal.name,next=>{next.projects=next.projects.filter(x=>x.id!==id);});
    case 'first':return commit({...data,projects:[goal,...data.projects.filter(x=>x.id!==id)]});
    case 'currency':return edit('Currency',input('currency','Three-letter currency code (optional)',data.settings.currency,'text','maxlength="3"')+
      '<p>Changes labels only. All amounts use two decimal places.</p>',(next,v)=>{next.settings.currency=v.currency.trim().toUpperCase();});
    case 'theme':return commit({...data,settings:{...data.settings,dark:!data.settings.dark}});
    case 'persist':
      if(navigator.storage?.persist) await navigator.storage.persist();
      return storageInfo();
    case 'lock':return lock();
    case 'encrypt':return protect(true);
    case 'backup':return protect(false);
    case 'undo':return preview(await getSafety(),'Local recovery point');
    case 'options':return configure();
    case 'range':return periodEditor();
    case 'more':limit+=50;break;
    case 'json':case 'csv':return confirmChange('Readable export','Anyone with this file can read your private data. Save outside public folders.',()=>{
      download(action==='json'?JSON.stringify(snapshot()):csv(data),action);
      dialog.close();
      return false;
    },'Download');
    default:return;
  }
  render(); window.scrollTo(0,0);
}
document.addEventListener('click',event=>{
  const b=event.target.closest('[data-action]');
  if(b) act(b.dataset.action,b.dataset.id||'').catch(fail);
});
if('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('controllerchange',()=>{if(page==='settings') storageInfo();});
  navigator.serviceWorker.register('./sw.js',{scope:'./'}).catch(()=>notice('Offline setup failed. Reconnect and reload.'));
}
