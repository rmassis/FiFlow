# Runbook — Incidentes Pluggy / Open Finance

Modelo de referência: o incidente do **Banco Inter em 27/12/2026** — item
parou de sincronizar, a causa estava no provedor/conector (não no motor do
FiFlow) e a conduta foi investigar com evidência, **sem revogar nem apagar
nada**. (O caso PicPay, parado desde 02/11/2026, seguiu a mesma regra:
conexão em atraso ≠ conexão revogada; revogação é ato do usuário.)

## 1. Triagem em 5 minutos

1. **É a Pluggy?** Abra <https://status.pluggy.ai>. Se há incidente aberto
   no conector afetado, o incidente é do provedor: registre o link e o
   horário, avise os afetados e aguarde — não mexa em item nenhum.
2. **É um item só ou todos?** Um item → problema de consentimento/credencial
   daquele item. Vários itens do mesmo banco → conector. Vários bancos →
   suspeite do FiFlow (deploy recente? erro no `/api/sync`?) ou da Pluggy
   em geral (volte ao passo 1).
3. **Desde quando?** Último sync com sucesso do item (`last_sync_at` em
   `bank_connections`) define o início da janela.

## 2. Evidências obrigatórias (antes de qualquer conclusão)

Preencha a ficha do incidente com fatos, não impressões:

```
Banco/conector:        <ex.: Inter>
itemId:                <uuid do item na Pluggy>
ErrorCode:             <código retornado pela Pluggy, ex. o error do item>
Mensagem do provedor:  <texto bruto, sem traduzir por cima>
Janela:                <início = último sync ok> até <fim ou "em aberto">
                       (horários em America/Sao_Paulo)
Usuários afetados:     <nº de bank_connections com esse item/conector>
Status Pluggy:         <link do incidente em status.pluggy.ai ou "sem incidente">
Último deploy FiFlow:  <asset/PR e horário — correlação, não culpa>
```

Onde coletar:

- `bank_connections`: `connection_status`, `error_message`, `last_sync_at`,
  `metadata` do(s) item(ns) afetado(s).
- Painel da Pluggy: status e `error` do item pelo `itemId`.
- Logs da Vercel da função `/api/sync` e `/api/pluggy` na janela.

## 3. Conduta por diagnóstico

| Diagnóstico | Conduta |
|---|---|
| Incidente aberto em status.pluggy.ai | Monitorar; comunicar usuários afetados; revalidar após o "resolved" deles com um sync manual |
| `ErrorCode` de credencial/consentimento (login expirado, MFA, senha trocada) | Pedir ao usuário **reconectar** o item pelo fluxo normal; NÃO revogar pelo suporte |
| Item em erro persistente sem incidente no status | Abrir chamado na Pluggy com a ficha do passo 2 completa |
| Erro começa junto com deploy do FiFlow | Tratar como regressão nossa: rollback do PR suspeito e teste com item fixture |
| Sync ok, mas dado errado no app | Não é incidente Pluggy: é motor nosso (categorização/projeção) — abrir investigação separada |

## 4. Proibições durante incidente

- **Não revogar** conexão de usuário por iniciativa própria: revogação joga
  a conta para standby de 30 dias e some com ela das telas/agregações.
- **Não apagar** `raw_transactions` nem relançar importações em massa para
  "forçar" correção: o raw é append-only e é a evidência da auditoria.
- Não prometer prazo do provedor; prometa a próxima atualização nossa.

## 5. Comunicação e encerramento

- Aviso aos afetados: banco, desde quando, o que funciona (o restante do
  app segue normal), o que estamos fazendo. Sem jargão de `ErrorCode` para
  o usuário final — o código fica na ficha interna.
- Encerrar só depois de: sync manual do item com sucesso **e** conferência
  na tela do usuário (saldos/lançamentos voltaram). Registrar na ficha:
  causa raiz (provedor × FiFlow × consentimento), duração e ação tomada.
