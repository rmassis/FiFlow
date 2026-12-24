import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const E = require('../assets/js/fiflow-categorization-engine.js');
const classify = (description, amount, cat, options) =>
  E.classifyTransaction({ description, amount, cat }, options);

// Falsos positivos da prévia real de 24/12/2026, reproduzidos com padrões
// sintéticos equivalentes (sem dados pessoais).

test('remuneração de aplicação não vira Pet: RACAO dentro de outra palavra não casa', () => {
  const keep = classify('REMUNERACAO APLICACAO AUTOMATICA', 10, 'Rendimento Financeiro');
  assert.equal(keep.category, 'Rendimento Financeiro');
  const fromGeneric = classify('REMUNERACAO APLICACAO AUTOMATICA', 10, 'Outros');
  assert.equal(fromGeneric.category, 'Rendimento Financeiro');
  assert.notEqual(fromGeneric.category, 'Pet / Veterinário');
});

test('FGTS/TED/PIX recebido da Caixa não vira Café: sem substring entre palavras', () => {
  const fgts = classify('TED RECEBIDA FGTS CAIXA ECONOMICA FEDERAL', 6578, 'PIX Recebido');
  assert.equal(fgts.category, 'PIX Recebido');
  const pix = classify('PIX RECEBIDO CAIXA ECONOMICA FEDERAL', 100, 'PIX Recebido');
  assert.equal(pix.category, 'PIX Recebido');
  const fgtsGeneric = classify('TED RECEBIDA FGTS CAIXA ECONOMICA FEDERAL', 6578, 'Outros');
  assert.equal(fgtsGeneric.category, 'Transferência Recebida');
});

test('POSTO dentro de COMPOSTO/IMPOSTO não vira Combustível', () => {
  const r = classify('MERCADO COMPOSTO ORGANICO', -100, 'Supermercado');
  assert.equal(r.category, 'Supermercado');
  const both = classify('SUPERMERCADO POSTO SHELL', -100, 'Supermercado');
  assert.equal(both.category, 'Supermercado');
});

test('frase específica sustenta a categoria atual: açaí e bar-restaurante', () => {
  assert.equal(classify('ACAI PIMPOLHO', -30, 'Restaurante').category, 'Restaurante');
  assert.equal(classify('RVS BAR', -50, 'Restaurante').category, 'Restaurante');
});

test('troca entre categorias específicas por keyword vira sugestão, não aplicação', () => {
  const ir = classify('TRANSFERENCIA ENVIADA RECEITA FEDERAL', -100, 'Transferência Enviada');
  assert.equal(ir.category, 'IR / Imposto de Renda');
  assert.equal(ir.action, 'sugerir');
  assert.ok(ir.confidence < 0.85);
});

test('histórico com uma correção não sobrescreve categoria específica em aplicação', () => {
  const history = [{ description: 'CIA AEREA EXEMPLO', cat: 'Estacionamento', userEditedCat: true }];
  const one = classify('CIA AEREA EXEMPLO', -900, 'Passagem Aérea', { history });
  assert.equal(one.category, 'Estacionamento');
  assert.equal(one.action, 'sugerir');
  const two = classify('CIA AEREA EXEMPLO', -900, 'Passagem Aérea', { history: [...history, ...history] });
  assert.equal(two.action, 'aplicar');
  // Categoria atual genérica: histórico continua aplicando (caso Antonia).
  const antonia = classify('47659919Antonia', -57, 'Outros', {
    history: [{ description: '47659919Antonia', cat: 'Restaurante', userEditedCat: true }]
  });
  assert.equal(antonia.category, 'Restaurante');
  assert.equal(antonia.action, 'aplicar');
});

test('sinal incompatível: crédito não vira despesa de consumo e vice-versa', () => {
  const refund = classify('PETZ', 120, 'Outros');
  assert.equal(refund.category, null);
  assert.equal(refund.action, 'perguntar_usuario');
  const keep = classify('PETZ', 120, 'Reembolso');
  assert.equal(keep.category, 'Reembolso');
  const debit = classify('PAGAMENTO DE SALARIO', -5000, 'Transferência Enviada');
  assert.equal(debit.category, 'Transferência Enviada');
});

test('palavra genérica isolada só sugere; marca/frase específica aplica', () => {
  const cafe = classify('CAFE CENTRAL', -15, 'Outros');
  assert.equal(cafe.category, 'Café / Lanchonete');
  assert.equal(cafe.action, 'sugerir');
  assert.equal(classify('KABUM', -500, 'Outros').category, 'Eletrônicos');
  assert.equal(classify('KABUM', -500, 'Outros').action, 'aplicar');
});

test('casos bons preservados: pizzaria, farmácia, padaria, joalheria, eletrônicos, assinatura', () => {
  assert.equal(classify('VesuvianaPizza', -80, 'Outros').category, 'Pizzaria');
  assert.equal(classify('DROGASHOP', -50, 'Outros').category, 'Farmácia');
  assert.equal(classify('EconomizeFarma', -50, 'Outros').category, 'Farmácia');
  assert.equal(classify('DELLICATA PAES', -20, 'Outros').category, 'Padaria');
  assert.equal(classify('MOYA JOALHEIROS', -7000, 'Outros').category, 'Joalheria e Relógios');
  assert.equal(classify('MOCHA PRO SUBSCRIPTION', -110, 'Outros').category, 'Assinaturas Digitais');
  assert.equal(classify('PETZ', -120, 'Outros').category, 'Pet / Veterinário');
  assert.equal(classify('PAGAMENTO DE SALARIO', 5000, 'Outros').category, 'Salário');
  assert.equal(classify('ESTORNO COMPRA', 50, 'Outros').category, 'Reembolso');
  for (const [d, a] of [['VesuvianaPizza', -80], ['DROGASHOP', -50], ['MOYA JOALHEIROS', -7000]]) {
    assert.equal(classify(d, a, 'Outros').action, 'aplicar');
  }
});

test('prévia continua pura, manual preservado e Identificar é pergunta', () => {
  const txs = [
    { id: '1', description: 'REMUNERACAO APLICACAO AUTOMATICA', amount: 10, cat: 'Rendimento Financeiro' },
    { id: '2', description: 'DROGASHOP', amount: -50, cat: 'Outros' },
    { id: '3', description: 'MP .FELIPECASTRO', amount: -800, cat: 'Outros' },
    { id: '4', description: 'DROGASHOP', amount: -60, cat: 'Farmácia', userEditedCat: true, categorySource: 'manual' }
  ];
  const preview = E.buildCategorizationPreview(txs);
  assert.equal(preview.executed, false);
  assert.equal(preview.skippedManualCount, 1);
  assert.equal(preview.unchangedCount, 1);
  assert.equal(preview.changeCount, 1);
  assert.equal(preview.questionCount, 1);
  assert.equal(txs[1].cat, 'Outros');
});
