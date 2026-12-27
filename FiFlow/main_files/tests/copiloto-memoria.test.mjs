import test from 'node:test';import assert from 'node:assert/strict';
import {parseCopilotIntent,runCopilotRead,proposeCopilotAction,confirmCopilotAction,undoCopilotAction} from '../api/_lib/copilot-agent.js';
const store=()=>({accounts:[],transactions:[],contasPagar:[],userRules:[],userCategories:[],savingsGoals:[],budgets:{},copilotActions:[],copilotAudit:[],copilotPreferences:[]});
test('memória explícita: prévia, guardar, listar, apagar, desfazer',()=>{
 const s=store();const i=parseCopilotIntent('lembre que prefiro alertas só de contas acima de R$ 200');
 assert.equal(i.tool,'remember_preference');const a=proposeCopilotAction(s,i.tool,i.args,'u');
 assert.equal(s.copilotPreferences.length,0);confirmCopilotAction(s,a.id,{userId:'u'});
 assert.equal(s.copilotPreferences.length,1);
 assert.match(runCopilotRead(s,'list_preferences',{}).reply,/acima de R\$ 200/);
 const d=parseCopilotIntent('apague a preferência "alertas só de contas"');const b=proposeCopilotAction(s,d.tool,d.args,'u');
 assert.equal(s.copilotPreferences.length,1);confirmCopilotAction(s,b.id,{userId:'u'});assert.equal(s.copilotPreferences.length,0);
 undoCopilotAction(s,b.id,{userId:'u'});assert.equal(s.copilotPreferences.length,1);
 assert.throws(()=>proposeCopilotAction(s,'remember_preference',{text:'minha senha é x'},'u'),/Não guardo/);
});
