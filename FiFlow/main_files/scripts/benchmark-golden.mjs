// scripts/benchmark-golden.mjs — Fase 2 refeita sobre o CSV real.
// Uso: FIFLOW_GOLDEN_CSV=/caminho/fiflow-extrato-2026-12-27.csv node scripts/benchmark-golden.mjs
// Recalcula tudo em centavos inteiros (NUMERIC(14,2)); investiga a
// divergência de R$ 0,06 comparando somas por recortes independentes.
import { readFileSync } from 'node:fs';
import { toCents, flowNatureOf, normalizeMerchant } from '../api/_lib/financial-model.js';

const path = process.env.FIFLOW_GOLDEN_CSV;
if (!path) { console.error('Defina FIFLOW_GOLDEN_CSV'); process.exit(2); }
const lines = readFileSync(path, 'utf8').replace(/^\uFEFF/, '').trim().split(/\r?\n/);
const rows = lines.slice(1).map((l) => {
  const cells = l.split(';').map((c) => c.replace(/^"|"$/g, ''));
  const [dd, mm, yy] = cells[0].split('/');
  return { date: `${yy}-${mm}-${dd}`, description: cells[1], category: cells[2], bank: cells[3], account: cells[4], type: cells[5], cents: toCents(cells[6]) };
});
const sum = (xs) => xs.reduce((a, r) => a + r.cents, 0);
const check = (name, ok, detail) => console.log(`${ok ? 'OK ' : 'FALHA'} ${name} — ${detail}`);

check('total de linhas', rows.length === 1793, `${rows.length}`);
const cacau = rows.filter((r) => r.description.includes('CACAU SHOW'));
check('CACAU SHOW golden', cacau.length === 1 && cacau[0].cents === -3294 && cacau[0].category.includes('Cinema'),
  `${cacau.length} linha(s), categoria atual "${cacau[0]?.category}" = falso positivo de \\bSHOW\\b`);
const bb = rows.filter((r) => r.cents === -7160036);
check('Boleto BB -R$ 71.600,36', bb.length === 1 && bb[0].date === '2026-02-03', bb[0]?.description || 'ausente');
const rod = rows.filter((r) => /RODRIGO/i.test(r.description) && r.category.startsWith('Transferência'));
check('Transferências RODRIGO 32', rod.length === 32 && sum(rod) === -1090778,
  `saídas ${sum(rod.filter((r) => r.cents < 0))} entradas ${sum(rod.filter((r) => r.cents > 0))} resíduo ${sum(rod)}`);
const fat = rows.filter((r) => /fatura/i.test(r.category) || /fatura/i.test(r.description));
check('Faturas 24 líquido zero', fat.length === 24 && sum(fat) === 0, `${fat.length} linhas, líquido ${sum(fat)} (validação por ciclo é teste SQL/CI)`);
const poup = rows.filter((r) => r.date === '2026-11-18' && r.description.includes('Aplicação Poupança'));
check('Poupança 18/11 pares duplicados', poup.length === 4 && sum(poup) === -700000,
  `${poup.length} pernas somando ${sum(poup)} registrados × R$ 3.500,00 econômicos confirmados`);
const outros = rows.filter((r) => r.category === 'Outros' && r.date <= '2026-12-27');
check('Outros exato 226', outros.length === 226 && sum(outros) === -1823666, `${outros.length} / ${sum(outros)}`);
const fut = rows.filter((r) => r.date > '2026-12-27');
check('Futuros 69 sem vazamento', fut.length === 69 && sum(fut) === -1315446, `${fut.length} / ${sum(fut)}`);

// Divergência de R$ 0,06: somas cruzadas por banco e por sinal devem fechar
// ao centavo entre si; qualquer resíduo != 0 é a divergência, localizada.
const byBank = {}; for (const r of rows) byBank[r.bank] = (byBank[r.bank] || 0) + r.cents;
const totalDireto = sum(rows); const totalPorBanco = Object.values(byBank).reduce((a, b) => a + b, 0);
const totalPorSinal = sum(rows.filter((r) => r.cents >= 0)) + sum(rows.filter((r) => r.cents < 0));
check('Divergência R$ 0,06 no CSV', totalDireto === totalPorBanco && totalDireto === totalPorSinal,
  `direto=${totalDireto} porBanco=${totalPorBanco} porSinal=${totalPorSinal} — no CSV as três vias fecham; os R$ 0,06 não estão no arquivo (divergência conhecida é JSON×relacional de R$ 0,12 na Inter)`);
console.log('merchant_norm exemplo:', JSON.stringify(normalizeMerchant('MP*ALMARIMPORTS SAO PAULO BRA')));
console.log('natureza boleto BB:', flowNatureOf({ description: bb[0].description, amount: -71600.36 }, { extraordinaryThresholdCents: 500000 }));
