# Runbook — Observabilidade, alertas e rate limit (Fase C, 2026-12-28)

Como o FiFlow se observa em produção, como ligar as peças externas e o
que fazer quando algo alerta. Nada aqui exige compra para funcionar no
básico: logs estruturados e healthcheck já estão no ar; Sentry e
Analytics são **opt-in por configuração**.

## 1. Logs estruturados (já ativo, sem custo)

Toda função em `api/` (store, ai, auth, sync, pluggy, transactions,
plans, settings, catalog, webhooks, oaas, health) emite **uma linha JSON
por requisição** no log da Vercel:

```json
{"ts":"2026-12-28T03:00:00.000Z","level":"info","event":"http_request","service":"fiflow-api","requestId":"…uuid…","route":"store","method":"GET","status":200,"durationMs":123,"userHash":"0123abcd…"}
```

- `requestId`: também volta no header `X-Request-Id` da resposta — é o
  código para pedir ao usuário em suporte e filtrar no painel
  (Vercel → Project → Logs → buscar pelo requestId).
- `userHash`: SHA-256 truncado do userId. **Nunca** logamos corpo,
  valores, descrições, e-mail ou token. Se um log novo precisar de campo
  novo, ele passa pela mesma regra (só metadado operacional).
- Erros (`level:"error"` ou status ≥ 500) incluem `error` higienizado
  (e-mail/JWT/números longos removidos por `scrubText`).

## 2. Healthcheck

`GET https://app.fiflow.com.br/api/health` → `200 {"status":"ok",…}`.
Não exige login e não expõe dado nenhum (nem status de provedor).
Usos: smoke pós-deploy e monitor externo de uptime (item 5).

## 3. Sentry (opcional — desligado por padrão)

O código já sabe enviar erros ao Sentry **se** a env `SENTRY_DSN`
existir. Sem DSN: no-op total, nenhuma conta, nenhuma chamada de rede.

Para ligar (decisão do Rodrigo; conta gratuita basta para começar):

1. Criar o projeto em sentry.io (plataforma Node.js) e copiar o DSN.
2. Vercel → Project fiflow → Settings → Environment Variables →
   `SENTRY_DSN` (Production) com o valor do DSN.
3. Redeploy. A partir daí, exceções das APIs chegam ao Sentry com
   `requestId` e `route` (sem dados financeiros — o payload é montado
   em `api/_lib/observability.js#captureError`).

Para desligar: remover a env e redeploy.

## 4. Vercel Analytics + Speed Insights (opcional)

O build (`build-vercel.mjs`) já injeta os scripts oficiais
(`/_vercel/insights/script.js` e `/_vercel/speed-insights/script.js`,
defer) em todas as páginas. Eles só coletam depois da ativação no
painel:

1. Vercel → Project fiflow → **Analytics → Enable** e
   **Speed Insights → Enable**.
2. Sem ativação, os scripts retornam 404 e nada é coletado (sem erro
   visível para o usuário).
3. Para não injetar os scripts: env de build `FIFLOW_VERCEL_ANALYTICS=0`.

## 5. Alertas básicos (sem custo para começar)

| Sinal | Como monitorar | Ação ao disparar |
|---|---|---|
| API fora do ar | Monitor externo (UptimeRobot/Better Stack free) em `GET /api/health` a cada 5 min | Ver deploy mais recente; rollback se pós-deploy |
| Erros 5xx subindo | Vercel → Logs, filtro `level:error`; ou Sentry (se ligado) com alerta de issue nova | Abrir pelo `requestId`, identificar rota, corrigir ou reverter o PR |
| Latência | Speed Insights (se ligado) + campo `durationMs` dos logs | Ver rota lenta no log; checar Supabase/Pluggy |
| Backup | Calendário: backup lógico semanal (runbook-backup-restore.md) | Refazer backup e verificar hashes |

Alertas pagos (Sentry pago, Better Stack pago etc.) são decisão
separada — o desenho acima funciona no gratuito.

## 6. Rate limit (já ativo)

Limites por janela fixa, chave = hash do usuário (JWT) ou do IP
(`api/_lib/rate-limit.js`):

| Bucket | Onde | Limite |
|---|---|---|
| `auth-register` | `POST /api/auth/register` | 5/hora por IP |
| `auth-password` | `POST /api/auth/password` | 5/hora por IP |
| `ai` | `/api/ai/*` (Copiloto) | 30/min por usuário |
| `import` | store `validate-import`/`preview-import`/`import-statement` e `transactions/batch` | 10/min por usuário |
| `sync` | `/api/sync` (usuário) e `pluggy/sync` | 6/min por usuário |

- Excedeu → `429` + header `Retry-After` + `{code:"RATE_LIMITED"}`.
  Headers `X-RateLimit-Limit/Remaining/Reset` vão em toda resposta
  dessas rotas.
- O cron da Vercel (`/api/sync` com `CRON_SECRET`) **não** é limitado.
- Leitura/salvamento normal da store **não** é limitado.
- Ajuste sem deploy de código: env `FIFLOW_RL_<BUCKET>_LIMIT`
  (ex.: `FIFLOW_RL_AI_LIMIT=40`) + redeploy.
- Store padrão: em memória por instância (barra rajada/abusivo; em
  serverless o limite efetivo é por instância). Para limite global
  compartilhado, configurar `UPSTASH_REDIS_REST_URL` +
  `UPSTASH_REDIS_REST_TOKEN` (Upstash free serve) — o store troca
  sozinho, sem mudar código. Falha do store = fail-open com log
  `rate_limit_store_error` (nunca bloqueia usuário legítimo).

## 7. Bundle e carga

- Budget de bundle: `node scripts/check-bundle-budget.mjs` (roda no CI
  após o build) — tetos em `scripts/bundle-budgets.json`.
- Carga: `tests/load/api-load.mjs` (só staging/local, com token de
  usuário fixture; recusa produção). Ver `tests/load/README.md`.
