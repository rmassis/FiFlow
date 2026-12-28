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
- Webhook: `POST /api/webhooks/malvo`, validando o header
  `Malvo-Signature` (HMAC-SHA256 com `MALVO_WEBHOOK_SECRET`).
  Idempotente; eventos de dados enfileiram `webhook_reprocess`
  (`payload.provider = 'malvo'`) na fila `background_jobs` existente.
  **Limite atual:** o worker reconhece o job Malvo e o encerra como
  `skipped: malvo_sync_not_implemented` — a ingestão/sync Malvo no motor
  é a fase seguinte; até lá nenhum dado Malvo entra nas telas.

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
   e assinar os eventos `item.ready`, `item.error`, `item.completed`,
   `sync.completed`, `sync.failed`, `transactions.updated`,
   `transactions.created`, `account.updated`, `item.disconnected`.
   O segredo HMAC exibido nessa tela é o valor de `MALVO_WEBHOOK_SECRET`.
3. Teste: usuário logado chama `POST /api/malvo/connect-token` e recebe
   `{connectToken, provider: 'malvo'}`; abrir o Malvo Connect com esse
   token e conectar um banco Sandbox (ex.: Itaú Sandbox/Nubank Sandbox).
4. Conferir: no console Malvo o item muda para `READY`; o webhook chega
   (log `[Malvo Webhook]` na Vercel) e um job `webhook_reprocess` com
   `provider: 'malvo'` aparece em `background_jobs` (encerrado como
   skipped até a fase de sync).

## Desligar / rollback

Apagar `MALVO_ENABLED` (ou trocar para `false`) e redeployar: a rota de
connect-token volta a 503 e nenhum fluxo Pluggy é afetado. O webhook sem
`MALVO_WEBHOOK_SECRET` responde 503 e não processa eventos.
