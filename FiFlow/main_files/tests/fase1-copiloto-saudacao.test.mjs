// Fase 1, item 6: Copiloto saúda pelo nome do usuário (nunca "Titular") e o
// texto não sai com palavras coladas ao redor de valores e datas.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const chatSrc = readFileSync(new URL('../assets/js/fiflow-ai-chat.js', import.meta.url), 'utf8');
const aiToolsSrc = readFileSync(new URL('../api/_lib/ai-tools.js', import.meta.url), 'utf8');

function loadChatTextHelpers() {
  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    document: { readyState: 'loading', addEventListener: () => {}, querySelector: () => null },
    navigator: {},
    URLSearchParams
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.addEventListener = () => {};
  vm.createContext(sandbox);
  vm.runInContext(chatSrc, sandbox);
  return sandbox.FiFlowAiChatText;
}

test('saudação nunca usa o placeholder Titular (front e back)', () => {
  assert.ok(!chatSrc.includes("userFirstName: 'Titular'"));
  assert.ok(!chatSrc.includes("|| 'Titular'"));
  assert.ok(!aiToolsSrc.includes(": 'Titular'"));
  const { cleanFirstName } = loadChatTextHelpers();
  assert.equal(cleanFirstName('Rodrigo Magalhães'), 'Rodrigo');
  assert.equal(cleanFirstName('Titular'), '');
  assert.equal(cleanFirstName(''), '');
  assert.equal(cleanFirstName('alguem@exemplo.com'), '');
});

test('texto do Copiloto não cola palavras em valores e datas', () => {
  const { normalizeCopilotText, maskMoneyInEscapedHtml } = loadChatTextHelpers();
  assert.equal(normalizeCopilotText('subiu deR$15,60para R$ 20,00'), 'subiu de R$ 15,60 para R$ 20,00');
  assert.equal(normalizeCopilotText('vence em10/01/2027para o cartão'), 'vence em 10/01/2027 para o cartão');
  assert.equal(normalizeCopilotText('total de R$ 1.234,56 no mês'), 'total de R$ 1.234,56 no mês');
  // Espaço antes do valor fica FORA do span de máscara (privacidade não cola o texto)
  const html = maskMoneyInEscapedHtml('de R$ 15,60 para');
  assert.ok(html.startsWith('de <span'), html);
  assert.ok(html.includes('data-money-raw="R$ 15,60"'), html);
  assert.ok(html.endsWith('</span> para'), html);
});
