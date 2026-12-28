# FiFlow — Contexto Persistente do Projeto

> Guia rápido e ATUALIZADO (27/12/2026) para agentes de código neste repositório.
> Substitui a versão anterior, que descrevia o template original (páginas
> `index-2.html`, `calender.html`, `statistics.html`, `analytics.html`,
> `history.html`, `messages.html`, `users.html`, `support-ticket.html` — todas
> removidas; hoje só existem redirecionamentos legados no `server.mjs` local
> e no hash-router do build). Em caso de conflito, vale o código.

## 1. Produto
- FiFlow é um sistema financeiro pessoal (Casa/família) em pt-BR, com Open
  Finance via Pluggy e persistência/autenticação no Supabase.
- Dois projetos Vercel a partir deste repo:
  - **App:** `FiFlow/main_files/` → `app.fiflow.com.br` (projeto `fiflow-v3-oficial`).
  - **Site de vendas:** `site/` → `www.fiflow.com.br` (projeto separado, cópias
    próprias de assets — limpeza/mudança no app NÃO se aplica ao site).
- Regra de ouro: **não mudar layout, cores, menu nem estrutura das telas** sem
  pedido explícito. Correções são de motor/comportamento, não de visual.

## 2. Estrutura real
```
FiFlow/main_files/
  *.html                 Páginas-fonte (o build resolve @include de partials/)
  partials/              sidebar, header, open-finance-banner, wallet-widget,
                         complete-profile-card
  assets/js/             Front vanilla (sem framework)
  assets/css/            output.css é GERADO pelo Tailwind (não editar à mão)
  api/*.js               11 funções Vercel (despachantes finos)
  api/_lib/              Toda a lógica de backend + handlers/
  supabase/migrations/   Migrações SQL versionadas (aplicar + commitar o arquivo)
  tests/*.test.mjs       Suíte node:test (fixtures sintéticas, sem dados reais)
  build-vercel.mjs       Build de produção (gera public/, versiona assets)
  server.mjs             Servidor local full-stack (dev, fora do deploy)
  public/                SAÍDA DE BUILD — não editar; já ignorado no .gitignore
                         da raiz (cópias antigas versionadas são resíduo)
site/                    Landing (projeto Vercel próprio)
```

### Páginas do app (19)
- **Produto:** `index.html` (Painel), `transaction.html` (Transações),
  `my-wallet.html` (Carteira), `bills.html` (Contas a pagar),
  `budgets.html` (Orçamentos), `categories.html` (Categorias e regras),
  `integrations.html` (Open Finance), `notifications.html`, `settings.html`
  (Configurações).
- **Auth/landing/utilitárias:** `signin.html`, `signup.html`, `home.html`,
  `checkout.html`, `oauth-complete.html`, `404.html`, `privacidade.html`,
  `privacy-policy.html`, `sobre.html`, `termos.html`.

### Rotas de API (11 funções Vercel em `api/*.js`)
`ai.js`, `auth.js`, `catalog.js`, `oaas.js`, `plans.js`, `pluggy.js`,
`settings.js`, `store.js`, `sync.js`, `transactions.js`, `webhooks.js`.
- Despachantes finos: a lógica vive em `api/_lib/` e `api/_lib/handlers/`.
- Rewrites em `vercel.json` mapeiam URLs amigáveis (ex.: `/api/categories` →
  `catalog.js?resource=categories`; `/api/pluggy/:action` → `pluggy.js`).
- Cron diário: `/api/sync` (09:00 UTC), protegido por `CRON_SECRET`.
- Formato de módulo: ESM em `api/` (há `api/package.json` próprio); testes em
  `tests/vercel-module-format.test.mjs` travam essa concordância.

### Scripts front principais (`assets/js/`)
- `fiflow-data.js` — motor de hidratação das páginas do produto (KPIs,
  tabelas, carteira, categorias, integrações, configurações). **Não contém
  auth:** `signin.html`/`signup.html` nem carregam este arquivo.
- `fiflow-auth.js` — controlador dedicado de login/cadastro/recuperação
  (IDs, termos, sessão, Google OAuth via `supabase.js`).
- `supabase.js` — `FiFlowSupabaseAuth` (sessão, Google, senha) com a chave
  publishable dedicada.
- `fiflow-categorization-engine.js` — motor de categorização COMPARTILHADO
  front/back (fonte única de `VALID_CATEGORIES`/`CATEGORY_TAXONOMY`).
- `fiflow-selectors.js` — modelo normalizado único (Painel/Radar/Contas/
  Copiloto leem dos mesmos seletores).
- `fiflow-plans.js` — PlanGuard (entitlements vindos do servidor).
- `fiflow-ai-chat.js` / `fiflow-safe-operations-ui.js` — Copiloto e operações
  em massa com prévia/confirmação/desfazer.

## 3. Backend e dados (Supabase)
- Projeto Supabase `FiFlow` (ref `atgqpekjpjmopyaedajt`, us-west-1).
- **Fonte de verdade:** `fiflow_stores` (JSONB). Tabelas relacionais
  (`transactions`, `accounts`, `categories`, `categorization_rules`, …) são
  PROJEÇÃO reconciliável gravada por `api/_lib/db-persistence.js`.
- RLS está habilitado, mas a API usa a chave secret e o isolamento é por
  filtro `user_id` no código — todo handler novo precisa filtrar pelo
  usuário autenticado.
- `categories`: conta nova recebe a taxonomia completa via
  `ensureFullCategoryTaxonomy` (db-persistence), não só as referenciadas.
- `categorization_rules.origin`: `user` × `system` (regras globais
  `GLOBAL_SYSTEM_RULES` em `api/_lib/categorizer.js`); prioridade da regra é
  preservada na projeção (migração `20261227_rules_origin.sql`).
- Open Finance: adapter Pluggy → DTO canônico → motor único
  (`openfinance-pluggy-adapter.js`, `openfinance-canonical.js`,
  `openfinance-sync.js`). Raw append-only em `raw_transactions` (hash).
- Revogação de conexão: standby de 30 dias fora de todas as agregações;
  purge automático no cron (`connection-standby.js`/`standby-purge.js`).
- Billing: Asaas (`asaas-billing.js`); plano só muda via webhook confirmado
  ou concessão administrativa registrada (`plan_access_grants`).

## 4. Comandos
A partir de `FiFlow/main_files/`:
```bash
node --test tests/*.test.mjs   # suíte completa (node:test)
node build-vercel.mjs          # build de conferência (gera public/)
node server.mjs                # dev local full-stack em :8080
```
- **Bump de asset:** toda mudança em JS/CSS exige subir `ASSET_VERSION` em
  `build-vercel.mjs` (o build carimba `?v=` em todos os assets).
- CI (`.github/workflows/fiflow-ci.yml` na pasta `FiFlow/`): suíte + build a
  cada PR que toca `FiFlow/main_files/**`.

## 5. Padrões obrigatórios (não regredir)
1. pt-BR e UTF-8 em tudo; valores monetários com
   `Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })`.
2. Números financeiros vêm do motor determinístico; IA (GPT-6 Luna) só
   sugere/explica resíduo — nunca calcula total nem autoaplica sem prévia,
   confirmação e desfazer.
3. Nada de dado pessoal fixo no código (nome/e-mail de usuário como
   fallback é bug — ver auditoria de contas novas de 27/12/2026).
4. Operação em massa: prévia auditável + fingerprint + snapshot/desfazer.
5. Segredos só em variáveis de ambiente da Vercel; nunca em código, chat ou
   relatório.
6. Trabalho em fases: backup (branch `backup/...`) antes, PR separado por
   tema, suíte verde + build antes do merge, validação em produção depois.
