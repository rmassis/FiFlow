import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs';
import { parseCopilotIntent, runCopilotRead, proposeCopilotAction, confirmCopilotAction, undoCopilotAction } from '../api/_lib/copilot-agent.js';
const store=()=>({accounts:[{id:'a',type:'checking'}],transactions:[
 {id:'1',accountId:'a',date:'2026-12-01',description:'PIX ENVIADO Maria Silva',cat:'Outros',amount:-100,status:'efetivado',needsIdentification:true},
 {id:'2',accountId:'a',date:'2026-12-02',description:'PIX ENVIADO Maria Silva',cat:'Outros',amount:-50,status:'efetivado',needsIdentification:true},
 {id:'3',accountId:'a',date:'2026-12-03',description:'PIX RECEBIDO Joao Souza',cat:'Outros Recebimentos',amount:200,status:'efetivado',needsIdentification:true},
 {id:'4',accountId:'a',date:'2026-12-04',description:'PIX ENVIADO Manual',cat:'Outros',amount:-9,status:'efetivado',userEditedCat:true}],
 contasPagar:[],userRules:[],userCategories:[],savingsGoals:[],budgets:{},copilotActions:[],copilotAudit:[]});
test('fila guiada: uma pessoa, opções, pular, prévia regra e desfazer',()=>{
 const s=store(); assert.equal(parseCopilotIntent('identificar pessoas').tool,'identify_next');
 const r=runCopilotRead(s,'identify_next',{}); assert.equal(r.data.pattern,'Maria Silva'); assert.equal(r.data.count,2); assert.equal(r.data.total,150);
 assert.ok(r.interactiveActions.some(a=>/Mesada/.test(a.label))); assert.ok(r.interactiveActions.some(a=>/Pular/.test(a.label)));
 assert.equal(s.transactions[0].cat,'Outros');
 const skip=runCopilotRead(s,'identify_next',{skipPatterns:['Maria Silva']}); assert.equal(skip.data.pattern,'Joao Souza');
 const intent=parseCopilotIntent('identifique "Maria Silva" como Mesada / Transferência Familiar');
 const a=proposeCopilotAction(s,intent.tool,intent.args,'u'); assert.equal(a.preview.count,2); assert.equal(s.transactions[0].cat,'Outros');
 confirmCopilotAction(s,a.id,{userId:'u',confirmationText:'CONFIRMAR 2'});
 assert.equal(s.transactions[0].cat,'Mesada / Transferência Familiar'); assert.equal(s.userRules[0].pattern,'Maria Silva');
 undoCopilotAction(s,a.id,{userId:'u'}); assert.equal(s.transactions[0].cat,'Outros'); assert.equal(s.userRules.length,0);
 const chat=fs.readFileSync(new URL('../assets/js/fiflow-ai-chat.js',import.meta.url),'utf8');
 assert.match(chat,/Identificar pessoas/); assert.doesNotMatch(chat,/Como calculei \(Copiloto\)/);
});
