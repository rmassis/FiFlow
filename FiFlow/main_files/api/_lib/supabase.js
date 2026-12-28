// api/lib/supabase.js
// Utilitários de acesso autenticado e administrativo ao Supabase para Serverless Functions

export const SUPABASE_URL = process.env.SUPABASE_URL || 'https://atgqpekjpjmopyaedajt.supabase.co';

// Compatibilidade de rotação de chaves do Supabase (sem trocar valor algum
// aqui): os nomes novos têm precedência e os legados continuam valendo como
// fallback, então dá para cadastrar SUPABASE_SECRET_KEY /
// SUPABASE_PUBLISHABLE_KEY na Vercel antes de desativar as chaves antigas —
// e voltar atrás é só remover as variáveis novas. SERVICE_KEY/ANON_KEY
// mantêm os nomes exportados de sempre para não quebrar os imports atuais.
export function resolveSupabaseKeys(env = process.env) {
  const pick = (...names) => {
    for (const name of names) {
      const value = String(env?.[name] || '').trim();
      if (value) return value;
    }
    return '';
  };
  return {
    serviceKey: pick('SUPABASE_SECRET_KEY', 'SUPABASE_SERVICE_ROLE_KEY'),
    anonKey: pick('SUPABASE_PUBLISHABLE_KEY', 'SUPABASE_ANON_KEY')
  };
}

const _resolvedKeys = resolveSupabaseKeys();
export const SERVICE_KEY = _resolvedKeys.serviceKey;
export const ANON_KEY = _resolvedKeys.anonKey;
export const SECRET_KEY = SERVICE_KEY;
export const PUBLISHABLE_KEY = ANON_KEY;

// As chaves novas (sb_secret_… / sb_publishable_…) NÃO são JWTs: vão só no
// header `apikey`. Mandar uma delas em `Authorization: Bearer …` faz a
// plataforma tentar validar como JWT e rejeitar (Invalid JWT). Já as chaves
// legadas (anon/service_role) são JWTs e historicamente vão nos dois
// headers — manter isso preserva o comportamento atual até a rotação.
// `Authorization` fica reservado a JWT legado ou ao token do usuário logado.
export function isLegacySupabaseJwtKey(key) {
  return /^eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(String(key || '').trim());
}

function isNewSupabaseApiKey(value) {
  const v = String(value || '').trim();
  return v.startsWith('sb_secret_') || v.startsWith('sb_publishable_');
}

export function supabaseApiKeyHeaders(apiKey, userToken) {
  const key = String(apiKey || '').trim();
  const token = String(userToken || '').trim();
  const headers = { apikey: key };
  if (token && !isNewSupabaseApiKey(token)) {
    headers.Authorization = `Bearer ${token}`;
  } else if (!token && isLegacySupabaseJwtKey(key)) {
    headers.Authorization = `Bearer ${key}`;
  }
  return headers;
}

// Monta os headers finais sem deixar um header extra do chamador recolocar
// a chave em Authorization (qualquer caixa) nem trocar o apikey.
export function supabaseRequestHeaders(apiKey, extraHeaders, userToken) {
  const headers = {};
  for (const [name, value] of Object.entries(extraHeaders || {})) {
    const lower = name.toLowerCase();
    if (lower === 'apikey' || lower === 'authorization') continue;
    headers[name] = value;
  }
  if (!Object.keys(headers).some((name) => name.toLowerCase() === 'content-type')) {
    headers['Content-Type'] = 'application/json';
  }
  return { ...headers, ...supabaseApiKeyHeaders(apiKey, userToken) };
}

const MISSING_SERVICE_KEY_MESSAGE =
  'Configuração do servidor incompleta (SUPABASE_SECRET_KEY ou SUPABASE_SERVICE_ROLE_KEY ausente).';
export const DEFAULT_USER_ID = '75d64592-aac8-4098-b612-450a0bfde759';

// Timeout padrão das chamadas ao Supabase: sem ele, uma chamada travada
// (auth ou PostgREST) segura a Serverless Function até a plataforma
// derrubá-la com erro não-JSON (HTTP 500 da plataforma), sem chance de o
// handler degradar para uma resposta útil. Quem chama pode passar
// `signal` próprio para sobrescrever.
function defaultTimeoutSignal(ms) {
  // NÃO usar AbortSignal.timeout(): o timer interno dele é unref'd no Node,
  // então uma chamada travada cuja única pendência é esse abort não segura o
  // event loop — em teste (Node 20) o runner cancela com "Promise resolution
  // is still pending but the event loop has already resolved" e, fora dele,
  // o deadline pode nunca disparar. AbortController + setTimeout comum
  // (ref'd) garante que o abort acontece; o timer é limpo no disparo e, se a
  // resposta chega antes, ele só aborta um sinal já sem efeito prático.
  if (typeof AbortController === 'undefined') return undefined;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  if (controller.signal && typeof controller.signal.addEventListener === 'function') {
    controller.signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
  }
  return controller.signal;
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
          // apikey = publishable (ou anon legada); Authorization = JWT do usuário.
          headers: supabaseApiKeyHeaders(ANON_KEY, token)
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
    throw new Error(MISSING_SERVICE_KEY_MESSAGE);
  }
  const url = `${SUPABASE_URL}/auth/v1${path.startsWith('/') ? path : '/' + path}`;
  const headers = supabaseRequestHeaders(SERVICE_KEY, options.headers);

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
    throw new Error(MISSING_SERVICE_KEY_MESSAGE);
  }
  const url = `${SUPABASE_URL}/rest/v1${path.startsWith('/') ? path : '/' + path}`;
  const headers = supabaseRequestHeaders(SERVICE_KEY, options.headers);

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
  let storeVersion = null;
  try {
    const timeoutMs = Number(options.timeoutMs);
    const reqOpts = Number.isFinite(timeoutMs) && timeoutMs > 0 ? { signal: defaultTimeoutSignal(timeoutMs) } : {};
    // Versionamento otimista: lê a coluna store_version quando a migração
    // já foi aplicada; sem a coluna, cai para a leitura legada.
    res = await supabaseRequest(
      `/fiflow_stores?user_id=eq.${encodeURIComponent(userId)}&select=data,store_version`,
      reqOpts
    );
    if (!res.ok) {
      res = await supabaseRequest(
        `/fiflow_stores?user_id=eq.${encodeURIComponent(userId)}&select=data`,
        reqOpts
      );
    }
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
  if (data && rows[0]?.store_version != null) {
    storeVersion = Number(rows[0].store_version);
    data.meta = { ...(data.meta || {}), storeVersion };
  }
  if (data) {
    userStoreCache.set(userId, { data: cloneStoreData(data), hash: hashStoreData(data), expiresAt: Date.now() + userStoreTtlMs() });
  } else if (options.staleFallback && cached?.data) {
    return stale();
  }
  return data;
}

/**
 * Conexões Open Finance ativas do usuário (somente leitura).
 * A store JSON não guarda _connections (stripSensitiveSystemFields
 * remove); quem lê frescor/lista de bancos no servidor precisa hidratar
 * de bank_connections, senão banco parado some da evidência.
 */
export async function getUserBankConnections(userId) {
  if (!userId) return [];
  try {
    const res = await supabaseRequest(
      `/bank_connections?user_id=eq.${encodeURIComponent(userId)}&is_active=eq.true&select=id,item_id,bank_name,bank_code,connector_id,connection_status,last_sync_at,expires_at,error_message,metadata,created_at,updated_at&order=created_at.desc`
    );
    if (!res.ok) return [];
    const rows = await res.json().catch(() => []);
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

export function invalidateUserStoreCache(userId) {
  if (userId) userStoreCache.delete(userId);
  else userStoreCache.clear();
}

/**
 * Salva ou atualiza o snapshot JSON em public.fiflow_stores no Supabase
 */
export async function saveUserStore(userId, rawStore, options = {}) {
  if (!userId || !rawStore || typeof rawStore !== 'object') return false;
  const store = stripSensitiveSystemFields(rawStore);
  // Versionamento otimista (opcional): quem informa expectedVersion exige
  // que a linha ainda esteja naquela versão; divergência lança
  // STORE_VERSION_CONFLICT em vez de sobrescrever em silêncio.
  const expectedVersion = options.expectedVersion != null ? Number(options.expectedVersion) : null;
  if (expectedVersion != null && Number.isFinite(expectedVersion)) {
    store.meta = { ...(store.meta || {}), storeVersion: expectedVersion + 1 };
  }
  const hash = hashStoreData(store);

  // Skip idêntico: mesma store já gravada/lida nesta instância quente não
  // precisa de PATCH de 1.6MB de novo (save repetido de aba/boot).
  // Salvamento VERSIONADO nunca pula: a versão precisa ser conferida no
  // banco, senão uma cópia defasada passaria pelo cache sem conflito.
  const cached = userStoreCache.get(userId);
  if (expectedVersion == null && cached && cached.hash === hash) {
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

  const versioned = expectedVersion != null && Number.isFinite(expectedVersion);
  if (versioned) payload.store_version = expectedVersion + 1;
  const patchUrl = versioned
    ? `/fiflow_stores?user_id=eq.${encodeURIComponent(userId)}&store_version=eq.${expectedVersion}`
    : `/fiflow_stores?user_id=eq.${encodeURIComponent(userId)}`;

  // 1 chamada no caminho comum: PATCH com return=representation; só faz
  // POST se nenhuma linha existia (antes: GET check + PATCH sempre = 2 RTT).
  let patchRes = await supabaseRequest(patchUrl, {
    method: 'PATCH',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify(payload)
  });
  if (!patchRes.ok && versioned) {
    // Coluna ainda não migrada: degrada para o salvamento legado UMA vez e
    // registra; com a coluna presente, erro é erro de verdade.
    const errText = await patchRes.text().catch(() => '');
    if (/store_version/.test(errText)) {
      delete payload.store_version;
      if (store.meta) delete store.meta.storeVersion;
      patchRes = await supabaseRequest(`/fiflow_stores?user_id=eq.${encodeURIComponent(userId)}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify(payload)
      });
    } else {
      console.error('[Supabase saveUserStore PATCH Error]:', patchRes.status, errText);
      return false;
    }
  }
  if (patchRes.ok) {
    const rows = await patchRes.json().catch(() => []);
    if (Array.isArray(rows) && rows.length > 0) {
      userStoreCache.set(userId, { data: cloneStoreData(store), hash: hashStoreData(store), expiresAt: Date.now() + USER_STORE_TTL_MS });
      return true;
    }
    if (versioned && Array.isArray(rows) && rows.length === 0) {
      const conflict = new Error('STORE_VERSION_CONFLICT');
      conflict.code = 'STORE_VERSION_CONFLICT';
      throw conflict;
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
