# Checklist LGPD — FiFlow

Checklist operacional (não é parecer jurídico). Cada item indica **onde** o
comportamento vive no sistema, para a conferência ser feita no código/tela,
não na confiança.

## Direitos do titular

### Exportação (acesso/portabilidade)

- [ ] Exportar a store completa do usuário (`fiflow_stores.data`) em JSON
      legível — é a fonte de verdade e contém perfil, contas, lançamentos,
      orçamentos, metas e regras.
- [ ] Incluir a projeção relacional do mesmo usuário (`transactions`,
      `accounts`, `categories`, `categorization_rules`,
      `bank_connections` sem credenciais, `raw_transactions` dele).
- [ ] Conferir o isolamento: **nenhuma** linha de outro `user_id` no
      pacote (o isolamento é por filtro `user_id` no código — confira a
      consulta, não presuma).
- [ ] Entregar em canal seguro, só ao titular autenticado, e registrar
      data/pedido/entrega.

### Exclusão (eliminação)

- [ ] Excluir o usuário do Supabase Auth e os dados de todas as tabelas
      por `user_id` (store, projeções, billing, conexões).
- [ ] Respeitar a exceção legal de guarda (ex.: registros fiscais/de
      cobrança) documentando **o quê** ficou, **por quê** e **até quando**.
- [ ] Backups antigos que contenham o usuário entram no ciclo normal de
      expiração de backups; registre a data em que o último backup com os
      dados dele expira.
- [ ] Confirmar a exclusão com uma consulta final por `user_id` retornando
      zero linhas nas tabelas de produção.

## Ciclo de vida já embutido no produto

### Revogação de conexão = standby de 30 dias

- [ ] Ao revogar o consentimento de uma conexão Open Finance, a conta sai
      **imediatamente** de UI, agregações, análises e Copiloto
      (`connection-standby.js` / `applyStandbyToStore`).
- [ ] O histórico fica em standby por **30 dias** sem nenhum uso — só para
      o caso de o próprio usuário reconectar o mesmo item (restaura tudo).
- [ ] Vencidos os 30 dias, o purge automático roda no cron diário
      (`standby-purge.js` via `/api/sync`) e grava auditoria em
      `connection_purge_audit` (RLS: só o dono lê a própria linha).
- [ ] Nenhum outro caminho apaga histórico de conexão: disconnect é
      standby, purge é só do cron (travado em
      `tests/revogacao-standby-30d.test.mjs`).

### Raw append-only

- [ ] `raw_transactions` é **append-only**: a ingestão só insere (com hash
      de deduplicação); nenhuma rotina edita ou apaga raw fora do purge
      auditado de standby.
- [ ] Correções de categorização acontecem nas camadas derivadas
      (store/projeção), nunca reescrevendo o raw.
- [ ] Qualquer proposta de exceção a esta regra exige PR próprio, com
      justificativa e registro neste checklist.

## Minimização e segurança (conferência periódica)

- [ ] Nenhum dado pessoal fixo no código (nome/e-mail de usuário como
      fallback é bug — regra do `AGENTS.md`).
- [ ] Segredos só em variáveis de ambiente da Vercel; chaves BYOK de
      usuários sempre cifradas em repouso (AES-256-GCM) — sem a chave de
      criptografia do servidor, salvar chave nova falha fechado.
- [ ] Plano e billing só mudam por webhook confirmado ou concessão
      administrativa registrada (`plan_access_grants`) — nada de
      auto-promoção pelo cliente (Gate 0).
- [ ] Logs de suporte/incidentes sem CPF, credenciais bancárias ou tokens;
      `itemId` e `ErrorCode` são o máximo necessário (ver runbook Pluggy).

## Registro de tratamento (manter atualizado)

- [ ] Finalidades: gestão financeira pessoal do próprio titular; billing;
      suporte. Qualquer finalidade nova entra aqui **antes** de ir ao ar.
- [ ] Operadores: Supabase (banco/auth), Vercel (hospedagem), Pluggy
      (Open Finance), Asaas (pagamentos), OpenAI (sugestões residuais do
      Copiloto — números nunca vêm da IA).
- [ ] Canal do titular para exercer direitos: dentro do app (Configurações)
      e/ou e-mail de suporte publicado na página de privacidade.
