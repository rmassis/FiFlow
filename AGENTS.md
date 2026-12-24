# FiFlow V2 — Contexto Persistente do Projeto

> Este arquivo orienta automaticamente o Antigravity e demais agentes de código ao trabalhar no repositório **FiFlow**. Leia-o antes de modificar qualquer página, script ou estilo.

## 1. Visão do Produto (FiFlow V2 — Gestão Financeira Pessoal + Pluggy)
- **Origem:** Sistema adquirido em template HTML/Tailwind/JS originalmente em inglês, agora totalmente normalizado em **UTF-8** e traduzido para **Português Brasileiro (`pt-BR`)**.
- **Escopo Estrito (PFM):** O FiFlow V2 é uma plataforma exclusivamente de **Gestão Financeira Pessoal (PFM)** — todos os fluxos corporativos/B2B, RH/recrutamento, helpdesk e chat de equipe do template original foram descartados.
- **Objetivo V2:** Conectar as telas financeiras pessoais (painéis, carteira, transações, contas/faturas, análises, orçamento e calendário) a dados reais via **Pluggy (Open Finance Brasil)** e persistência/autenticação via **Supabase** (`assets/js/supabase.js`).

## 2. Mapa de Diretórios e Arquivos
- Raiz do workspace: `/Users/rodrigomagalhaesdeassis/Documents/FiFlow`
- Aplicação Frontend (web root): `/Users/rodrigomagalhaesdeassis/Documents/FiFlow/FiFlow/main_files`
  - **10 Páginas Ativas de Painel PFM:**
    - `index.html` (`Visão Geral`), `index-2.html` (`Fluxo & Metas`), `transaction.html` (`Transações`), `my-wallet.html` (`Minha Carteira`), `history.html` (`Contas & Faturas`), `calender.html` (`Calendário`), `statistics.html` (`Orçamento & Hábitos`), `analytics.html` (`Patrimônio & Análises`), `integrations.html` (`Open Finance`), `settings.html` (`Configurações`)
  - **Auth / Landing / Utilitárias:** `signin.html`, `signup.html`, `home.html`, `coming-soon.html`, `404.html`
  - **Páginas B2B Descartadas da Navegação PFM:** `messages.html`, `users.html`, `support-ticket.html` (removidas das sidebars expandida/recolhida e dos menus de perfil; widgets globais `Chat da Equipe`, `#message-btn`, `Administrador Geral` e notificações B2B `Serviço de Conteúdo SEO` removidos/substituídos por `Conta Pessoal` e alertas PFM em `R$`)
  - **Menu Lateral PFM Padronizado:** `Painéis` (`Visão Geral`, `Fluxo & Metas`, `Orçamento & Hábitos`, `Patrimônio & Análises`), `Transações`, `Minha Carteira`, `Contas & Faturas`, `Calendário`, `Orçamento & Hábitos`, `Patrimônio & Análises`, `Open Finance` + seção `Conta` (`Configurações`, `Sair` -> `signin.html`) + banner `Open Finance Ativo` (`Conectar Banco` -> `integrations.html`).
  - **Estilos:** `input.css`, `tailwind.config.js`, `assets/css/style.css`, `assets/css/output.css` (CSS compilado pelo Tailwind)
  - **Scripts da aplicação (`assets/js/`):**
    - `main.js`: interações do painel (`notificationAction()`, `messageAction()`, `storeAction()`, `profileAction()`, `toggleSettings()`, `dateFilterAction()`, `#theme-toggle` dark/light mode, `.drawer-btn` / `Ctrl+B` sidebar, `Ctrl+K` busca, Quill `#editor` / `#editor2`, `#multi-step-modal`, `.tab` / `.tab-pane`, `.accordion-header`, `.switch-btn`)
    - `app.js`: scripts da landing page `home.html` (Swiper `.trustSlider`, acordeão `.accordion-header`, menu mobile `.m-menu-btn`)
    - `supabase.js`: configuração oficial do projeto Supabase FiFlow (`https://atgqpekjpjmopyaedajt.supabase.co`) e wrapper `FiFlowSupabaseAuth` (login com senha, Google OAuth, controle de sessão local/remota)
    - `fiflow-data.js`: motor completo de hidratação PFM em `pt-BR` conectado a `/api/store`, `/api/pluggy/*` e `/api/auth/register` — alimenta header, notificações, KPIs, gráficos Chart.js v3.8.0, tabelas paginadas/filtráveis, carteira/lançamento rápido, calendário FullCalendar, modal White-Label Pluggy Open Finance (`integrations.html`), exportação CSV/Excel, `settings.html` e `signin.html`/`signup.html`
    - Bibliotecas locais em `assets/js/`: `jquery-3.6.0.min.js`, `chart.js`, `calender.js` (FullCalendar Standard v6.1.5), `flatpickr.js`, `quill.min.js`, `jsvectormap.js`, `world.js`, `world-merc.js`, `slick.min.js`, `swiper-bundle.min.js`, `aos.js`
  - **Backend Local Full-Stack (`/Users/rodrigomagalhaesdeassis/Documents/FiFlow/FiFlow/main_files/server.mjs` + `api/`):**
    - `server.mjs`: servidor Node.js puro (porta `8080`) que serve o frontend estático e roteia `/api/*` (`store.js`, `sync.js`, `ai-config.js`, `auth/*`, `pluggy/*`, `webhooks/*`) sem alterar o sistema oficial publicado em produção (`fiflow.com.br`). Em ambiente local (`localhost`), faz fallback seguro em `api/_lib/supabase.js` para o titular padrão (`DEFAULT_USER_ID`) quando não houver Bearer JWT explícito nem logout ativo (`X-FiFlow-Signed-Out`).
    - Credenciais de Open Finance (Pluggy), provedor de IA e MCP são lidas diretamente pelo backend da tabela `public.system_configurations` via `service_role`.
  - **Relatório de Auditoria Completo (gerado na auditoria inicial):** consultar `/Users/rodrigomagalhaesdeassis/.gemini/antigravity/brain/552c2ef2-2129-4812-b7ee-799b2322751a/auditoria_fiflow_v2_open_finance.md`.

## 3. Comandos de Desenvolvimento, Build e Preview
Execute a partir de `/Users/rodrigomagalhaesdeassis/Documents/FiFlow/FiFlow/main_files`:
- **Recompilar Tailwind CSS (produção/atualização):**
  ```bash
  npm run build
  ```
  *(Executa `npx tailwindcss -i ./input.css -o ./assets/css/output.css`. Se `Permission denied` ocorrer após nova extração de zip, rodar `chmod +x node_modules/.bin/*` ou `node ./node_modules/tailwindcss/lib/cli.js -i ./input.css -o ./assets/css/output.css`.)*
- **Modo watch durante edições CSS/HTML:**
  ```bash
  npm run dev
  ```
- **Servidor Full-Stack local (Frontend + `/api/*` + Supabase + Pluggy):**
  ```bash
  node /Users/rodrigomagalhaesdeassis/Documents/FiFlow/FiFlow/main_files/server.mjs
  ```
  URL principal: `http://localhost:8080/index.html`

## 4. Padrões Obrigatórios (Não Regredir)
1. **Idioma e Encoding:** Todos os arquivos HTML devem manter `<html lang="pt-BR">` e ser salvos em **UTF-8 sem BOM** (`index-2.html` e `settings.html` vieram originalmente em `ISO-8859-1` e já foram corrigidos). Nunca inserir strings de UI, meses (`Jan..Dez`), labels de gráficos, tooltips ou placeholders em inglês ou Lorem Ipsum.
2. **Padronização Monetária e Base Zerada (`R$ 0,00`):** Todos os dados mock/template das 10 páginas PFM ativas e dos headers globais das 13 telas de painel foram **100% removidos/zerados**:
   - **Headers e Popups (13 páginas):** `John Doe` -> `Minha Conta` (`Conta Pessoal`); `#notification-box` e `#message-box` em estado vazio (`0`); `#store-btn` removido e `#store-box` vazio (mantendo IDs no DOM para `main.js`); headers duplicados de `calender.html` (`Abeeb Akorede`) substituídos pelos headers desktop e mobile padrão.
   - **KPIs, Tabelas e Paginação:** Saldos/eficiência/percentuais em `R$ 0,00` e `0%`; 7 tabelas PFM limpas com cabeçalhos financeiros (`Descrição`, `Categoria`, `Data`, `Valor` e `history.html` com `Fatura / Conta`, `Vencimento`, `Valor`, `Instituição`, `Status`), estado vazio único (`Nenhuma movimentação encontrada...`) e paginação zerada (`Mostrar resultados: 0`, botão `1`).
   - **Gráficos, Mapas e Calendário:** Datasets inline do Chart.js zerados (com guarda `if (!datapoint) return;` em `pie_chart`), `jsVectorMap` (`statistics.html`) com `markers = []` e `values: {}`, `FullCalendar` (`calender.html`) com `events: []`.
   - **`integrations.html`:** Catálogo B2B/redes sociais substituído por 12 conectores Open Finance Brasil (Pluggy: Nubank, Itaú Unibanco, Banco do Brasil, Bradesco, Santander, Banco Inter, BTG Pactual, XP Investimentos, Caixa Econômica, C6 Bank) + `Importação OFX / CSV` e `Exportação Excel / IRPF`, todos em estado `Desconectado`.
   - Ao conectar dados reais do Open Finance Brasil, formatar todos os valores com `Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })` (exceto o widget `Conversão` de câmbio multi-moeda).
3. **Preservação de Hooks CSS/JS:** Não remover IDs nem classes usadas por `assets/js/main.js` (`#theme-toggle`, `.drawer-btn`, `#notification-box`, `#message-box`, `#store-box`, `#profile-box`, `#multi-step-modal`, `.tab`, `.tab-pane`, `.nav-wrapper`, `.sub-menu`) ou pelos `<canvas>` do Chart.js.

## 5. Diretriz Open Finance Brasil (Estado Atual Limpo -> Próxima Integração V2)
Todos os gráficos internos dos dashboards **NÃO são imagens estáticas** — já são `<canvas>` dinâmicos com Chart.js (mais `#world-map` jsVectorMap e `#calendar` FullCalendar), agora com arrays zerados aguardando alimentação via API. Imagens em `assets/images/chart/` (`effecency-chart.png`, `sale-location.png`) não são usadas no sistema; imagens em `assets/images/cards/` e `dashboard/` aparecem apenas na vitrine `home.html`.

| Categoria | Páginas / Módulos | Estado / Decisão V2 | Fonte Open Finance (Pluggy / Belvo / Bacen) |
| :--- | :--- | :--- | :--- |
| **Pronto para Alimentar (Core)** | `index.html`, `index-2.html` | **Gráficos `<canvas>` zerados** (`#totalEarn`, `#totalSpending`, `#totalGoal`, `#revenueFlow`, `#pie_chart`, `#totalEarnBar`, `#totalSpendingBar`, `#totalGoalBar`, `#monthSpendingBar`, `#revenueFlowBar`), tabelas vazias e KPIs em `R$ 0,00` | `accounts`, `balances`, `transactions` (agrupamento mensal Receitas/Despesas/Saldo e categoria de eficiência) |
| **Pronto para Alimentar (Core)** | `my-wallet.html`, `transaction.html`, `history.html`, `analytics.html` | **Estrutura e modais limpos** (`#overAllBalance`, `#pie_chart`, listas vazias, filtros por data/valor/tipo, faturas e saldos zerados) | `accounts`, `transactions`, `credit-cards/bills`, `investments`; Pix/transferência rápida via iniciação de pagamentos (`payment-initiation`) ou registro interno |
| **Adaptado para Domínio BR** | `statistics.html` | **Adaptado e zerado:** `#revenueFlowLine` e `#pie_chart` zerados; `Distribuição por Instituição` (`Nubank`, `Itaú Unibanco`, `Bradesco`, `Banco do Brasil` em `0%`) com `#world-map` (`markers = []`); `Resumo de Metas` / `Pontualidade de Faturas` em `0` | `accounts` (distribuição por instituição), `credit-cards/bills`, `loans` |
| **Adaptado para Conectores BR** | `integrations.html` | **12 conectores PFM/Open Finance** (10 bancos brasileiros + `Importação OFX / CSV` + `Exportação Excel / IRPF`), todos desconectados (`Conectar` / `Configurar`) | Fluxo de consentimento Open Finance (`consent` / Connect Widget Pluggy) e webhooks de sincronização |
| **Adaptado para Contas a Pagar/Receber** | `calender.html` | **Header desktop/mobile padronizado + FullCalendar (`pt-br`) com `events: []`**, pronto para vencimentos de faturas, boletos DDA e recorrências | `credit-cards/bills` (`dueDate`), recorrências detectadas em `transactions` e `loans` |
| **Adaptado para Copiloto & Segurança** | `settings.html`, `signin.html`, `signup.html` | **Limpo e zerado:** `settings.html` (placeholders neutros, pastas PFM `Extratos Bancários`, `Faturas de Cartão`, `Comprovantes PIX`, `Declaração IRPF` em `0 MB`, modal e saldo inicial em `R$ 0,00`); `signin`/`signup` prontos para Supabase Auth | `identity` (titularidade KYC), gestão de consentimentos ativos e revogação |
| **Descartar / Substituir (B2B / Vitrine)** | `users.html`, `support-ticket.html`, `messages.html`, `home.html` | **Descarte definitivo de `users.html`, `support-ticket.html` e `messages.html` do fluxo PFM** (removidas do menu lateral e dropdown de perfil; `Chat da Equipe` removido; headers globais limpos). **`home.html`:** landing externa para produto PFM FiFlow V2 | Marca/produto FiFlow V2 (Gestão Financeira Pessoal + Pluggy) |

