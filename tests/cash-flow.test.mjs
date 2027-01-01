import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const source=readFileSync(new URL('../ledger.js',import.meta.url),'utf8');
const {blank,validate,report,cashHistory}=Function(source+
  '\nreturn {blank,validate,report,cashHistory};')();
const plan=(name,kind,amount,more={})=>({
  id:name,name,kind,amount,from:'2026-01',until:'',repeat:'Monthly',anchor:'',interval:1,
  second:15,months:[],auto:'',...more
});
let serial=0;
const entry=(date,category,kind,amount,more={})=>({
  id:'e'+(++serial),date,name:category,category,kind,amount,pending:false,skip:false,...more
});
const ledger=(plans,entries)=>validate({...blank(),plans,entries});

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
