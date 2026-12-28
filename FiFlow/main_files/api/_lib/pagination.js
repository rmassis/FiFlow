// api/_lib/pagination.js
// Paginação segura e retrocompatível para leituras PostgREST internas.
//
// Regras:
// - Toda leitura de LISTA por usuário ganha limit explícito (PostgREST sem
//   limit pode devolver a tabela inteira do usuário quando ele escala).
// - Offset só é estável com ORDER determinístico: quem pagina DEVE ordenar
//   por uma coluna única (id) — ver paginatedPath().
// - parsePaginationParams aceita ?limit=&offset= (e ?cursor= como alias de
//   offset numérico) de endpoints HTTP sem quebrar o front atual: sem
//   parâmetros, devolve o padrão seguro; valores absurdos são limitados
//   ao teto, nunca rejeitados (retrocompatível).

export const DEFAULT_PAGE_LIMIT = 1000;
export const MAX_PAGE_LIMIT = 5000;

export function parsePaginationParams(query = {}, opts = {}) {
  const defaultLimit = Number(opts.defaultLimit) > 0 ? Number(opts.defaultLimit) : DEFAULT_PAGE_LIMIT;
  const maxLimit = Number(opts.maxLimit) > 0 ? Number(opts.maxLimit) : MAX_PAGE_LIMIT;
  const rawLimit = Number(query.limit);
  const limit = Number.isFinite(rawLimit) && rawLimit > 0
    ? Math.min(Math.floor(rawLimit), maxLimit)
    : defaultLimit;
  const rawOffset = Number(query.offset ?? query.cursor);
  const offset = Number.isFinite(rawOffset) && rawOffset > 0 ? Math.floor(rawOffset) : 0;
  return { limit, offset };
}

/** Monta "<base>&order=<order>&limit=<n>&offset=<n>" para varreduras paginadas. */
export function paginatedPath(base, { limit = DEFAULT_PAGE_LIMIT, offset = 0, order = 'id.asc' } = {}) {
  const sep = base.includes('?') ? '&' : '?';
  const orderPart = order ? `order=${order}&` : '';
  return `${base}${sep}${orderPart}limit=${limit}&offset=${offset}`;
}
