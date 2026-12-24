// Slice C (auditoria visual 24/12/2026): microcopy humanizada das listas.
// Trava as strings novas e a ausência do jargão traduzido nas telas do
// escopo. Valores internos (status, ids, handlers) não mudam: só rótulo.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const header = read('partials/header.html');
const sidebar = read('partials/sidebar.html');
const tx = read('transaction.html');
const bills = read('bills.html');
const budgets = read('budgets.html');
const categories = read('categories.html');
const wallet = read('my-wallet.html');
const integrations = read('integrations.html');
const chat = read('assets/js/fiflow-ai-chat.js');
const data = read('assets/js/fiflow-data.js');

test('tagline Casa e negócio nos partials, sem Gestão Financeira Pessoal', () => {
  for (const src of [header, sidebar]) {
    assert.match(src, /Casa e negócio, sem misturar/);
    assert.doesNotMatch(src, /Gestão Financeira Pessoal/);
  }
});

test('jargão traduzido some das telas do escopo', () => {
  const telas = [tx, bills, budgets, categories, wallet, integrations].join('\n');
  assert.doesNotMatch(telas, /Impacto anual|Vencimento não informado|Cofre IA|em tempo real|Sincronizar Tudo|Raio-X de Vazamentos/);
  assert.doesNotMatch(data, /Cofre FiFlow:|no seu Cofre|Vencimento não informado|Limite não informado|Kit de Resolução Financeira|Economia Anualizada Potencial|Última sincronização:|Validade do consentimento:/);
  assert.doesNotMatch(chat, /no Cofre|Termômetro Financeiro|consulta SQL/);
});

test('contas a pagar: estados simples Vencida/Prevista/Paga, valores internos intactos', () => {
  assert.match(bills, />Vencidas</);
  assert.match(data, /aberta: \{ text: 'Prevista'/);
  assert.match(data, /atrasada: \{ text: 'Vencida'/);
  assert.match(data, /paga: \{ text: 'Paga'/);
  // valor interno continua o mesmo: só o rótulo mudou
  assert.match(bills, /data-bill-status="aberta"/);
  assert.match(bills, /data-bill-status="atrasada"/);
  assert.match(data, /<option value="atrasada">Vencida<\/option>/);
  assert.match(data, /Previsto pelo seu histórico — confirme se continua/);
});

test('orçamentos: gasto de teto, % e faltam R$X no template de exibição', () => {
  assert.match(data, /\$\{formatBRL\(row\.gasto\)\} de \$\{formatBRL\(row\.valorLimite\)\}/);
  assert.match(data, /Faltam \$\{formatBRL\(row\.valorLimite - row\.gasto\)\} para o limite/);
  assert.match(data, /Passou \$\{formatBRL\(row\.gasto - row\.valorLimite\)\} do limite/);
  assert.match(budgets, /Limite que você definiu/);
  assert.doesNotMatch(data, /Teto mensal total|tetos automáticos/);
});

test('categorias: rastreabilidade em linguagem humana', () => {
  for (const rotulo of ['Você definiu', 'Regra sua', 'O FiFlow reconheceu', 'Precisa de você', 'Veio do banco']) {
    assert.ok(data.includes(rotulo), rotulo);
  }
  assert.match(data, /Quem definiu cada categoria/);
  // selo da linha de transação usa o mesmo mapa humano
  assert.match(data, /manual: 'Você definiu', rule: 'Regra sua'/);
  assert.match(data, /identification: 'Precisa de você'/);
});

test('Open Finance: última atualização, autorização e revogar sem inventar dado', () => {
  assert.match(integrations, /Você autoriza, o FiFlow só lê/);
  assert.match(integrations, /Atualizar agora/);
  // datas vêm dos campos que já existiam; só o rótulo mudou
  assert.match(data, /Última atualização: <strong[^>]*>\$\{escapeHtml\(inst\.lastSyncFormatted\)\}/);
  assert.match(data, /Você autorizou até: <strong[^>]*>\$\{escapeHtml\(inst\.expiresFormatted\)\}/);
  assert.match(data, /Revogar autorização/);
  assert.match(data, /nunca movimenta seu dinheiro/);
});

test('transações: legenda Casa/Empresa/Ponte e vazio que convida', () => {
  assert.match(tx, /aria-label="Legenda dos espaços"/);
  assert.match(tx, />Casa</);
  assert.match(tx, />Empresa</);
  assert.match(tx, />Ponte</);
  assert.match(tx, /retirada entre Casa e Empresa, fora de receita e despesa/);
  assert.match(tx, /Nenhum lançamento por aqui ainda/);
  assert.match(data, /Guardado por você:/);
  assert.match(data, /Ainda não sabemos o vencimento/);
});

test('copiloto: persona única, até 4 atalhos, placeholder e limite fiscal', () => {
  assert.match(tx, /placeholder="Pergunte sobre seus números"/);
  assert.match(chat, /'Pergunte sobre seus números'/);
  assert.match(chat, /Sou seu \*\*Copiloto\*\*/);
  assert.doesNotMatch(chat, /Copiloto IA FiFlow|Motor ativo|Modo Analítico|Modo Agente/);
  assert.match(chat, /dizendo \*\*de onde somei\*\* e se é da \*\*Casa\*\* ou da \*\*Empresa\*\*/);
  assert.match(chat, /não apuro imposto nem substituo seu contador/);
  const chips = chat.slice(chat.indexOf('const DEFAULT_CHIPS'), chat.indexOf('const CATEGORY_BAR_COLORS'));
  assert.equal((chips.match(/label:/g) || []).length, 4);
  assert.match(chips, /Quanto sobrou\?/);
  assert.match(chips, /O que vence em breve\?/);
  // sugestões do servidor reusam o último atalho existente (índice válido)
  assert.match(chat, /DEFAULT_CHIPS\[3\]/);
  assert.doesNotMatch(chat, /DEFAULT_CHIPS\[4\]/);
});

test('estados vazios e de erro dizem o que fazer e que nada se perdeu', () => {
  assert.match(bills, /Nenhuma conta por aqui ainda/);
  assert.match(budgets, /Nenhum limite definido ainda/);
  assert.match(wallet, /Nenhuma fatura vencendo nos próximos 30 dias/);
  assert.match(data, /Algo falhou ao salvar\. Nada foi perdido/);
  assert.match(chat, /Algo falhou aqui\. Seus dados estão salvos/);
});
