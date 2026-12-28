# Runbook — Backup e restore do FiFlow (Supabase)

Backup **lógico**: exportação dos dados em JSON + o schema (migrações).
Não é snapshot físico do Postgres — a restauração recria o banco a partir
das migrações e reimporta os JSONs.

Referência real: o backup feito em 27/12/2026, antes do reset total,
tinha **25 tabelas, 15.515 linhas e metadados de 17 usuários** — e foi
verificado por hashes antes de qualquer exclusão. É esse o padrão mínimo.

## Estado atual e PITR (atualizado na Fase C, 28/12/2026)

- **Estado atual: somente backup lógico** (este runbook). Não há PITR
  ativo conhecido — antes de afirmar qualquer coisa sobre o plano/
  add-ons do projeto, confirmar no painel do Supabase (Project →
  Settings → Add-ons / Database → Backups), porque plano e add-on não
  são verificáveis a partir do código.
- **PITR (Point-in-Time Recovery)** do Supabase é um add-on **pago**:
  referência de preço registrada nesta fase: **US$ 100/mês com retenção
  de 7 dias** (preço muda; confirmar no painel no ato da decisão).
  **Nada foi comprado.** É decisão explícita do Rodrigo: pagar só se o
  risco de perda entre backups lógicos justificar o custo fixo.
- O que o PITR mudaria: restauração do banco para **qualquer instante**
  dentro da janela de retenção (não só para o momento do backup
  lógico), direto pelo painel (Database → Backups → Point in Time →
  escolher o instante → restaurar para novo projeto ou no lugar, com
  confirmação). O procedimento de restore lógico acima continua válido
  para o backup em JSON e como plano B independente da plataforma.
- Enquanto o PITR não for ativado: a proteção real é a **cadência** do
  backup lógico (semanal e antes de qualquer operação destrutiva) com
  verificação por hashes. Backup lógico velho + sem PITR = janela de
  perda conhecida e aceita até decisão em contrário.

## O que o backup contém — e o que NÃO contém

Contém:

- Uma exportação JSON por tabela pública (inclui `fiflow_stores`,
  `transactions`, `accounts`, `categories`, `categorization_rules`,
  `bank_connections`, `raw_transactions`, tabelas de billing etc.).
- Os metadados dos usuários do Auth (id, e-mail, `user_metadata`,
  providers) — **sem credenciais**.
- O schema: as migrações versionadas em `supabase/migrations/` são a fonte;
  se precisar do schema "como está no banco", gere um dump só de schema
  (`pg_dump --schema-only`) no momento do backup.

NÃO contém:

- **Senhas.** Hash de senha do Supabase Auth **não é exportado**. Numa
  restauração, cada usuário precisa **redefinir a senha** (fluxo de
  "esqueci minha senha") ou **entrar com o Google**. Avise isso antes de
  restaurar — nunca depois.
- Segredos de ambiente (Vercel/Supabase/Pluggy/Asaas). Eles vivem nas
  variáveis de ambiente de cada plataforma e são restaurados à parte,
  nunca a partir deste backup.

## Onde guardar

- Na pasta de arquivos internos da goal do FiFlow (`hidden_files/`), nunca
  em repositório público nem em link aberto.
- Um diretório por backup: `backup-AAAA-MM-DD-HHMM/` com os JSONs, o dump
  de schema (se houver) e um `MANIFEST.md` com: data/hora
  (America/Sao_Paulo), motivo, nº de tabelas, nº de linhas por tabela e
  **hash SHA-256 de cada arquivo**.

## Como fazer o backup

1. Liste as tabelas públicas e conte as linhas de cada uma (Management API
   do Supabase ou SQL direto). Anote os totais no manifesto **antes** de
   exportar.
2. Exporte cada tabela em JSON (paginando — PostgREST limita a resposta;
   use `Range`/limit+offset até vir menos que o limite).
3. Exporte os metadados de usuários do Auth (Admin API, paginado).
4. Gere o hash SHA-256 de cada arquivo e grave no `MANIFEST.md`.
5. **Verifique**: reabra 2–3 arquivos, confira que os totais de linhas
   batem com o passo 1 e que os hashes conferem. Backup não verificado é
   hipótese, não backup.
6. Só depois disso qualquer operação destrutiva pode ser sequer proposta
   — e ela exige aprovação separada e explícita.

## Como restaurar

1. Confirme o alvo: projeto Supabase correto (`FiFlow`,
   ref `atgqpekjpjmopyaedajt`) e ambiente (nunca restaurar por cima de
   produção sem aprovação explícita).
2. Aplique as migrações de `supabase/migrations/` em ordem cronológica de
   nome de arquivo, numa base vazia.
3. Recrie os usuários no Auth com os metadados exportados (mesmos UUIDs —
   todas as tabelas referenciam `user_id`). Marque os e-mails como
   confirmados.
4. Reimporte os JSONs tabela a tabela, respeitando dependências:
   `fiflow_stores` e tabelas de domínio primeiro; projeções relacionais
   podem ser regeneradas pela reconciliação do próprio app
   (`reconcileStoreWithRelationalTables`) a partir da store.
5. Refaça os hashes e compare com o `MANIFEST.md` do backup.
6. Smoke test: crie um usuário fixture, faça login, confira Painel/
   Transações/Carteira, apague o fixture. Depois confira um usuário real
   restaurado (com ele presente): saldos e nº de lançamentos batem com o
   manifesto.
7. Comunique aos usuários: **a senha precisa ser redefinida** ou o acesso
   deve ser feito com o Google. Sessões antigas não sobrevivem.

## Checklist rápido

- [ ] Totais por tabela registrados antes da exportação
- [ ] JSONs + schema + metadados do Auth no mesmo diretório
- [ ] `MANIFEST.md` com SHA-256 de todos os arquivos
- [ ] Hashes reverificados após a cópia
- [ ] Restauração testada fora de produção (ou alvo confirmado por escrito)
- [ ] Aviso de redefinição de senha/Google preparado para os usuários
