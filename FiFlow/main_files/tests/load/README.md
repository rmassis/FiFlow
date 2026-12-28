# Teste de carga sintético

`scale-load.mjs` gera uma fixture de 10.000 transações de um usuário
sintético e mede o caminho quente (serialização/varredura do store e,
opcionalmente, `GET /api/store` num servidor LOCAL).

- Padrão: `--dry-run` implícito, sem rede.
- `--http`: só `localhost`/`127.0.0.1`, exige `FIFLOW_LOAD_TOKEN` de um
  usuário fixture local. URLs de produção (`fiflow.com.br`, `supabase.co`)
  são recusadas com exit 2.
- Nunca rodar contra produção.
