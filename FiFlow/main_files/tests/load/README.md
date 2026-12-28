# Teste de carga sintético

`scale-load.mjs` gera uma fixture de 10.000 transações de um usuário
sintético e mede o caminho quente (serialização/varredura do store e,
opcionalmente, `GET /api/store` num servidor LOCAL).

- Padrão: `--dry-run` implícito, sem rede.
- `--http`: só `localhost`/`127.0.0.1`, exige `FIFLOW_LOAD_TOKEN` de um
  usuário fixture local. URLs de produção (`fiflow.com.br`, `supabase.co`)
  são recusadas com exit 2.
- Nunca rodar contra produção.

## Carga HTTP da API (Fase C, 2026-12-28)

`api-load.mjs` roda cenários reais da API — store summary, store
paginado (limit/offset) e sync — contra **staging ou local**, com JWT
de um usuário **fixture** desse ambiente:

```bash
FIFLOW_LOAD_BASE_URL=https://staging.exemplo.app \
FIFLOW_LOAD_TOKEN=<jwt-do-usuario-fixture> \
node tests/load/api-load.mjs
```

- Mesma guarda: hosts de produção (`fiflow.com.br`, `supabase.co`) são
  recusados com exit 2.
- Padrões conservadores: 5 VUs por 30s; sync com 1 VU. Ajustes por env:
  `LOAD_VUS`, `LOAD_DURATION_S`, `LOAD_P95_MS` (teto de p95, padrão
  3000ms; exit 1 se estourar ou se erro > 5%).
- Atenção: os limites de rate limit da Fase C valem no ambiente — para
  carga maior, suba `FIFLOW_RL_*_LIMIT` **no staging**, nunca em
  produção por causa de teste.
