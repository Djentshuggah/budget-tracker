import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const source=readFileSync(new URL('../ledger.js',import.meta.url),'utf8');
const {blank,validate,report,cashHistory,categoryEntries,categoryKey,planProjection,estimate}=Function(source+
  '\nreturn {blank,validate,report,cashHistory,categoryEntries,categoryKey,planProjection,estimate};')();
const plan=(name,kind,amount,more={})=>({
  id:name,name,kind,amount,from:'2026-01',until:'',repeat:'Monthly',anchor:'',interval:1,
  second:15,months:[],auto:'',...more
});
let serial=0;
const entry=(date,category,kind,amount,more={})=>({
  id:'e'+(++serial),date,name:category,category,kind,amount,pending:false,skip:false,...more
});
const ledger=(plans,entries)=>validate({...blank(),plans,entries});
const starting=(amount,includesSaved=false,month='2026-01')=>({month,amount,includesSaved});
const project=(name,amount,saved=0)=>({id:name,name,amount,saved});

test('starting cash offsets every month-end without inflating planned income or the annual change',()=>{
  const d=ledger([plan('Pay','Income',200000),plan('Rent','Expense',100000),plan('Invest','Savings',80000),
    plan('Tax','Expense',35000,{repeat:'Selected months',months:[1]})],[
    entry('2026-01-01','Pay','Income',130000),entry('2026-01-14','Rent','Expense',150000)
  ]);
  const prior=planProjection(d,'2026-01');
  const r=planProjection(d,'2026-01',starting(12345));
  assert.equal(r.opening,12345);
  assert.equal(r.net,205000);
  assert.equal(r.net,prior.net);
  assert.equal(r.lowest.month,'2026-01');
  assert.equal(r.lowest.closing,-2655);
  assert.equal(r.buffer,2655);
  assert.equal(r.months.at(-1).closing,217345);
  assert.equal(planProjection(d,'2026-01',starting(15000)).buffer,0);
  for(let i=0;i<12;i++) {
    const m=r.months[i];
    assert.deepEqual(m.planned,prior.months[i].planned);
    assert.equal(m.closing,12345+prior.months[i].cumulative);
    assert.equal(m.closing-m.planned.net,i?r.months[i-1].closing:12345);
  }
});

test('explicit zero, negative and cleared balances change project dates without changing the average surplus',()=>{
  const d=ledger([plan('Pay','Income',25000),plan('Spend','Expense',15000)],[]);
  d.projects=[project('A',10000)];
  const none=estimate(d,'2026-01');
  const zero=estimate(d,'2026-01',starting(0));
  const deficit=estimate(d,'2026-01',starting(-20000));
  assert.equal(none.projects[0].start,'2026-03');
  assert.equal(zero.projects[0].start,'2026-02');
  assert.equal(deficit.projects[0].start,'2026-04');
  assert.equal(planProjection(d,'2026-01',starting(-20000)).months[0].closing,-10000);
  for(const r of [none,zero,deficit]) {
    assert.equal(r.next,10000);
    assert.equal(r.average,10000);
  }
  assert.deepEqual(estimate(d,'2026-01',null),none);
});

test('priority allocates the opening cash once, with savings either inside the account or held separately',()=>{
  const d=ledger([plan('Pay','Income',10000)],[]);
  d.projects=[project('One',80000,30000),project('Two',60000,10000),project('Three',10000)];
  const before=structuredClone(d);
  const outside=estimate(d,'2026-01',starting(100000));
  assert.equal(outside.available,100000);
  assert.deepEqual(outside.projects.map(p=>p.fromBalance),[50000,50000,0]);
  assert.deepEqual(outside.projects.map(p=>p.start),['ready','ready','2026-02']);
  const inside=estimate(d,'2026-01',starting(100000,true));
  assert.equal(inside.reserved,40000);
  assert.equal(inside.available,60000);
  assert.deepEqual(inside.projects.map(p=>p.fromBalance),[50000,10000,0]);
  assert.deepEqual(inside.projects.map(p=>p.start),['ready','2026-05','2026-06']);
  assert.deepEqual(planProjection(d,'2026-01',starting(100000,true)),planProjection(d,'2026-01',starting(100000)));
  assert.deepEqual(d,before);
  d.projects.reverse();
  assert.deepEqual(estimate(d,'2026-01',starting(100000,true)).projects.map(p=>p.fromBalance),[10000,50000,0]);
});

test('month rollover carries only posted activity from closed months and a fresh opening resets it',()=>{
  const d=ledger([
    plan('Rent','Expense',20000,{from:'2025-12',anchor:'2025-12-01',auto:'2025-12-01'}),
    plan('Pay','Income',50000,{from:'2025-12'})
  ],[
    entry('2025-11-30','Pay','Income',900000),
    entry('2025-12-05','Pay','Income',32000),entry('2025-12-17','Save','Savings',3000),
    entry('2025-12-31','Other','Expense',-500),entry('2026-01-20','Other','Expense',1000),
    entry('2026-01-30','Other','Expense',5000,{pending:true}),
    entry('2026-02-01','Pay','Income',100000)
  ]);
  const balance=starting(40000,false,'2025-12');
  assert.equal(planProjection(d,'2026-01',balance).opening,49500);
  const feb=planProjection(d,'2026-02',balance);
  assert.equal(feb.opening,28500);
  assert.equal(feb.months[0].closing,58500);
  assert.equal(estimate(d,'2026-02',balance).available,28500);
  assert.equal(planProjection(d,'2026-02',starting(5000,false,'2026-02')).opening,5000);
});

test('a balance works with no plan, and an initial deficit delays projects until the cash recovers',()=>{
  const empty=blank();
  empty.projects=[project('A',20000),project('B',50000)];
  assert.ok(planProjection(empty,'2026-01',starting(23000)).months.every(m=>m.closing===23000));
  assert.deepEqual(estimate(empty,'2026-01',starting(23000)).projects.map(p=>p.start),['ready','']);
  const d=ledger([plan('Tax','Expense',20000,{repeat:'Selected months',months:[1]}),plan('Pay','Income',10000)],[]);
  d.projects=[project('A',18000)];
  assert.equal(estimate(d,'2026-01',starting(10000)).projects[0].start,'2026-04');
});

test('the projection uses 12 whole plan months, handles an early deficit and ignores posted and pending activity',()=>{
  const plans=[
    plan('Pay','Income',250000),plan('Save','Savings',40000),plan('Rent','Expense',160000),
    plan('Tax','Expense',140000,{repeat:'Selected months',months:[10]}),
    plan('Old','Expense',30000,{until:'2026-10'}),
    plan('New','Savings',10000,{from:'2027-01'})
  ];
  const d=ledger(plans,[entry('2026-10-03','Pay','Income',100000),entry('2026-10-02','Tax','Expense',120000,{pending:true})]);
  const r=planProjection(d,'2026-10');
  assert.deepEqual(r,planProjection(ledger(plans,[]),'2026-10'));
  assert.equal(r.months.length,12);
  assert.equal(r.months.at(-1).month,'2027-09');
  assert.deepEqual(r.months.slice(0,4).map(m=>m.cumulative),[-90000,-40000,10000,50000]);
  assert.equal(r.lowest.month,'2026-10');
  assert.equal(r.buffer,90000);
  assert.equal(r.net,370000);
  for(const m of r.months) assert.deepEqual(m.planned,report(d,m.month,'2026-10-15').planned);
});

test('weekly, fortnightly, selected and averaged targets reconcile across leap day and monthly boundaries',()=>{
  const d=ledger([
    plan('Weekly','Income',10000,{from:'2024-01',anchor:'2024-02-01',repeat:'Weekly'}),
    plan('Biweekly','Expense',5000,{from:'2024-01',anchor:'2024-02-01',repeat:'Every two weeks'}),
    plan('Yearly','Savings',12000,{from:'2024-01',repeat:'Yearly'}),
    plan('Fee','Expense',35000,{from:'2024-01',repeat:'Selected months',months:[3]})
  ],[]);
  const r=planProjection(d,'2024-02');
  assert.deepEqual(r.months[0].planned,{income:50000,expenses:15000,savings:1000,net:34000});
  assert.equal(r.months[1].planned.net,-6000);
  assert.equal(r.buffer,0);
  assert.equal(r.net,r.months.reduce((n,m)=>n+m.planned.net,0));
  assert.equal(planProjection(blank(),'2026-12').net,0);
});

test('Overview credits matching expense labels as History does, keeping income and savings distinct',()=>{
  const d=ledger([plan('Tax','Expense',10000,{repeat:'Selected months',months:[1]})],[
    entry('2026-01-01',' tax ','Expense',4000),
    entry('2026-01-02','TAX','Expense',1000),
    entry('2026-01-02','Tax','Income',7000)
  ]);
  const r=report(d,'2026-01','2026-01-05');
  assert.equal(r.expenses.length,1);
  assert.equal(r.reserve,5000);
  assert.equal(r.spent,5000);
  assert.equal(r.actual.income,7000);
});

test('a recurring monthly shortfall builds up throughout the forecast',()=>{
  const r=planProjection(ledger([plan('Pay','Income',10000),plan('Rent','Expense',9000),plan('Save','Savings',1500)],[]),'2026-08');
  assert.ok(r.months.every(m=>m.planned.net===-500));
  assert.equal(r.net,-6000);
  assert.equal(r.buffer,6000);
  assert.equal(r.lowest.month,'2027-07');
});

test('scheduled activity and targets agree through month ends, DST and leap years',()=>{
  const start='2024-01';
  const plans=[
    ['Monthly','2024-01-31'],['Twice monthly','2024-01-14'],['Weekly','2024-01-01'],
    ['Every two weeks','2024-01-01'],['Every N months','2024-01-31'],['Yearly','2024-02-29'],
    ['Every N years','2024-02-29'],['Selected months','2024-01-31']
  ].map(([repeat,anchor],i)=>plan('Bill'+i,'Expense',100,{from:start,auto:anchor,anchor,repeat,second:31,interval:2,months:[2,6,11]}));
  const d=ledger(plans,[]);
  const feb=report(d,'2024-02','2024-02-29');
  assert.deepEqual(feb.groups.map(g=>g.spent),[100,200,400,200,0,100,100,100]);
  for(const year of ['2024','2025','2026']) {
    const r=cashHistory(d,year,'2027-01-01');
    for(const m of r.months) assert.deepEqual(m.actual,m.planned);
    assert.deepEqual(r.actual,r.planned);
  }
});

test('remaining spending budget is distinct from posted cash after unpaid bills and remaining savings',()=>{
  const d=ledger([
    plan('Pay','Income',800000),plan('Savings','Savings',60000),
    plan('Rent','Expense',200025,{anchor:'2026-01-20',auto:'2026-01-20'}),
    plan('Internet','Expense',8000,{anchor:'2026-01-01',auto:'2026-01-01'}),
    plan('Food','Expense',60000),plan('Other','Expense',100000)
  ],[
    entry('2026-01-01','Food','Expense',7000),
    entry('2026-01-01','Pay','Income',500000),
    entry('2026-01-01','Savings','Savings',15000)
  ]);
  const r=report(d,'2026-01','2026-01-01');
  assert.deepEqual(r.planned,{income:800000,expenses:368025,savings:60000,net:371975});
  assert.deepEqual(r.actual,{income:500000,expenses:15000,savings:15000,net:470000});
  assert.equal(r.left,353025);
  assert.equal(r.reserve,200025);
  assert.equal(r.left-r.reserve,153000);
  assert.equal(r.savingsLeft,45000);
  assert.equal(r.afterReserves,224975);
  const paid=report(d,'2026-01','2026-01-20');
  assert.equal(paid.reserve,0);
  assert.equal(paid.afterReserves,r.afterReserves);
});

test('partial bills reserve only the remainder, excess savings and refunds count once',()=>{
  const d=ledger([
    plan('Tax','Expense',70000,{repeat:'Selected months',months:[3]}),
    plan('Holiday','Savings',5000)
  ],[
    entry('2026-03-01','Tax','Expense',20000),
    entry('2026-03-01','Holiday','Savings',8500),
    entry('2026-03-02','Other','Expense',-3000)
  ]);
  const r=report(d,'2026-03','2026-03-02');
  assert.equal(r.actual.net,-25500);
  assert.equal(r.reserve,50000);
  assert.equal(r.savingsLeft,0);
  assert.equal(r.afterReserves,-75500);
});

test('YTD includes the open month and gaps, excludes future, skipped, pending and prior-year transactions',()=>{
  const d=ledger([plan('Food','Expense',10000)],[
    entry('2025-12-31','Pay','Income',100),
    entry('2026-01-01','Pay','Income',90000),
    entry('2026-01-31','Food','Expense',5000),
    entry('2026-01-31','Bank','Savings',10000),
    entry('2026-02-01','Pay','Income',80000,{pending:true}),
    entry('2026-02-04','Other','Expense',60000,{skip:true}),
    entry('2026-03-01','Insurance','Expense',90000),
    entry('2026-03-02','Other','Expense',-2500),
    entry('2026-04-15','Pay','Income',20000),
    entry('2026-04-15','Bank','Savings',3000),
    entry('2026-04-16','Pay','Income',4444),
    entry('2026-05-01','Rent','Expense',12345)
  ]);
  const r=cashHistory(d,'ytd','2026-04-15');
  assert.deepEqual(r.actual,{income:110000,expenses:92500,savings:13000,net:4500});
  assert.deepEqual(r.months.map(m=>m.actual.net),[75000,0,-87500,17000]);
  assert.deepEqual(r.months.map(m=>m.cumulative),[75000,75000,-12500,4500]);
  assert.deepEqual(r.months.map(m=>m.count),[3,0,2,2]);
  assert.equal(r.planned.expenses,40000);
  assert.equal(r.months.at(-1).cumulative,r.actual.net);
});

test('completed YTD months exclude the open month from charts, plans, posted totals and categories together',()=>{
  const d=ledger([
    plan('Pay','Income',250000,{auto:'2026-01-01',anchor:'2026-01-01'}),
    plan('Food','Expense',50000),
    plan('Save','Savings',20000),
    plan('Gym','Expense',4000,{from:'2026-03',auto:'2026-03-01',anchor:'2026-03-01'})
  ],[
    entry('2026-01-04','Save','Savings',20000),
    entry('2026-01-20','Food','Expense',41000),
    entry('2026-02-28','Food','Expense',54000),
    entry('2026-02-28','Save','Savings',20000),
    entry('2026-03-01','Food','Expense',8000),
    entry('2026-03-01','Other','Expense',500)
  ]);
  const all=cashHistory(d,'ytd','2026-03-01');
  const closed=cashHistory(d,'ytd','2026-03-01',false);
  assert.deepEqual(closed,cashHistory(d,'ytd','2026-02-28'));
  assert.equal(closed.end,'2026-02');
  assert.equal(closed.count,6);
  assert.deepEqual(closed.planned,{income:500000,expenses:100000,savings:40000,net:360000});
  assert.deepEqual(closed.actual,{income:500000,expenses:95000,savings:40000,net:365000});
  assert.deepEqual(closed.months.map(r=>r.cumulative),[189000,365000]);
  assert.deepEqual(closed.categories.map(c=>c.name),['Pay','Food','Save']);
  assert.ok(closed.categories.every(c=>c.months.length===2));
  assert.equal(all.count,10);
  assert.equal(all.categories.length,5);
  assert.deepEqual(cashHistory(d,'ytd','2026-03-01',true),all);
  assert.deepEqual(cashHistory(d,'ytd','2026-04-01',false),all);
});

test('excluding January leaves YTD empty and makes the last 12 months equal the previous calendar year',()=>{
  const d=ledger([plan('Pay','Income',10000)],[
    entry('2025-12-31','Food','Expense',100),
    entry('2026-01-01','Pay','Income',9000)
  ]);
  const date='2026-01-31';
  const r=cashHistory(d,'ytd',date,false);
  assert.equal(r.start,'2026-01');
  assert.equal(r.end,null);
  assert.deepEqual(r.months,[]);
  assert.deepEqual(r.categories,[]);
  assert.equal(r.count,0);
  assert.deepEqual(r.planned,{income:0,expenses:0,savings:0,net:0});
  assert.deepEqual(r.actual,r.planned);
  assert.deepEqual(cashHistory(d,'ytd','2026-02-01',false),cashHistory(d,'ytd',date));
  const previousYear=cashHistory(d,'2025',date);
  assert.deepEqual(cashHistory(d,'2025',date,false),previousYear);
  assert.deepEqual(cashHistory(d,'12m',date,false),previousYear);
});

test('the rolling window gains a full month at the start when it drops the current month',()=>{
  const d=ledger([
    plan('Salary','Income',100000,{from:'2023-01',auto:'2023-01-01',anchor:'2023-01-01'}),
    plan('Save','Savings',5000,{from:'2023-03',until:'2023-04'}),
    plan('Rent','Expense',70000,{from:'2024-03',auto:'2024-03-01',anchor:'2024-03-01'})
  ],[
    entry('2023-02-28','Outside','Expense',1000),
    entry('2023-03-01','Save','Savings',4000),
    entry('2024-02-29','Food','Expense',3000),
    entry('2024-03-01','New','Expense',900)
  ]);
  const through='2024-03-02';
  const closed=cashHistory(d,'12m',through,false);
  assert.equal(closed.months.length,12);
  assert.equal(closed.start,'2023-03');
  assert.equal(closed.end,'2024-02');
  assert.deepEqual(closed,cashHistory(d,'12m','2024-02-29'));
  assert.deepEqual(closed.planned,{income:1200000,expenses:0,savings:5000,net:1195000});
  assert.deepEqual(closed.actual,{income:1200000,expenses:3000,savings:4000,net:1193000});
  assert.equal(closed.months.at(-1).cumulative,closed.actual.net);
  assert.deepEqual(closed.categories.map(c=>c.name),['Salary','Save','Food']);
  assert.equal(closed.categories[0].months.length,12);
  assert.deepEqual(closed.categories[1].months,[{month:'2023-03',planned:5000,actual:4000,count:1}]);
  const open=cashHistory(d,'12m',through,true);
  assert.equal(open.months.length,12);
  assert.equal(open.start,'2023-04');
  assert.equal(open.end,'2024-03');
  assert.deepEqual(open.categories.map(c=>c.name),['Salary','Food','Rent','New']);
  assert.deepEqual(open,cashHistory(d,'12m',through));
});

test('irregular payments can land in another month without distorting cumulative totals',()=>{
  const d=ledger([
    plan('Annual','Expense',360000,{repeat:'Yearly',anchor:'2026-01-10'}),
    plan('Pay','Income',200000,{auto:'2026-01-05',anchor:'2026-01-05'}),
    plan('Invest','Savings',20000,{auto:'2026-01-05',anchor:'2026-01-05'})
  ],[entry('2026-02-06','Annual','Expense',360000)]);
  const r=cashHistory(d,'ytd','2026-02-09');
  assert.deepEqual(r.months.map(m=>m.actual.net),[180000,-180000]);
  assert.deepEqual(r.months.map(m=>m.planned.net),[-180000,180000]);
  assert.deepEqual(r.actual,r.planned);
  assert.equal(r.actual.net,0);
  assert.equal(r.count,5);
  const annual=r.categories.find(c=>c.name==='Annual');
  assert.equal(annual.actual,annual.planned);
  assert.deepEqual(annual.months,[
    {month:'2026-01',planned:360000,actual:0,count:0},
    {month:'2026-02',planned:0,actual:360000,count:1}
  ]);
});

test('automatic overrides and skipped savings are counted once',()=>{
  const pay=plan('Salary','Income',30000,{auto:'2026-01-10',anchor:'2026-01-10'});
  const saved=plan('Save','Savings',10000,{auto:'2026-01-10',anchor:'2026-01-10'});
  const d=ledger([pay,saved],[
    entry('2026-01-10','Salary','Income',20000,{id:'Salary@2026-01-10'}),
    entry('2026-01-10','Save','Savings',10000,{id:'Save@2026-01-10',skip:true})
  ]);
  const r=cashHistory(d,'ytd','2026-02-09');
  assert.equal(r.actual.net,20000);
  assert.equal(r.count,1);
  assert.equal(r.planned.net,40000);
  assert.deepEqual(categoryEntries(d,'2026-01','Income|salary','2026-02-09').map(e=>e.amount),[20000]);
  assert.deepEqual(categoryEntries(d,'2026-01','Savings|save','2026-02-09'),[]);
  assert.deepEqual(categoryEntries(d,'2026-02','Savings|save','2026-02-09'),[]);
  assert.deepEqual(categoryEntries(d,'2026-02','Savings|save','2026-02-10').map(e=>e.amount),[10000]);
});

test('calendar years and rolling 12 months have independent start dates and totals',()=>{
  const d=ledger([],[
    entry('2025-01-31','Pay','Income',10100),
    entry('2025-02-01','Rent','Expense',15000),
    entry('2025-12-31','Savings','Savings',3400),
    entry('2026-01-01','Pay','Income',9000)
  ]);
  const through='2026-01-01';
  const last=cashHistory(d,'12m',through);
  assert.equal(last.months.length,12);
  assert.equal(last.start,'2025-02');
  assert.equal(last.actual.net,-9400);
  assert.equal(cashHistory(d,'2025',through).actual.net,-8300);
  assert.equal(cashHistory(d,'ytd',through).actual.net,9000);
  assert.equal(cashHistory(blank(),'ytd',through).count,0);
  assert.throws(()=>cashHistory(d,'2027',through));
});

test('category history keeps historical targets and combines matching names only within a type',()=>{
  const d=ledger([
    plan('Food','Expense',40000,{until:'2026-02'}),
    plan('FOOD','Expense',50000,{id:'food2',from:'2026-02',until:'2026-04'}),
    plan('Food','Savings',10000,{id:'fund',from:'2026-04'})
  ],[
    entry('2026-01-02','Food','Expense',46000),
    entry('2026-03-10','FOOD','Expense',50600),
    entry('2026-03-11',' food ','Expense',-400),
    entry('2026-04-11','Food','Expense',12000),
    entry('2026-04-11','Food','Savings',6000)
  ]);
  const r=cashHistory(d,'ytd','2026-04-12');
  assert.equal(r.categories.length,2);
  const [food,fund]=r.categories;
  assert.equal(food.name,'FOOD');
  assert.equal(food.planned,140000);
  assert.equal(food.actual,108200);
  assert.equal(food.hasPlan,true);
  assert.deepEqual(food.months,[
    {month:'2026-01',planned:40000,actual:46000,count:1},
    {month:'2026-02',planned:50000,actual:0,count:0},
    {month:'2026-03',planned:50000,actual:50200,count:2},
    {month:'2026-04',planned:0,actual:12000,count:1}
  ]);
  assert.equal(fund.kind,'Savings');
  assert.equal(fund.actual,6000);
  assert.equal(fund.planned,10000);
});

test('category totals reconcile to the period and drilldowns to posted entries across time ranges',()=>{
  const d=ledger([
    plan('Rent','Expense',100000,{from:'2025-01',auto:'2025-01-01',anchor:'2025-01-01'}),
    plan('Holiday','Savings',15000),plan('Salary','Income',300000)
  ],[
    entry('2025-04-30','Pay','Income',250000),
    entry('2025-05-01','Pay','Income',125000),
    entry('2026-01-04','Salary','Income',290000),
    entry('2026-03-02','Other','Expense',2400),
    entry('2026-03-31','Other','Expense',-2400),
    entry('2026-04-01','Other','Expense',800,{pending:true}),
    entry('2026-04-03','Other','Expense',200,{skip:true}),
    entry('2026-04-12','Other','Expense',-500),
    entry('2026-04-13','Other','Expense',5000)
  ]);
  const through='2026-04-12';
  const ytd=cashHistory(d,'ytd',through);
  const other=ytd.categories.find(c=>c.name==='Other');
  assert.equal(other.hasPlan,false);
  assert.equal(other.planned,0);
  assert.equal(other.actual,-500);
  assert.deepEqual(other.months,[
    {month:'2026-03',planned:0,actual:0,count:2},
    {month:'2026-04',planned:0,actual:-500,count:1}
  ]);
  assert.equal(ytd.categories.find(c=>c.name==='Holiday').planned,60000);
  assert.deepEqual(cashHistory(blank(),'ytd',through).categories,[]);
  for(const period of ['ytd','12m','2025']) {
    const r=cashHistory(d,period,through);
    for(const [kind,field] of [['Income','income'],['Expense','expenses'],['Savings','savings']]) {
      const rows=r.categories.filter(c=>c.kind===kind);
      for(const key of ['planned','actual'])
        assert.equal(rows.reduce((n,c)=>n+c[key],0),r[key][field]);
    }
    let count=0;
    for(const c of r.categories) {
      for(const part of c.months) {
        const entries=categoryEntries(d,part.month,categoryKey(c),through);
        assert.equal(entries.length,part.count);
        assert.equal(entries.reduce((n,e)=>n+e.amount,0),part.actual);
        count+=entries.length;
      }
    }
    assert.equal(count,r.count);
  }
});
