# FiFlow — Arquitetura Oficial da Integração Pluggy Open Finance

> Documento técnico de referência para manutenção, segurança, conformidade LGPD, escalabilidade e custos da integração Open Finance do FiFlow.

## 1. Visão Geral e Fluxo End-to-End

```text
USUÁRIO (app.fiflow.com.br)
   │ 1. Autenticado com JWT Supabase
   ▼
BACKEND FIFLOW (/api/pluggy/connect-token)
   │ 2. Valida JWT, cota do plano (ou titularidade em reconexão) e gera Connect Token
   ▼
PLUGGY CONNECT WIDGET (Browser SDK oficial)
   │ 3. Usuário autoriza instituição financeira em modo somente leitura
   ▼
INSTITUIÇÃO FINANCEIRA (Open Finance Brasil / Banco Central)
   │ 4. Consentimento emitido para o itemId
   ▼
PLUGGY API  ──(Webhook assinado / Sync incremental)──▶  BACKEND FIFLOW
                                                           │ 5. assertItemOwnership + Deduplicação + Conciliação
                                                           ▼
                                                     SUPABASE (PostgreSQL + RLS)
                                                           │
                                                           ▼
                                              MOTOR DE INTELIGÊNCIA FINANCEIRA & IA
```

## 2. Fluxo de Conexão e Reconexão Bancária
1. **Nova conexão:** o frontend solicita `POST /api/pluggy/connect-token` com `Authorization: Bearer <JWT>`. O backend valida a sessão, verifica a cota de conexões ativas do plano (`checkOpenFinanceConnectionAllowance`), autentica na Pluggy via `PLUGGY_CLIENT_ID` e `PLUGGY_CLIENT_SECRET` (exclusivos do backend) e retorna um `connectToken` temporário associado a `options.clientUserId = user.id`.
2. **Autorização:** o navegador abre o `PluggyConnect` oficial com o `connectToken`. O usuário **não precisa criar conta pessoal no Meu Pluggy**; ele autoriza diretamente no app/ambiente do seu banco.
3. **Finalização (`onSuccess`):** o frontend envia `{ itemId }` para `POST /api/pluggy/item-connected`, que valida `assertItemOwnership` (`allowPendingPluggyItem: true`, exigindo `item.clientUserId === user.id`), executa travas anti-duplicidade cross-tenant (`account-ownership-guard.js`) e sincroniza contas, faturas (`/bills`) e transações.
4. **Reconexão (consentimento expirado):** `POST /api/pluggy/connect-token` aceita `updateItemId` somente após `assertItemOwnership(user.id, updateItemId)`, gerando um token vinculado ao `itemId` existente sem duplicar conexões.
5. **Desconexão:** `POST /api/pluggy/disconnect` valida `assertItemOwnership` **antes** de chamar `DELETE /items/{id}` na Pluggy, marca a conexão como `disconnected` (`is_active = false`, `disconnected_at`) e **preserva o histórico** de contas e transações por padrão (exclusão definitiva apenas se `purgeHistoricalData: true`).

## 3. Política de Sincronização e Webhooks
- **Webhooks (`/api/webhooks/pluggy`):**
  - Autenticação em tempo constante (`validatePluggyWebhookAuth`) contra `PLUGGY_WEBHOOK_SECRET`.
  - Idempotência garantida em memória e na tabela `public.pluggy_webhook_events` (`event_key` único).
  - Eventos tratados: `item/updated`, `item/created`, `item/login_succeeded`, `transactions/*`, `accounts/*`, `item/waiting_user_input`, `item/error`, `item/deleted`.
- **Sync sob demanda (`/api/pluggy/sync`):**
  - Validação estrita de `itemId` via `assertItemOwnership`.
  - Lock de concorrência + cooldown (`acquireSyncLock`: 12s quando `triggerPluggyRefresh: true`, 3s em leitura incremental) evitando chamadas duplicadas.
  - Paginação com *early-exit* (`stopBeforeDate`) e persistência delta no Supabase (`persistFastOpenFinanceDeltaToSupabase`).
- **Listagem (`/api/pluggy/connections`):** lê os dados do Supabase e só consulta `GET /items/{id}` na Pluggy se `?refresh=true` ou se `last_sync_at` tiver mais de 15 minutos.

## 4. Endpoints da Integração (`/api/pluggy/*` e `/api/webhooks/pluggy`)
| Endpoint | Método | Função | Proteções |
| :--- | :--- | :--- | :--- |
| `/api/pluggy/connect-token` | GET/POST | Gera `connectToken` (novo ou reconexão) | JWT, cota de plano, `assertItemOwnership`, CORS restrito |
| `/api/pluggy/item-connected` | POST | Registra e sincroniza novo `itemId` | JWT, `assertItemOwnership` (`clientUserId`), anti-duplicidade 3 camadas |
| `/api/pluggy/connections` | GET | Lista conexões com estado normalizado | JWT, escopo `user_id`, cache de 15 min |
| `/api/pluggy/sync` | POST | Sincronização incremental/manual | JWT, `assertItemOwnership`, `acquireSyncLock`, backoff 429/5xx |
| `/api/pluggy/disconnect` | POST | Desconecta item na Pluggy preservando histórico | JWT, `assertItemOwnership` antes de `DELETE`, soft disconnect |
| `/api/pluggy/custom-connect` | GET/POST | Conectores, status ao vivo e MFA | JWT, `assertItemOwnership` em `status` e `mfa` |
| `/api/webhooks/pluggy` | POST | Recepção de eventos Pluggy | `PLUGGY_WEBHOOK_SECRET`, idempotência por `event_key` |

## 5. Estrutura das Tabelas Envolvidas (Supabase PostgreSQL)
- `public.bank_connections`: conexões por `user_id` e `item_id` (`is_active`, `connection_status`, `last_sync_at`, `disconnected_at`, `last_successful_sync_at`, `last_error_at`, `metadata`).
- `public.accounts` e `public.transactions`: contas, cartões, limites e transações normalizadas por `user_id` e `account_id`.
- `public.fiflow_stores`: snapshot consolidado do motor PFM por `user_id`.
- `public.pluggy_webhook_events`: log idempotente de eventos recebidos (`event_key UNIQUE`).
- `public.family_groups`, `public.family_members`, `public.family_account_shares`: REMOVIDAS em 28/12/2026 (migração `20261228_drop_family_tables.sql`) — estrutura do Plano Familiar nunca usada (0 linhas, sem código); rollback versionado recria o cluster se o Plano Familiar for retomado.

## 6. Variáveis de Ambiente Necessárias (NUNCA versionar valores)
- `SUPABASE_URL`
- `SUPABASE_ANON_KEY`
- `SUPABASE_SERVICE_ROLE_KEY` (exclusiva do backend)
- `PLUGGY_CLIENT_ID` (exclusiva do backend)
- `PLUGGY_CLIENT_SECRET` (exclusiva do backend)
- `PLUGGY_BASE_URL` (padrão `https://api.pluggy.ai`)
- `PLUGGY_WEBHOOK_SECRET` (validação de autenticidade dos webhooks)
- `PLUGGY_WEBHOOK_URL` (opcional, enviada em `options.webhookUrl` do `connect_token`)

## 7. Regras de Segurança, LGPD e Responsabilidades
- **Isolamento Multiusuário:** `userId` sempre vem do JWT validado em `getAuthenticatedUser(req)`; nunca do body. Toda operação sobre `itemId` passa por `assertItemOwnership`.
- **LGPD:**
  - *Finalidade e Minimização:* coleta estrita para gestão financeira pessoal/familiar; acesso bancário somente leitura.
  - *CPF/CNPJ:* armazenado apenas como hash SHA-256 determinístico com salt de domínio (`hashHolderDocument`) para evitar duplicidade entre contas.
  - *Retenção:* desconectar uma instituição preserva o histórico salvo pelo usuário; exclusão definitiva só ocorre mediante solicitação explícita (`purgeHistoricalData: true` ou exclusão da conta).
  - *Divisão de Responsabilidades:* a **Pluggy** atua como iniciadora/agregadora regulada no ecossistema Open Finance Brasil (coleta autorizada junto às instituições); o **FiFlow** atua como controlador dos dados armazenados na plataforma e responsável pela proteção, RLS, consentimento da conta FiFlow e atendimento aos direitos do titular (revisão jurídica formal recomendada antes de escala comercial).

## 8. Tratamento de Erros e Estados de Conexão
Estados padronizados em `normalizeConnectionState`: `connecting` (*Conectando*), `active` (*Ativo*), `syncing` (*Sincronizando*), `updated` (*Atualizado*), `error` (*Exige nova autorização*), `expired` (*Aguardando autorização / MFA*) e `disconnected` (*Desconectado*). Erros internos passam por `sanitizeUserFacingError` para nunca expor tokens ou stack traces.

## 9. Estimativa de Custos e Escalabilidade (Referência: R$ 9,90/mês Individual | R$ 19,90/mês Família)

| Métrica / Cenário | 100 usuários | 500 usuários | 1.000 usuários | 5.000 usuários | 10.000 usuários | Classificação |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Receita Bruta Ref. (mix R$ 9,90)** | R$ 990/mês | R$ 4.950/mês | R$ 9.900/mês | R$ 49.500/mês | R$ 99.000/mês | Referência |
| **Conexões Ativas Estimadas (2–3/usuário)** | 250 | 1.250 | 2.500 | 12.500 | 25.000 | Estimado |
| **Vercel (Pro + Invocações)** | US$ 20/mês | US$ 20/mês | US$ 20–40/mês | US$ 60–150/mês | US$ 150–350/mês | Conhecido / Estimado |
| **Supabase (Pro + Compute/Storage)** | US$ 25/mês | US$ 25/mês | US$ 25–50/mês | US$ 75–150/mês | US$ 150–350/mês | Conhecido / Estimado |
| **IA (Pro, cota 100 consultas/mês)** | ~R$ 15–40 | ~R$ 75–200 | ~R$ 150–400 | ~R$ 750–2.000 | ~R$ 1.500–4.000 | Estimado (varia por modelo) |
| **Pluggy Open Finance (por Item ativo/mês)** | **Sob negociação** | **Sob negociação** | **Sob negociação** | **Sob negociação** | **Sob negociação** | **Depende de contrato comercial** |

> **Ponto crítico de negócio:** os valores comerciais por Item ativo/mês da **Pluggy** dependem diretamente do contrato negociado com o time comercial da Pluggy (não há preço fixo público garantido para escala comercial). Para que o plano de **R$ 9,90/mês** seja lucrativo em escala sem depender de BYOK do usuário, é obrigatório negociar faixa de volume com a Pluggy e limitar a quantidade de conexões/refreshes por plano.
