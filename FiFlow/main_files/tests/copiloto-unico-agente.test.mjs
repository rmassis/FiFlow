import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read=(p)=>readFileSync(new URL('../'+p, import.meta.url),'utf8');
test('Copiloto único: sem seletor Analítico/Agente, agente sempre ativo',()=>{
  for(const page of ['index.html','transaction.html']){
    const html=read(page);
    assert.ok(!html.includes('fiflow-ai-model-select'),page);
    assert.ok(!html.includes('fiflow-ai-mode-'),page);
    assert.ok(!html.includes('FiFlow Analítico'),page);
    assert.ok(html.includes('fiflow-ai-chat-card'),page);
  }
  const js=read('assets/js/fiflow-ai-chat.js');
  assert.ok(js.includes("const currentMode = 'agent'"));
  assert.ok(!js.includes('fiflow-ai-mode-'));
  assert.ok(!js.includes('fiflow-ai-model-select'));
});
