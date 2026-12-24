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
export async function getAuthenticatedUser(req) {
  // Em chamadas com logout explícito, encerra sessão
  if (req.headers?.['x-fiflow-signed-out'] === 'true') {
    return null;
  }

  const authHeader = req.headers?.authorization || req.headers?.Authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) {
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
          if (user && user.id) return user;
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
  return data && typeof data === 'object' ? JSON.parse(JSON.stringify(data)) : data;
}

/**
 * Retorna o fiflow_store completo de um usuário (sem campos de configuração interna do sistema)
 */
export async function getUserStore(userId, force = false) {
  if (!userId) return null;
  const now = Date.now();
  if (!force) {
    const cached = userStoreCache.get(userId);
    if (cached && now < cached.expiresAt) {
      return cloneStoreData(cached.data);
    }
  }

  const res = await supabaseRequest(`/fiflow_stores?user_id=eq.${encodeURIComponent(userId)}&select=data`);
  if (!res.ok) return null;
  const rows = await res.json();
  const data = rows && rows.length > 0 ? stripSensitiveSystemFields(rows[0].data) : null;
  if (data) {
    userStoreCache.set(userId, { data: cloneStoreData(data), expiresAt: now + USER_STORE_TTL_MS });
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
  invalidateUserStoreCache(userId);
  const store = stripSensitiveSystemFields(rawStore);

  const totalTx = Array.isArray(store.transactions) ? store.transactions.length : 0;
  const totalAcc = Array.isArray(store.accounts) ? store.accounts.length : 0;
  const now = new Date().toISOString();

  const checkRes = await supabaseRequest(`/fiflow_stores?user_id=eq.${encodeURIComponent(userId)}&select=id`);
  const rows = checkRes.ok ? await checkRes.json() : [];

  if (Array.isArray(rows) && rows.length > 0) {
    const res = await supabaseRequest(`/fiflow_stores?user_id=eq.${encodeURIComponent(userId)}`, {
      method: 'PATCH',
      body: JSON.stringify({
        data: store,
        total_transactions: totalTx,
        total_accounts: totalAcc,
        last_synced_at: now,
        updated_at: now
      })
    });
    if (!res.ok) {
      console.error('[Supabase saveUserStore PATCH Error]:', res.status, await res.text().catch(() => ''));
    }
    return res.ok;
  }

  const res = await supabaseRequest('/fiflow_stores', {
    method: 'POST',
    body: JSON.stringify({
      user_id: userId,
      data: store,
      total_transactions: totalTx,
      total_accounts: totalAcc,
      last_synced_at: now,
      updated_at: now
    })
  });
  if (!res.ok) {
    console.error('[Supabase saveUserStore POST Error]:', res.status, await res.text().catch(() => ''));
  }
  return res.ok;
}
