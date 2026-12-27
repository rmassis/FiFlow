import test from 'node:test';import assert from 'node:assert/strict';
import {parseCopilotIntent,proposeCopilotAction,confirmCopilotAction,undoCopilotAction} from '../api/_lib/copilot-agent.js';
const store=()=>({accounts:[{id:'a',type:'checking'}],transactions:[],contasPagar:[],userRules:[],userCategories:[],savingsGoals:[],budgets:{},copilotActions:[],copilotAudit:[],copilotPreferences:[]});
test('composto: um cartão, confirmação única, tudo ou nada e desfazer conjunto',()=>{
 const s=store();const i=parseCopilotIntent('defina o orçamento de Supermercado em R$ 800; cadastre uma conta a pagar Luz de R$ 150 com vencimento 10/01/2027; lembre que prefiro resumo curto');
 assert.equal(i.tool,'composite_action');assert.equal(i.args.steps.length,3);
 const a=proposeCopilotAction(s,i.tool,i.args,'u');assert.equal(a.preview.sample.length,3);
 assert.equal(s.budgets.Supermercado,undefined);assert.equal(s.contasPagar.length,0);assert.equal(s.copilotPreferences.length,0);
 assert.throws(()=>confirmCopilotAction(s,a.id,{userId:'u'}),/CONFIRMAR/);
 confirmCopilotAction(s,a.id,{userId:'u',confirmationText:a.preview.requiresTypedConfirmation});
 assert.equal(s.budgets.Supermercado,800);assert.equal(s.contasPagar.length,1);assert.equal(s.copilotPreferences.length,1);
 undoCopilotAction(s,a.id,{userId:'u'});
 assert.equal(s.budgets.Supermercado,undefined);assert.equal(s.contasPagar.length,0);assert.equal(s.copilotPreferences.length,0);
});
