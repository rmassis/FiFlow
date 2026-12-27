import test from 'node:test';
import assert from 'node:assert/strict';
process.env.SUPABASE_URL='https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY='dummy'; process.env.SUPABASE_ANON_KEY='dummy';
const store={accounts:[{id:'a1',name:'Conta',type:'checking'}],transactions:[
 {id:'t1',accountId:'a1',date:'2026-12-10',period:'2026-12',description:'COMPRA',cat:'Outros',amount:-2950.96,status:'efetivado'},
 {id:'t2',accountId:'a1',date:'2026-12-11',period:'2026-12',description:'ESCOLA',cat:'Escola',amount:-5171.14,status:'efetivado'},
 {id:'t3',accountId:'a1',date:'2026-12-28',period:'2026-12',description:'PREVISTO',cat:'Outros',amount:-3374.35,status:'previsto'}],
 userRules:[],budgets:{},savingsGoals:[]};
global.fetch=async(url,opts={})=>{const u=String(url);
 if(u.includes('fiflow_stores')) return {ok:true,status:200,json:async()=>[{data:JSON.parse(JSON.stringify(store))}]};
 throw new Error('fetch '+u);};
const {executeUserScopedTool}=await import('../api/_lib/ai-tools.js');
test('categoria e percentual só efetivados, base saídas do Painel',async()=>{
 const r=await executeUserScopedTool({id:'u1'},'analyze_spending_by_category',{period:'2026-12',topN:5},null);
 assert.equal(r.totalExpense,8122.10);
 const outros=r.ranking.find(c=>c.category==='Outros');
 assert.equal(outros.amount,2950.96);
 assert.equal(outros.sharePct,36.33);
 const f=await executeUserScopedTool({id:'u1'},'get_cashflow_forecast_and_alerts',{},null);
 assert.ok(!f.alerts.some(a=>a.includes('6.325')));
});
