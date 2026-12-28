# Plano — Fatiamento do `fiflow-data.js` em fases seguras

Estado atual (28/12/2026): `assets/js/fiflow-data.js` tem **724.025 bytes
(~728 KB)** num único arquivo — é o motor de hidratação de todas as páginas
do produto (KPIs, tabelas, carteira, categorias, integrações,
configurações). Ele **não** contém auth (`signin.html`/`signup.html` nem
carregam o arquivo; login/cadastro vivem em `fiflow-auth.js`).

Objetivo: quebrar em módulos por domínio/página, carregados sob demanda,
**sem mudar layout, telas, contratos globais nem comportamento** — o
usuário não deve perceber nada além de carregamento mais rápido.

## Regras de segurança (valem para todas as fases)

1. Uma fase por PR, com branch própria; backup/branch `backup/...` antes
   da primeira fase e reversível por fase (rollback = reverter o PR).
2. Suíte completa (`node --test tests/*.test.mjs`) + build
   (`node build-vercel.mjs`) verdes antes do merge; E2E sintético
   (`tests/e2e-jornadas-sinteticas.test.mjs`) incluso.
3. **Bump de `ASSET_VERSION`** em `build-vercel.mjs` em toda fase (o build
   carimba `?v=` nos assets; sem bump, cliente fica com o arquivo velho).
4. Contratos globais preservados: tudo que hoje é acessível via
   `window`/globais do arquivo continua acessível com o mesmo nome até a
   última fase. Nada de renomear função pública no meio do caminho.
5. Ordem de carga é contrato: os módulos fatiados carregam na mesma ordem
   efetiva de hoje; nada pode depender de timing novo.
6. Validação em produção logado, nas páginas tocadas pela fase, antes de
   declarar a fase pronta (teste local verde não é prova).
7. Medir antes e depois: tamanho por arquivo, tempo de boot do Painel
   (há testes de perf `tests/perf-*.test.mjs` como referência).

## Fases

### Fase 0 — Inventário (sem mover código)

- Mapear as seções do arquivo (cabeçalhos/funções) e classificar cada uma:
  núcleo comum, por página, utilitário puro.
- Anotar dependências entre seções e os globais que cada página usa de
  fato (cruzar com os HTMLs).
- Entrega: mapa neste documento (ou anexo) + nenhuma mudança de runtime.

### Fase 1 — Utilitários puros

- Extrair funções puras sem estado e sem DOM (formatação de moeda/data,
  normalizações, helpers de texto) para `assets/js/fiflow-utils.js`,
  carregado **antes** do `fiflow-data.js`.
- O `fiflow-data.js` passa a chamar os utilitários; os globais antigos
  viram alias finos (mesmo nome) nesta fase.
- Risco baixo: nada de estado compartilhado muda de lugar.

### Fase 2 — Páginas satélite (uma por sub-PR)

Ordem da menos acoplada para a mais acoplada, um módulo por página:

1. `fiflow-data-settings.js` (Configurações)
2. `fiflow-data-integrations.js` (Open Finance/Integrações)
3. `fiflow-data-categories.js` (Categorias e regras)
4. `fiflow-data-wallet.js` (Carteira)
5. `fiflow-data-bills.js` (Contas a pagar)

- Cada página passa a carregar o núcleo + o seu módulo; as demais páginas
  não pagam o custo dos módulos alheios.
- Funções que duas páginas usam sobem para o núcleo (não duplicar).

### Fase 3 — Núcleo enxuto

- O que sobrar no `fiflow-data.js` é o núcleo: boot/hidratação comum,
  estado compartilhado, Painel e Transações (as páginas mais acopladas).
- Avaliar fatiar Transações (`fiflow-data-transactions.js`) só com o mapa
  da Fase 0 provando baixo acoplamento com o Painel; se não provar, o
  núcleo fica como está — **não forçar**.
- Remover os alias finos da Fase 1 somente aqui, um a um, com busca de
  referências zerada antes de cada remoção.

### Fase 4 — Carga sob demanda (opcional, só com medição)

- Se ainda fizer sentido depois das fases 1–3: lazy-load dos módulos de
  página via `import()` dinâmico no boot, mantendo o fallback síncrono.
- Só entra com medição de ganho real em produção; complexidade sem ganho
  medido não entra.

## Critério de parada

Parar entre fases é sempre uma opção válida: cada fase deixa o sistema
completo e deployável. O plano está "pronto" quando o núcleo restante for
só o que é genuinamente comum — não quando o arquivo original deixar de
existir.
