// api/lib/supabase.js
// Utilitários de acesso autenticado e administrativo ao Supabase para Serverless Functions

export const SUPABASE_URL = process.env.SUPABASE_URL || 'https://atgqpekjpjmopyaedajt.supabase.co';
export const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
export const ANON_KEY = process.env.SUPABASE_ANON_KEY || '';
export const DEFAULT_USER_ID = '75d64592-aac8-4098-b612-450a0bfde759';

// Timeout padrão das chamadas ao Supabase: sem ele, uma chamada travada
// (auth ou PostgREST) segura a Serverless Function até a plataforma
// derrubá-la com erro não-JSON (HTTP 500 da plataforma), sem chance de o
// handler degradar para uma resposta útil. Quem chama pode passar
// `signal` próprio para sobrescrever.
function defaultTimeoutSignal(ms) {
  return (typeof AbortSignal !== 'undefined' && AbortSignal.timeout)
    ? AbortSignal.timeout(ms)
    : undefined;
}

/**
 * Busca o perfil público do usuário em public.user_profiles para compor sessão local/metadados.
 */
export async function getDefaultLocalUser() {
  try {
    const res = await supabaseRequest(
      `/user_profiles?user_id=eq.${encodeURIComponent(DEFAULT_USER_ID)}&select=id,user_id,full_name,avatar_url`
    );
    if (res.ok) {
      const rows = await res.json();
      if (Array.isArray(rows) && rows.length > 0) {
        const p = rows[0];
        const fullName = p.full_name || 'Rodrigo Magalhães';
        return {
          id: p.user_id || DEFAULT_USER_ID,
          email: 'rmassis1@gmail.com',
          isLocalSession: true,
          user_metadata: {
            full_name: fullName,
            name: fullName,
            avatar_url: p.avatar_url || null
          }
        };
      }
    }
  } catch (err) {
    console.warn('[Supabase Local Profile] Falha ao buscar perfil padrão:', err.message);
  }

  return {
    id: DEFAULT_USER_ID,
    email: 'rmassis1@gmail.com',
    isLocalSession: true,
    user_metadata: {
      full_name: 'Rodrigo Magalhães',
      name: 'Rodrigo Magalhães',
      avatar_url: null
    }
  };
}

export function isLocalDevRequest(req) {
  const host = String(req?.headers?.['x-forwarded-host'] || req?.headers?.host || '').trim().toLowerCase();
  return /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host);
}

/**
 * Valida o usuário autenticado via Bearer JWT no header Authorization.
 * Em execução estritamente local (localhost / 127.0.0.1), faz fallback seguro para o usuário titular
 * DEFAULT_USER_ID caso não haja Bearer válido e o cliente não tenha feito logout explícito.
 * Em produção, exige JWT válido e nunca faz fallback para uma conta padrão.
 */
// Perf: cache curto de validação de JWT (30s, chave = hash do token, nunca
// o token). Elimina 1 RTT ao GoTrue por request em rajadas da mesma aba.
// TTL limitado também pelo exp do token; logout explícito continua barrado
// antes do cache. Revogação pode levar até 30s p/ refletir nesta instância.
const _authCache = new Map();
const AUTH_CACHE_TTL_MS = 30 * 1000;
function authCacheKey(token) {
  let h = 0;
  for (let i = 0; i < token.length; i++) h = ((h * 31) + token.charCodeAt(i)) | 0;
  return `${token.length}:${h}`;
}
function tokenExpMs(token) {
  try {
    const part = token.split('.')[1];
    if (!part) return 0;
    const json = Buffer.from(part.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
    const exp = Number(JSON.parse(json)?.exp) || 0;
    return exp ? exp * 1000 : 0;
  } catch { return 0; }
}

export async function getAuthenticatedUser(req) {
  // Em chamadas com logout explícito, encerra sessão
  if (req.headers?.['x-fiflow-signed-out'] === 'true') {
    return null;
  }

  const authHeader = req.headers?.authorization || req.headers?.Authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) {
      const cacheKey = token.split('.').length === 3 ? authCacheKey(token) : null;
      const hit = cacheKey ? _authCache.get(cacheKey) : null;
      if (hit && Date.now() < hit.expiresAt) return hit.user;
      try {
        const res = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
          signal: defaultTimeoutSignal(8000),
          headers: {
            apikey: ANON_KEY,
            Authorization: `Bearer ${token}`
          }
        });

        if (res.ok) {
          const user = await res.json();
          if (user && user.id) {
            const expMs = tokenExpMs(token);
            const ttl = expMs ? Math.min(AUTH_CACHE_TTL_MS, Math.max(0, expMs - Date.now())) : AUTH_CACHE_TTL_MS;
            if (ttl > 0 && cacheKey) {
              if (_authCache.size >= 128) _authCache.clear();
              _authCache.set(cacheKey, { user, expiresAt: Date.now() + ttl });
            }
            return user;
          }
        }
      } catch (err) {
        console.warn('[Supabase Auth] Falha ao validar token JWT:', err.message);
      }
    }
  }

  // Fallback permitido apenas em ambiente local de desenvolvimento
  if (isLocalDevRequest(req)) {
    return getDefaultLocalUser();
  }

  return null;
}

/**
 * Executa chamada administrativa à API GoTrue (/auth/v1/...) com service_role
 */
export async function supabaseAdminAuthRequest(path, options = {}) {
  if (!SERVICE_KEY) {
    throw new Error('Configuração do servidor incompleta (SUPABASE_SERVICE_ROLE_KEY ausente).');
  }
  const url = `${SUPABASE_URL}/auth/v1${path.startsWith('/') ? path : '/' + path}`;
  const headers = {
    apikey: SERVICE_KEY,
    Authorization: `Bearer ${SERVICE_KEY}`,
    'Content-Type': 'application/json',
    ...(options.headers || {})
  };

  return fetch(url, {
    signal: defaultTimeoutSignal(15000),
    ...options,
    headers
  });
}

/**
 * Executa chamada direta à API REST PostgREST do Supabase (/rest/v1/...) com service_role
 */
export async function supabaseRequest(path, options = {}) {
  if (!SERVICE_KEY) {
    throw new Error('Configuração do servidor incompleta (SUPABASE_SERVICE_ROLE_KEY ausente).');
  }
  const url = `${SUPABASE_URL}/rest/v1${path.startsWith('/') ? path : '/' + path}`;
  const headers = {
    apikey: SERVICE_KEY,
    Authorization: `Bearer ${SERVICE_KEY}`,
    'Content-Type': 'application/json',
    ...(options.headers || {})
  };

  return fetch(url, {
    signal: defaultTimeoutSignal(15000),
    ...options,
    headers
  });
}

const systemConfigCache = new Map();
const SYSTEM_CONFIG_TTL_MS = 60 * 1000;

/**
 * Lê configurações internas do sistema diretamente da tabela isolada public.system_configurations
 * (acessível exclusivamente via service_role no backend, sem acesso para usuários finais).
 */
export async function getSystemConfig(configKey) {
  if (!configKey) return null;
  const now = Date.now();
  const cached = systemConfigCache.get(configKey);
  if (cached && now < cached.expiresAt) {
    return cached.value;
  }

  try {
    const res = await supabaseRequest(
      `/system_configurations?config_key=eq.${encodeURIComponent(configKey)}&select=config_value`
    );
    if (!res.ok) return null;
    const rows = await res.json();
    const val = rows && rows.length > 0 ? rows[0].config_value : null;
    if (val) {
      systemConfigCache.set(configKey, { value: val, expiresAt: now + SYSTEM_CONFIG_TTL_MS });
    }
    return val;
  } catch {
    return null;
  }
}

export function stripSensitiveSystemFields(store) {
  if (!store || typeof store !== 'object') return store;
  const clean = { ...store };
  delete clean.aiConfig;
  delete clean.credentials;
  delete clean.mcpConfig;
  delete clean.apiKeys;
  delete clean.systemConfig;
  delete clean._user;
  delete clean._connections;
  delete clean._systemStatus;
  return clean;
}

const userStoreCache = new Map();
const USER_STORE_TTL_MS = 6 * 1000; // 6s cache em memória para navegação instantânea entre abas

// O cache guarda e devolve CLONES: devolver a mesma referência fazia handlers
// diferentes da mesma instância quente enxergarem mutações uns dos outros
// (normalize/reconcile/apply mutam a store no lugar), e leituras como a
// prévia de recategorização oscilavam conforme o handler anterior.
function cloneStoreData(data) {
  if (!data || typeof data !== 'object') return data;
  return typeof structuredClone === 'function' ? structuredClone(data) : JSON.parse(JSON.stringify(data));
}

// Hash barato (FNV-1a 64-bit via BigInt) p/ skip de save idêntico e ETag.
// Não é segurança: só detecção de mudança dentro da instância quente.
export function hashStoreData(value) {
  const str = typeof value === 'string' ? value : JSON.stringify(value || null);
  let h = 1469598103934665603n;
  for (let i = 0; i < str.length; i++) {
    h ^= BigInt(str.charCodeAt(i));
    h = (h * 1099511628211n) & 18446744073709551615n;
  }
  return `${str.length.toString(36)}-${h.toString(36)}`;
}

function userStoreTtlMs() {
  const fromEnv = Number(process.env.FIFLOW_USER_STORE_TTL_MS);
  return Number.isFinite(fromEnv) && fromEnv > 0 ? fromEnv : USER_STORE_TTL_MS;
}

/**
 * Retorna o fiflow_store completo de um usuário (sem campos de configuração interna do sistema)
 *
 * options (leitura determinística do Copiloto, ex.: "resumo do mês"):
 * - timeoutMs: deadline curto da busca (padrão: 15s do supabaseRequest).
 * - staleFallback: se a busca falhar/estourar o timeout e houver cópia em
 *   cache (mesmo vencida), devolve a cópia em vez de erro — resumo com dado
 *   de segundos atrás é melhor que mensagem de falha. Só para leitura.
 * - sharedReadOnly: cache hit devolve a referência compartilhada, sem o
 *   clone profundo da store inteira (~1,6MB). Quem pede promete NÃO mutar
 *   objetos aninhados (copiar raso o que for normalizar/mutar).
 */
export async function getUserStore(userId, force = false, options = {}) {
  if (!userId) return null;
  const now = Date.now();
  const cached = userStoreCache.get(userId);
  if (!force && cached && now < cached.expiresAt) {
    return options.sharedReadOnly ? cached.data : cloneStoreData(cached.data);
  }
  const stale = () => (options.sharedReadOnly ? cached.data : cloneStoreData(cached.data));

  let res;
  try {
    const timeoutMs = Number(options.timeoutMs);
    res = await supabaseRequest(
      `/fiflow_stores?user_id=eq.${encodeURIComponent(userId)}&select=data`,
      Number.isFinite(timeoutMs) && timeoutMs > 0 ? { signal: defaultTimeoutSignal(timeoutMs) } : {}
    );
  } catch (err) {
    if (options.staleFallback && cached?.data) return stale();
    throw err;
  }
  if (!res.ok) {
    if (options.staleFallback && cached?.data) return stale();
    return null;
  }
  const rows = await res.json();
  const data = rows && rows.length > 0 ? stripSensitiveSystemFields(rows[0].data) : null;
  if (data) {
    userStoreCache.set(userId, { data: cloneStoreData(data), hash: hashStoreData(data), expiresAt: Date.now() + userStoreTtlMs() });
  } else if (options.staleFallback && cached?.data) {
    return stale();
  }
  return data;
}

export function invalidateUserStoreCache(userId) {
  if (userId) userStoreCache.delete(userId);
  else userStoreCache.clear();
}

/**
 * Salva ou atualiza o snapshot JSON em public.fiflow_stores no Supabase
 */
export async function saveUserStore(userId, rawStore) {
  if (!userId || !rawStore || typeof rawStore !== 'object') return false;
  const store = stripSensitiveSystemFields(rawStore);
  const hash = hashStoreData(store);

  // Skip idêntico: mesma store já gravada/lida nesta instância quente não
  // precisa de PATCH de 1.6MB de novo (save repetido de aba/boot).
  const cached = userStoreCache.get(userId);
  if (cached && cached.hash === hash) {
    cached.expiresAt = Date.now() + USER_STORE_TTL_MS;
    return true;
  }

  const totalTx = Array.isArray(store.transactions) ? store.transactions.length : 0;
  const totalAcc = Array.isArray(store.accounts) ? store.accounts.length : 0;
  const now = new Date().toISOString();
  const payload = {
    data: store,
    total_transactions: totalTx,
    total_accounts: totalAcc,
    last_synced_at: now,
    updated_at: now
  };

  // 1 chamada no caminho comum: PATCH com return=representation; só faz
  // POST se nenhuma linha existia (antes: GET check + PATCH sempre = 2 RTT).
  const patchRes = await supabaseRequest(`/fiflow_stores?user_id=eq.${encodeURIComponent(userId)}`, {
    method: 'PATCH',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify(payload)
  });
  if (patchRes.ok) {
    const rows = await patchRes.json().catch(() => []);
    if (Array.isArray(rows) && rows.length > 0) {
      userStoreCache.set(userId, { data: cloneStoreData(store), hash, expiresAt: Date.now() + USER_STORE_TTL_MS });
      return true;
    }
  } else {
    console.error('[Supabase saveUserStore PATCH Error]:', patchRes.status, await patchRes.text().catch(() => ''));
    return false;
  }

  const res = await supabaseRequest('/fiflow_stores', {
    method: 'POST',
    body: JSON.stringify({ user_id: userId, ...payload })
  });
  if (!res.ok) {
    console.error('[Supabase saveUserStore POST Error]:', res.status, await res.text().catch(() => ''));
  } else {
    userStoreCache.set(userId, { data: cloneStoreData(store), hash, expiresAt: Date.now() + USER_STORE_TTL_MS });
  }
  return res.ok;
}
