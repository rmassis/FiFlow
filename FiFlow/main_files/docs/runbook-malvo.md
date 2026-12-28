# Runbook — Malvo (segundo provedor Open Finance)

A Pluggy continua sendo o provedor padrão do FiFlow
(`system_configurations.openfinance_provider = pluggy`). A Malvo entra
como **segundo provedor atrás de flag**, para teste controlado:

- Adapter: `api/_lib/malvo.js` (cliente HTTP server-side) +
  `api/_lib/openfinance-malvo-adapter.js` (Malvo → DTO canônico, mesmo
  contrato do adapter Pluggy). Núcleo/motor não conhecem campos Malvo.
- Rota de conexão: `POST /api/malvo/connect-token` (autenticada, mesmo
  padrão da Pluggy). Responde **503 `MALVO_DISABLED`** enquanto a flag
  estiver desligada.
- Webhook: `POST /api/webhooks/malvo`. Na prática os eventos chegam
  mas a assinatura não confere com o `MALVO_WEBHOOK_SECRET` atual
  (logs: `Assinatura inválida (mismatch)` em 100% das entregas), então
  o endpoint trata o webhook como **gatilho**: é idempotente, enfileira
  `webhook_reprocess` (`payload.provider = 'malvo'`) e a confiança vem
  do re-fetch autenticado no sync, que valida a posse do item
  (`clientUserId`). Header customizado (`Authorization: Bearer` ou
  `X-Malvo-Webhook-Secret`) ou um HMAC válido, quando presentes, são
  conferidos e marcados como verificados.
- **Sync no motor (ligado):** o worker executa
  `syncMalvoItemForUser` (`api/_lib/openfinance-malvo-sync.js`): busca
  item/contas/transações/investimentos na Malvo e ingere pelo MESMO
  pipeline da Pluggy (merge preservando categoria manual, passe de
  categorização, RAW append-only `provider='malvo'`, Fase 3, conciliação
  e persistência fast/full), gravando `bank_connections` com
  `metadata.provider = 'malvo'`. Investimentos por enquanto são só
  snapshot bruto + contagem em `store.meta.malvoInvestmentSnapshots`
  (sem telas novas).
- Sync manual: `POST /api/malvo/sync` `{itemId}` (autenticado) — é o que
  o botão **Testar Malvo (Sandbox)** da tela de Conexões chama depois do
  Malvo Connect; a primeira chamada também registra a conexão.
- Capacidades: `GET /api/malvo/status` devolve só `{enabled}` para o
  frontend decidir se mostra o botão (nenhum segredo é exposto).

## Variáveis de ambiente (Vercel → projeto `fiflow-v3-oficial` → Production)

| Variável | Valor |
|---|---|
| `MALVO_ENABLED` | `true` (só no teste; qualquer outro valor desliga) |
| `MALVO_CLIENT_ID` | Client ID da aplicação Sandbox no console Malvo |
| `MALVO_CLIENT_SECRET` | Client Secret da aplicação Sandbox (o que o Rodrigo guardou) |
| `MALVO_WEBHOOK_SECRET` | Segredo HMAC exibido ao configurar o webhook na aplicação Malvo |
| `MALVO_REDIRECT_URL` | `https://app.fiflow.com.br/` (opcional; este é o padrão) |

Nunca cole segredos em chat, commit ou log. Cadastro é feito direto no
painel da Vercel pelo Rodrigo.

## Passo exato que falta para o teste ao vivo

1. **Rodrigo**: na Vercel (Production), cadastrar as 4 variáveis acima
   (`MALVO_ENABLED`, `MALVO_CLIENT_ID`, `MALVO_CLIENT_SECRET`,
   `MALVO_WEBHOOK_SECRET`) e fazer um redeploy do `fiflow-v3-oficial`.
2. **Rodrigo**: no console Malvo → aplicação Sandbox → **Webhooks**,
   cadastrar a URL:
   `https://app.fiflow.com.br/api/webhooks/malvo`
   e assinar os eventos com os nomes oficiais do SDK (com barra):
   `item/created`, `item/updated`, `item/error`, `item/deleted`,
   `item/waiting_user_input`, `item/login_succeeded`,
   `transactions/created`, `transactions/updated`,
   `transactions/deleted`, `connector/status_updated` — ou a opção
   "all" (todos os eventos), que foi a cadastrada no Sandbox.
   O segredo HMAC exibido nessa tela é o valor de `MALVO_WEBHOOK_SECRET`.
3. Teste (fluxo do Rodrigo, logado no app): abrir **Conexões Bancárias
   & Open Finance** → botão **Testar Malvo (Sandbox)** (só aparece com a
   flag ligada) → concluir a autorização no modal do Malvo Connect com
   um banco Sandbox (ex.: Itaú Sandbox/Nubank Sandbox) → ao voltar, o app
   chama `POST /api/malvo/sync` sozinho, mostra o status por item e
   recarrega com contas/lançamentos da Malvo nas telas.
4. Conferir: no console Malvo o item muda para `UPDATED` (status do
   SDK); a conexão
   aparece em Minhas Instituições Conectadas (selo/status por item); o
   webhook chega (log `[Malvo Webhook]` na Vercel) e o job
   `webhook_reprocess` com `provider: 'malvo'` em `background_jobs`
   termina com contagens de sincronização (não mais skipped).

## Desligar / rollback

Apagar `MALVO_ENABLED` (ou trocar para `false`) e redeployar: a rota de
connect-token volta a 503 e nenhum fluxo Pluggy é afetado. O webhook sem
`MALVO_WEBHOOK_SECRET` responde 503 e não processa eventos.
