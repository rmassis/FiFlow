# Decisões de arquitetura — Fase C: stack/performance (2026-12-28)

Escopo: observabilidade, rate limit, bundle/gráficos e docs operacionais.
Nenhuma mudança de layout ou aparência. Asset 3.27 → 3.30 (3.28 = Fase A e 3.29 = Fase B, no mesmo dia).

## 1. Logs estruturados próprios antes de qualquer APM pago

Uma linha JSON por requisição (`api/_lib/observability.js`,
`withObservability` em todas as rotas de `api/`), com `requestId`, rota,
método, status, duração e `userHash`. Motivo: a Vercel já coleta e
indexa stdout; isso resolve correlação e diagnóstico hoje, sem custo e
sem vazar dado financeiro. Sentry entra como camada opcional por env
(`SENTRY_DSN`), via API HTTP, sem SDK novo no bundle serverless.

## 2. Rate limit com interface de store

Janela fixa + interface `hit(key, windowMs)` (`api/_lib/rate-limit.js`).
Padrão em memória (por instância — suficiente contra rajada/abusivo) e
store compartilhado (Upstash REST) ativável só por env, sem troca de
código. Fail-open em erro do store: disponibilidade do usuário legítimo
vale mais que o limite. Webhooks **sem** rate limit (retry do provedor
+ assinatura são a proteção certa ali).

## 3. Gráficos: ECharts e Chart.js COEXISTEM — nada removido

Uso real medido por busca no código-fonte (2026-12-28):

- **Chart.js** (`assets/js/chart.js`, 196.992 B; ~67,6 KB gzip): carregado
  na home do app e usado por gráficos inline (`new Chart` em index.html)
  e por `assets/js/fiflow-ai-chat.js`.
- **ECharts** (`assets/js/echarts.min.js`, 1.029.203 B; ~340 KB gzip):
  **fora do caminho crítico** desde o build 2.87 — o build remove o
  script das páginas e o `fiflow-data.js` o carrega sob demanda
  (idle/IntersectionObserver) só onde há gráfico ECharts.

Remover um dos dois exigiria reescrever os gráficos do outro e provar
equivalência visual/funcional página a página — risco alto, ganho
limitado (o peso do ECharts já não está no boot). **Decisão: manter os
dois**, com o lazy-load atual do ECharts, e vigiar pelo budget de
bundle (item 4). Reavaliar só se o Chart.js deixar de ter uso real.

## 4. Bundle: medição e budgets

Medição em produção (asset 3.27, 2026-12-28, download com gzip de cada
asset referenciado):

| Página | HTML gzip | Total c/ assets (gzip) | Só JS (gzip) |
|---|---|---|---|
| Landing (`www.fiflow.com.br/`, home.html) | 11.012 B | **180.210 B** | — |
| App (`app.fiflow.com.br/index.html`) | 18.996 B | **427.937 B** | **373.119 B** |

Maiores do app: `fiflow-data.js` 158.831 B gzip (725.734 B bruto),
`chart.js` 67.589 B, `fiflow-selectors.js` 59.871 B, `jquery` 31.142 B,
`fiflow-ai-chat.js` 21.885 B. ECharts fora dessa conta (lazy).

Tetos (baseline + ~15%) em `scripts/bundle-budgets.json`, cobrados no
CI por `scripts/check-bundle-budget.mjs` após o build: app total
492.000 B, app JS 429.000 B, `fiflow-data.js` 182.000 B, landing
207.000 B. Estourar o teto exige reduzir ou atualizar baseline+teto no
mesmo PR com justificativa.

## 5. Carga: script versionado, nunca contra produção

`tests/load/api-load.mjs`: cenários store summary, store paginado
(limit/offset) e sync, com token de usuário **fixture** de staging,
recusando hosts de produção (mesma guarda do `scale-load.mjs`).
Padrões conservadores (5 VUs/30s; sync 1 VU) e teto de p95 por env.

## 6. PITR: decisão registrada, nada comprado

O backup atual é **lógico** (JSON + migrações — ver
`runbook-backup-restore.md`). PITR (Point-in-Time Recovery) do Supabase
é add-on pago (**US$ 100/mês, retenção de 7 dias**, preço de referência
registrado nesta fase — confirmar no painel antes de qualquer decisão,
pois preço muda). Enquanto não houver decisão explícita de pagar, a
proteção é o backup lógico verificado por hashes. Procedimento de
ativação/restore via PITR está no runbook de backup.

## 7. Analytics sem framework

Build multipágina estático: o caminho oficial é o script servido pela
Vercel (`/_vercel/insights/script.js`), não o pacote React/Next
(`@vercel/analytics`). Injetado no build, defer, ativação no painel —
ver `runbook-observabilidade.md`.
