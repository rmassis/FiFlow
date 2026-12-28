# FiFlow — Runbooks e checklists operacionais

Documentos vivos de operação do app (`FiFlow/main_files/`). Em caso de
conflito com o código, vale o código — e este índice deve ser corrigido no
mesmo PR que mudar o comportamento.

| Documento | Para quê |
|---|---|
| [runbook-backup-restore.md](runbook-backup-restore.md) | Backup lógico (JSON + schema) e restauração, incluindo o que NÃO é exportado (senhas) |
| [runbook-incidentes-pluggy.md](runbook-incidentes-pluggy.md) | Incidentes de Open Finance/Pluggy: triagem, coleta de evidências e comunicação |
| [runbook-asaas-webhook.md](runbook-asaas-webhook.md) | Cadastro manual do webhook Asaas, healthchecks e diagnóstico de plano que não ativou |
| [checklist-lgpd.md](checklist-lgpd.md) | Exportação, exclusão, standby de 30 dias e raw append-only |
| [plano-fatiamento-fiflow-data.md](plano-fatiamento-fiflow-data.md) | Plano em fases seguras para fatiar o `fiflow-data.js` (~728 KB) |

Regras da casa que estes documentos assumem (ver `AGENTS.md` na raiz do repo):

- Fonte de verdade dos dados do usuário: `fiflow_stores` (JSONB); tabelas
  relacionais são projeção reconciliável.
- Segredos só em variáveis de ambiente da Vercel — nunca em código, chat ou
  relatório.
- Trabalho em fases: backup antes, PR separado por tema, suíte + build
  verdes antes do merge, validação em produção depois.
