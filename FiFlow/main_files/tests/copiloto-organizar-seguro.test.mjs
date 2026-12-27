import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseCopilotIntent, proposeCopilotAction, confirmCopilotAction, undoCopilotAction, runCopilotRead } from '../api/_lib/copilot-agent.js';

const store = () => ({ accounts:[{id:'a',name:'Conta',type:'checking'}], transactions:[
 {id:'1',accountId:'a',date:'2026-12-01',period:'2026-12',description:'DROGARIA SAO PAULO',cat:'Outros',amount:-50,status:'efetivado'},
 {id:'2',accountId:'a',date:'2026-12-02',period:'2026-12',description:'PIX ENVIADO Maria Silva',cat:'Outros',amount:-100,status:'efetivado'}],
 contasPagar:[],userRules:[],userCategories:[],savingsGoals:[],budgets:{},copilotActions:[],copilotAudit:[] });

test('organizar seguro: só alta confiança, confirmação, snapshot e desfazer', () => {
  const s=store();
  assert.equal(parseCopilotIntent('Organize minhas pendências com segurança').tool,'organize_safe_batch');
  const a=proposeCopilotAction(s,'organize_safe_batch',{},'u');
  assert.equal(a.preview.count,1); assert.equal(s.transactions[0].cat,'Outros');
  assert.throws(()=>confirmCopilotAction(s,a.id,{userId:'u'}),/CONFIRMAR 1/);
  confirmCopilotAction(s,a.id,{userId:'u',confirmationText:'CONFIRMAR 1'});
  assert.equal(s.transactions[0].cat,'Farmácia'); assert.equal(s.transactions[1].cat,'Outros');
  assert.equal(s.operationSnapshots.length,1);
  undoCopilotAction(s,a.id,{userId:'u'}); assert.equal(s.transactions[0].cat,'Outros');
});

test('atenção hoje prioriza ação e chips expõem diferencial', () => {
  const s=store();
  assert.equal(parseCopilotIntent('O que precisa da minha atenção hoje?').tool,'attention_today');
  assert.match(runCopilotRead(s,'attention_today',{}).reply,/organize minhas pendências com segurança/);
  const chat=fs.readFileSync(new URL('../assets/js/fiflow-ai-chat.js',import.meta.url),'utf8');
  assert.match(chat,/Organizar com segurança/); assert.match(chat,/Atenção hoje/);
  assert.doesNotMatch(chat,/Como calculei \(Copiloto\)/);
});
