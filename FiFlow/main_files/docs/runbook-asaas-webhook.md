# Runbook — Webhook Asaas (billing)

O plano pago do FiFlow **só** muda por webhook confirmado do Asaas (ou por
concessão administrativa registrada). Checkout criado não promove ninguém:
quem ativa é `PAYMENT_CONFIRMED`/`PAYMENT_RECEIVED` processado por
`api/_lib/handlers/webhooks-asaas.js` com token válido.

## Cadastro do webhook (manual, no painel do Asaas)

O cadastro é **manual** — não há automação no deploy. Ao trocar de conta
Asaas, domínio ou token, refaça e revalide com o healthcheck abaixo.

1. Painel Asaas → Integrações → Webhooks → novo webhook.
2. **URL:** `https://app.fiflow.com.br/api/webhooks/asaas`
3. **Token de autenticação:** o valor da variável `ASAAS_WEBHOOK_TOKEN`
   cadastrada na Vercel (Production). O Asaas envia esse token no header
   `asaas-access-token`; o handler compara com a env. Nunca cole o token em
   chat, código, print ou neste documento.
4. **Eventos:** todos os de pagamento e de assinatura:
   - `PAYMENT_CREATED`, `PAYMENT_CONFIRMED`, `PAYMENT_RECEIVED`,
     `PAYMENT_OVERDUE`, `PAYMENT_REFUNDED`, `PAYMENT_DELETED`
     (na prática: a família `PAYMENT_*`)
   - `SUBSCRIPTION_CREATED`, `SUBSCRIPTION_UPDATED`,
     `SUBSCRIPTION_DELETED`, `SUBSCRIPTION_INACTIVATED`
     (na prática: a família `SUBSCRIPTION_*`)
5. Salve e faça o healthcheck abaixo **na mesma sessão**.

## Healthcheck (esperado)

```bash
# 1) Webhook sem token -> 401 (token ausente/errado é rejeitado)
curl -s -o /dev/null -w '%{http_code}\n' -X POST \
  https://app.fiflow.com.br/api/webhooks/asaas \
  -H 'Content-Type: application/json' -d '{"event":"PAYMENT_CREATED"}'
# esperado: 401

# 2) billing_status sem autenticação -> 401 (endpoint exige usuário logado)
curl -s -o /dev/null -w '%{http_code}\n' \
  'https://app.fiflow.com.br/api/plans?action=billing_status'
# esperado: 401
```

Se o (1) não der 401, o token da Vercel e o do painel divergiram ou a env
sumiu — o billing está **aberto ou quebrado**; trate como incidente.
Se o (2) não der 401, há regressão de autenticação em `/api/plans`.

## Como o handler decide (para diagnosticar "paguei e não ativou")

1. Token inválido → `401` e nada é processado.
2. Usuário é localizado pela `externalReference`
   (`fiflow:<userId>:<plano>:<ciclo>`) ou pela assinatura/cliente em
   `billing_subscriptions`. Sem usuário identificável → `200` com
   `ignored: 'user not found'` (confira os logs da Vercel).
3. Idempotência: cada evento é registrado em `asaas_webhook_events`
   (`event_key` = tipo + id do pagamento/assinatura + usuário). Repetição
   responde `duplicate: true` e **não** estende o período de novo.
4. Aplicação (`applyAsaasBillingEvent`):
   - `PAYMENT_CONFIRMED` / `PAYMENT_RECEIVED` → ativa/renova o plano.
   - `PAYMENT_CREATED`, `SUBSCRIPTION_CREATED/UPDATED` → só registram;
     **não** mudam plano.
   - `PAYMENT_OVERDUE` → marca `past_due`, plano continua no período.
   - `PAYMENT_REFUNDED` / `PAYMENT_DELETED` → cancela a assinatura.
   - `SUBSCRIPTION_DELETED` / `SUBSCRIPTION_INACTIVATED` → cancelamento
     **ao fim do período** (acesso continua até `currentPeriodEnd`).
5. Persistência: grava a store (`fiflow_stores`) e sincroniza
   `user_subscriptions` + `billing_subscriptions`.

## Diagnóstico rápido

| Sintoma | Verificação |
|---|---|
| Pagou e plano segue Freemium | O evento que chegou foi só `PAYMENT_CREATED`? Veja `asaas_webhook_events` e os logs; confira se o webhook está ativo no painel e se a URL é a de produção |
| Webhook nem chega | Painel Asaas → fila de webhooks: URL errada, webhook pausado ou token divergente (resposta 401 no histórico deles) |
| Plano ativou duas vezes / período dobrado | Não deveria: confira `asaas_webhook_events` pela `event_key`; se duplicou sem registro, abra bug com o payload bruto |
| Cancelou e cortou na hora | Esperado é fim do período: confira `store.billing.cancelAtPeriodEnd` e `currentPeriodEnd` antes de escalar |
| Troquei o token na Vercel | Atualize o token no painel do Asaas **no mesmo ato** e rode o healthcheck; entre a troca e o acerto, todo webhook volta 401 |

## Segurança

- O token vive só em: variável `ASAAS_WEBHOOK_TOKEN` (Vercel) e campo do
  webhook (painel Asaas). Rotação = trocar nos dois lugares e healthcheck.
- Nunca "teste" o webhook de produção com pagamento real de cliente;
  use o ambiente sandbox do Asaas (`ASAAS_ENV=sandbox`) fora de produção.
