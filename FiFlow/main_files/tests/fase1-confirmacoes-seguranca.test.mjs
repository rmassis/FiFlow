// Fase 1, itens 8 e 9: confirmação com consequência escrita antes de ação
// destrutiva (diálogo próprio, sem confirm nativo) e segurança/config
// (máscaras telefone/CEP, sessões consolidadas, 2FA orientado, senha Google).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const S = require('../assets/js/fiflow-selectors.js');
const dataSrc = readFileSync(new URL('../assets/js/fiflow-data.js', import.meta.url), 'utf8');
const insightsSrc = readFileSync(new URL('../assets/js/fiflow-insights.js', import.meta.url), 'utf8');
const chatSrc = readFileSync(new URL('../assets/js/fiflow-ai-chat.js', import.meta.url), 'utf8');
const settingsHtml = readFileSync(new URL('../settings.html', import.meta.url), 'utf8');

test('máscaras de telefone e CEP do perfil', () => {
  assert.equal(S.formatPhoneBR('62999998888'), '(62) 99999-8888');
  assert.equal(S.formatPhoneBR('6232221111'), '(62) 3222-1111');
  assert.equal(S.formatPhoneBR('+55 62 99999-8888'), '(62) 99999-8888');
  assert.equal(S.formatPhoneBR(''), '');
  assert.equal(S.formatCepBR('74000000'), '74000-000');
  assert.equal(S.formatCepBR('74000'), '74000');
  assert.equal(S.formatCepBR(''), '');
});

test('sessões duplicadas do mesmo dispositivo são consolidadas sem apagar dados', () => {
  const sessions = Array.from({ length: 20 }, (_, i) => ({
    id: `sess-${i}`, device: 'Chrome no Windows', browser: 'Chrome', os: 'Windows',
    lastActiveAt: `2026-12-${String(i + 1).padStart(2, '0')}T10:00:00Z`
  }));
  sessions.push({ id: 'sess-phone', device: 'Chrome no Android', browser: 'Chrome', os: 'Android', lastActiveAt: '2026-12-24T10:00:00Z' });
  const groups = S.consolidateActiveSessions(sessions, 'sess-19');
  assert.equal(groups.length, 2);
  assert.equal(groups[0].device, 'Chrome no Windows');
  assert.equal(groups[0].count, 20);
  assert.equal(groups[0].isCurrent, true);
  assert.equal(groups[0].ids.length, 20); // todos os registros preservados p/ encerrar em grupo
  assert.equal(groups[1].count, 1);
  assert.deepEqual(S.consolidateActiveSessions([], ''), []);
});

test('ações destrutivas pedem confirmação própria antes de executar (sem confirm nativo)', () => {
  for (const src of [dataSrc, insightsSrc, chatSrc]) {
    assert.ok(!/(^|[^A-Za-z])confirm\s*\(/.test(src.replace(/confirmActionDialog/g, '').replace(/FiFlowConfirmAction/g, '')));
  }
  const expectedTitles = [
    'Excluir esta conta a pagar?', 'Marcar como paga?', 'Descartar esta previsão?',
    'Revogar sua autorização e desconectar?', 'Encerrar esta sessão?',
    'Encerrar as outras sessões?', 'Excluir esta regra?', 'Excluir este documento?',
    'Excluir este orçamento?', 'Excluir esta meta?', 'Aprovar esta regra?',
    'Dispensar este alerta?', 'Desativar a autenticação em duas etapas?'
  ];
  for (const title of expectedTitles) {
    assert.ok(dataSrc.includes(title) || insightsSrc.includes(title), `faltou confirmação: ${title}`);
  }
  // Excluir conta (FiFlow) e conta manual já tinham modal próprio com consequência
  assert.ok(settingsHtml.includes('digite <strong>EXCLUIR</strong>'));
  assert.ok(dataSrc.includes('Excluir conta e transações'));
});

test('segurança/config: 2FA orientado e visível, senha do Google explicada', () => {
  assert.ok(dataSrc.includes('Desativada — recomendado ativar'));
  assert.ok(dataSrc.includes('ainda não é exigido na tela de login')); // sem prometer proteção que não existe
  assert.ok(settingsHtml.includes('fiflowPasswordProviderHint'));
  assert.ok(dataSrc.includes('Você entra com o Google'));
  assert.ok(settingsHtml.includes('agrupados numa linha só'));
});
