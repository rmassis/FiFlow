import test from 'node:test';import assert from 'node:assert/strict';
import {parseCopilotIntent,proposeCopilotAction,confirmCopilotAction,undoCopilotAction} from '../api/_lib/copilot-agent.js';
const store=()=>({accounts:[{id:'a1',name:'Inter'},{id:'a2',name:'Nubank'}],transactions:[
{id:'t1',accountId:'a1',date:'2026-12-10',description:'UBER TRIP',cat:'Outros',amount:-50,openFinance:true,pluggyTransactionId:'p1'},
{id:'t2',accountId:'a1',date:'2026-12-11',description:'Mercado manual',cat:'Mercado',amount:-200,operationType:'MANUAL',status:'previsto'},
{id:'t3',accountId:'a1',date:'2026-12-12',description:'Freela manual',cat:'Freelance',amount:500,operationType:'MANUAL'}],
contasPagar:[{id:'b1',descricao:'Luz',valor:210,vencimento:'2026-12-20',status:'aberta'}],
userRules:[],userCategories:[{id:'c1',nome:'Pets'}],savingsGoals:[{id:'g1',name:'Reserva',target:10000,current:1000}],budgets:{Mercado:600},copilotActions:[],copilotAudit:[],copilotPreferences:[]});
const run=(s,prompt)=>{const i=parseCopilotIntent(prompt);assert.ok(i,prompt);const a=proposeCopilotAction(s,i.tool,i.args,'u');confirmCopilotAction(s,a.id,{userId:'u',confirmationText:a.preview.requiresTypedConfirmation||''});return a};
test('frases reais de ajuste viram tarefa, nunca leitura/recusa',()=>{
 const cases=['ajuste a categoria do Uber para Transporte','altere o valor do Mercado manual para R$ 180','mude a data do Mercado manual para 15/12/2026','troque a descrição do Mercado manual para Mercado da semana','adicione observação no Mercado manual para compra da família','marque Mercado manual como pago','marque Freela manual como recebido','duplique Mercado manual','divida Mercado manual em 2 partes','exclua o lançamento Mercado manual','ajuste a conta Luz para R$ 190','exclua a conta Luz','adicione R$ 500 na meta Reserva','renomeie a categoria Pets para Animais','confirmar','cancelar','desfazer'];
 for(const c of cases)assert.ok(parseCopilotIntent(c),c);
 assert.equal(parseCopilotIntent('ajuste algumas transações').tool,'needs_clarity');
});
test('editar manual completo com preview undo',()=>{const s=store();const a=run(s,'altere o valor do Mercado manual para R$ 180');assert.equal(s.transactions[1].amount,-180);undoCopilotAction(s,a.id,{userId:'u'});assert.equal(s.transactions[1].amount,-200);
 run(s,'mude a data do Mercado manual para 15/12/2026');assert.equal(s.transactions[1].date,'2026-12-15');
 run(s,'marque Mercado manual como pago');assert.equal(s.transactions[1].status,'efetivado');});
test('Pluggy categoria sim, falsificar valor não',()=>{const s=store();run(s,'ajuste a categoria do UBER TRIP para Transporte');assert.equal(s.transactions[0].cat,'Transporte');
 assert.throws(()=>{const i=parseCopilotIntent('altere o valor do UBER TRIP para R$ 40');proposeCopilotAction(s,i.tool,i.args,'u')},/verdade do banco/);assert.equal(s.transactions[0].amount,-50);});
test('duplicar dividir excluir restaurar',()=>{const s=store();let a=run(s,'duplique Mercado manual');assert.equal(s.transactions.length,4);undoCopilotAction(s,a.id,{userId:'u'});assert.equal(s.transactions.length,3);
 a=run(s,'divida Mercado manual em 2 partes');assert.equal(s.transactions.filter(t=>!t.deletedAt).length,4);undoCopilotAction(s,a.id,{userId:'u'});assert.equal(s.transactions[1].deletedAt,undefined);
 a=run(s,'exclua o lançamento Mercado manual');assert.ok(s.transactions[1].deletedAt);run(s,'restaure Mercado manual');assert.equal(s.transactions[1].deletedAt,undefined);});
test('conta meta categoria orçamento regra recorrência',()=>{const s=store();run(s,'ajuste a conta Luz para R$ 190');assert.equal(s.contasPagar[0].valor,190);
 run(s,'cadastre conta recorrente Internet de R$ 119,90 todo mês com vencimento 10/01/2027');assert.equal(s.contasPagar[0].recorrencia,'mensal');
 run(s,'adicione R$ 500 na meta Reserva');assert.equal(s.savingsGoals[0].current,1500);
 run(s,'renomeie a categoria Mercado para Supermercado');assert.equal(s.transactions[1].cat,'Supermercado');assert.equal(s.budgets.Supermercado,600);});
test('ambiguidade traz candidatos acionáveis',()=>{const s=store();s.transactions.push({...s.transactions[1],id:'t9',date:'2026-12-13'});
 assert.throws(()=>{const i=parseCopilotIntent('altere o valor do Mercado manual para R$ 180');proposeCopilotAction(s,i.tool,i.args,'u')},e=>e.code==='AMBIGUOUS'&&e.candidates.length===2);});
