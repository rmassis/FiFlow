// api/lib/db-persistence.js
// Persistência relacional e transacional completa no Supabase:
// Sincroniza user_profiles, user_settings, categories, categorization_rules,
// financial_goals, budgets, accounts, transactions, synced_transactions e fiflow_stores.

import { createHash } from 'node:crypto';
import { supabaseRequest, saveUserStore, hashStoreData } from './supabase.js';
import { paginatedPath } from './pagination.js';
import { normalizeHexColor, isSystemRule, VALID_CATEGORIES } from './categorizer.js';
import { cleanBankDescription } from './oaas-engine.js';

// Perf: pool de concorrência limitada p/ patches N+1 (antes sequenciais:
// cada RTT iad1->us-west-1 somava no save). 6 em voo, sem rajada.
async function runPatchPool(tasks, limit = 6) {
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, tasks.length) }, async () => {
    while (i < tasks.length) {
      const task = tasks[i++];
      await task().catch(() => {});
    }
  });
  await Promise.all(workers);
}
function queuePatch(tasks, path, body) {
  tasks.push(() => supabaseRequest(path, { method: 'PATCH', body: JSON.stringify(body) }));
}

// Perf: skip de seção inalterada no save completo (instância quente, TTL
// 5min p/ não mascarar divergência externa por muito tempo).
const _sectionSyncCache = new Map();
const SECTION_SKIP_TTL_MS = 5 * 60 * 1000;
function sectionUnchanged(userId, section, value) {
  const key = `${userId}:${section}`;
  const hash = hashStoreData(value ?? null);
  const hit = _sectionSyncCache.get(key);
  if (hit && hit.hash === hash && Date.now() - hit.at < SECTION_SKIP_TTL_MS) return true;
  _sectionSyncCache.set(key, { hash, at: Date.now() });
  return false;
}

function round2(val) {
  return Math.round((Number(val) || 0) * 100) / 100;
}

function getBrazilMonthYear() {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Sao_Paulo',
      year: 'numeric',
      month: '2-digit'
    }).formatToParts(new Date());
    const year = Number(parts.find(p => p.type === 'year')?.value) || new Date().getFullYear();
    const month = Number(parts.find(p => p.type === 'month')?.value) || (new Date().getMonth() + 1);
    return { month, year };
  } catch {
    const d = new Date();
    return { month: d.getMonth() + 1, year: d.getFullYear() };
  }
}

const DEFAULT_CATEGORY_COLORS = {
  'Salário': '#0C4F41',
  'Pró-Labore / Rendimento PJ': '#059669',
  'PIX Recebido': '#1D7A5F',
  'Rendimento Financeiro': '#2563EB',
  'Investimento / Aplicação': '#1D4ED8',
  'Supermercado': '#D97706',
  'Atacado / Atacarejo': '#B45309',
  'Feira Livre / Sacolão': '#D97706',
  'Conveniência / Lanches': '#EA580C',
  'Restaurante': '#EA580C',
  'Delivery de Comida': '#F97316',
  'Combustível': '#DC2626',
  'Estacionamento': '#C4B5FD',
  'Lavagem e Estética Automotiva': '#38BDF8',
  'Aluguel': '#7C3AED',
  'Energia Elétrica': '#CA8A04',
  'Água e Esgoto': '#0284C7',
  'Internet / TV a Cabo': '#4F46E5',
  'Limpeza e Produtos do Lar': '#FDBA74',
  'Jardinagem e Piscina': '#84CC16',
  'Segurança Residencial': '#64748B',
  'Lavanderia e Tinturaria': '#818CF8',
  'Plano de Saúde': '#E11D48',
  'Farmácia': '#BE123C',
  'Fraldas e Cuidados do Bebê': '#F472B6',
  'Atividades Extracurriculares': '#0284C7',
  'Pensão Alimentícia': '#DC2626',
  'Apoio Familiar e Idosos': '#C084FC',
  'DAS / MEI / Simples Nacional': '#E11D48',
  'INSS / Previdência Social': '#BE123C',
  'Taxas Governamentais / Cartório': '#9F1239',
  'IR / Imposto de Renda': '#DC2626',
  'IOF': '#EF4444',
  'Tarifa Bancária': '#FCA5A5',
  'Multa': '#F87171',
  'Pagamento de Fatura': '#64748B',
  'Transferência Enviada': '#64748B',
  'Transferência Recebida': '#64748B',
  'Outros': '#5F736C'
};

/**
 * 1. Garante e atualiza perfil (user_profiles) e preferências (user_settings) do usuário
 */
const userProfileEnsuredCache = new Map();
const USER_PROFILE_ENSURED_TTL_MS = 10 * 60 * 1000; // 10 minutos de cache em memória

export async function ensureUserProfileAndSettings(user, store = null, force = false) {
  if (!user || !user.id) return;
  const userId = String(user.id);
  const nowTime = Date.now();
  if (!force) {
    const cachedAt = userProfileEnsuredCache.get(userId);
    if (cachedAt && nowTime - cachedAt < USER_PROFILE_ENSURED_TTL_MS) {
      return;
    }
  }
  userProfileEnsuredCache.set(userId, nowTime);
  const now = new Date().toISOString();

  const hasExplicitProfileName = Boolean(
    store?.userProfile && (store.userProfile.fname || store.userProfile.lname)
  );
  const profileFullName = hasExplicitProfileName
    ? `${store.userProfile.fname || ''} ${store.userProfile.lname || ''}`.trim()
    : '';
  const fullName = (
    profileFullName ||
    store?.meta?.userName ||
    user.user_metadata?.full_name ||
    user.user_metadata?.name ||
    (user.email ? user.email.split('@')[0] : 'Usuário')
  ).trim();

  const hasExplicitAvatar = Boolean(
    store?.userProfile && Object.prototype.hasOwnProperty.call(store.userProfile, 'avatarUrl')
  );
  const avatarUrl = hasExplicitAvatar
    ? (store.userProfile.avatarUrl || null)
    : (user.user_metadata?.avatar_url || user.user_metadata?.picture || null);

  const [profRes, setRes] = await Promise.all([
    supabaseRequest(`/user_profiles?user_id=eq.${encodeURIComponent(userId)}&select=id,full_name,avatar_url`),
    supabaseRequest(`/user_settings?user_id=eq.${encodeURIComponent(userId)}&select=id,language,currency,timezone,dashboard_layout`)
  ]);

  const fname = String(store?.userProfile?.fname || '').trim();
  const lname = String(store?.userProfile?.lname || '').trim();
  const phone = String(store?.userProfile?.phone || '').trim();
  const cpf = String(store?.userProfile?.cpf || '').trim();
  const country = String(store?.userProfile?.country || 'Brasil').trim();
  const city = String(store?.userProfile?.city || '').trim();
  const address = String(store?.userProfile?.address || '').trim();
  const postcode = String(store?.userProfile?.postcode || '').trim();
  const monthStartDay = Math.min(28, Math.max(1, Number(store?.userProfile?.financialMonthStartDay) || 1));
  const privacyHidden = Boolean(store?.userProfile?.privacyHidden);
  const proLaboreTaxRate = Number(store?.userProfile?.proLaboreTaxRate) || 6.0;
  const notiPrefs = store?.notificationPrefs || null;

  const profRows = profRes.ok ? await profRes.json() : [];
  if (Array.isArray(profRows) && profRows.length > 0) {
    const cur = profRows[0];
    const nextAvatar = hasExplicitAvatar ? avatarUrl : (avatarUrl || cur.avatar_url || null);
    if ((fullName && cur.full_name !== fullName) || (cur.avatar_url || null) !== nextAvatar || fname || lname || cpf) {
      const fullProfilePayload = {
        full_name: fullName || cur.full_name,
        avatar_url: nextAvatar,
        first_name: fname || null,
        last_name: lname || null,
        phone: phone || null,
        cpf: cpf || null,
        country: country || 'Brasil',
        city: city || null,
        address: address || null,
        postal_code: postcode || null,
        updated_at: now
      };
      const patchRes = await supabaseRequest(`/user_profiles?id=eq.${cur.id}`, {
        method: 'PATCH',
        body: JSON.stringify(fullProfilePayload)
      });
      if (!patchRes.ok) {
        // Fallback defensivo para colunas base se migration ainda não tiver sido aplicada
        await supabaseRequest(`/user_profiles?id=eq.${cur.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            full_name: fullName || cur.full_name,
            avatar_url: nextAvatar,
            updated_at: now
          })
        });
      }
    }
  } else {
    const createProfRes = await supabaseRequest('/user_profiles', {
      method: 'POST',
      body: JSON.stringify({
        user_id: userId,
        full_name: fullName,
        avatar_url: avatarUrl,
        first_name: fname || null,
        last_name: lname || null,
        phone: phone || null,
        cpf: cpf || null,
        country: country || 'Brasil',
        city: city || null,
        address: address || null,
        postal_code: postcode || null,
        updated_at: now
      })
    });
    if (!createProfRes.ok) {
      await supabaseRequest('/user_profiles', {
        method: 'POST',
        body: JSON.stringify({
          user_id: userId,
          full_name: fullName,
          avatar_url: avatarUrl,
          updated_at: now
        })
      });
    }
  }

  const compassLayout = store?.financialCompass && typeof store.financialCompass === 'object'
    ? store.financialCompass
    : null;
  const profCurrency = store?.userProfile?.currency;
  const profLanguage = store?.userProfile?.language;
  const profTimezone = store?.userProfile?.timezone;

  const setRows = setRes.ok ? await setRes.json() : [];
  if (Array.isArray(setRows) && setRows.length > 0) {
    const cur = setRows[0];
    const prevLayout = (typeof cur.dashboard_layout === 'object' && cur.dashboard_layout) ? { ...cur.dashboard_layout } : {};
    delete prevLayout.aiConfig;
    delete prevLayout.credentials;
    const nextLayout = {
      ...prevLayout,
      ...(compassLayout ? { compass: compassLayout } : {})
    };
    const nextCurrency = profCurrency || cur.currency || 'BRL';
    const nextLanguage = profLanguage || cur.language || 'pt-BR';
    const nextTimezone = profTimezone || cur.timezone || 'America/Sao_Paulo';

    const fullSettingsPayload = {
      currency: nextCurrency,
      language: nextLanguage,
      timezone: nextTimezone,
      dashboard_layout: nextLayout,
      month_start_day: monthStartDay,
      privacy_hidden: privacyHidden,
      notification_preferences: notiPrefs,
      pro_labore_tax_rate: proLaboreTaxRate,
      updated_at: now
    };

    const setPatchRes = await supabaseRequest(`/user_settings?id=eq.${cur.id}`, {
      method: 'PATCH',
      body: JSON.stringify(fullSettingsPayload)
    });
    if (!setPatchRes.ok) {
      await supabaseRequest(`/user_settings?id=eq.${cur.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          currency: nextCurrency,
          language: nextLanguage,
          timezone: nextTimezone,
          dashboard_layout: nextLayout,
          updated_at: now
        })
      });
    }
  } else {
    const initialLayout = {
      ...(compassLayout ? { compass: compassLayout } : {})
    };
    const createSetRes = await supabaseRequest('/user_settings', {
      method: 'POST',
      body: JSON.stringify({
        user_id: userId,
        theme: 'light',
        language: profLanguage || 'pt-BR',
        currency: profCurrency || 'BRL',
        timezone: profTimezone || 'America/Sao_Paulo',
        auto_categorization: true,
        dashboard_layout: Object.keys(initialLayout).length ? initialLayout : null,
        month_start_day: monthStartDay,
        privacy_hidden: privacyHidden,
        notification_preferences: notiPrefs,
        pro_labore_tax_rate: proLaboreTaxRate,
        updated_at: now
      })
    });
    if (!createSetRes.ok) {
      await supabaseRequest('/user_settings', {
        method: 'POST',
        body: JSON.stringify({
          user_id: userId,
          theme: 'light',
          language: profLanguage || 'pt-BR',
          currency: profCurrency || 'BRL',
          timezone: profTimezone || 'America/Sao_Paulo',
          auto_categorization: true,
          dashboard_layout: Object.keys(initialLayout).length ? initialLayout : null,
          updated_at: now
        })
      });
    }
  }
}

/**
 * 2. Sincroniza categorias utilizadas pelo usuário sem duplicações e devolve Map(nome -> id)
 */
export async function syncUserCategories(userId, categoryNames = []) {
  const map = new Map();
  if (!userId) return map;

  const uniqueNeeded = [...new Set(
    (categoryNames || [])
      .map(c => String(c || '').trim())
      .filter(Boolean)
  )];

  // Perf: só categorias referenciadas (name=in.(...)), em lotes paralelos.
  // Antes paginava TODAS as categorias do usuário (4.275 linhas, 5 req/save).
  const chunks = [];
  for (let i = 0; i < uniqueNeeded.length; i += 80) chunks.push(uniqueNeeded.slice(i, i + 80));
  const chunkRows = await Promise.all(chunks.map(async (chunk) => {
    const quoted = chunk.map(n => `"${n.replace(/"/g, '\\"')}"`).join(',');
    const res = await supabaseRequest(
      `/categories?user_id=eq.${encodeURIComponent(userId)}&name=in.(${encodeURIComponent(quoted)})&select=id,name`
    ).catch(() => null);
    if (!res || !res.ok) return [];
    const rows = await res.json().catch(() => []);
    return Array.isArray(rows) ? rows : [];
  }));
  for (const rows of chunkRows) {
    for (const row of rows) {
      if (row.name && !map.has(row.name)) map.set(row.name, row.id);
    }
  }

  const missing = uniqueNeeded.filter(name => !map.has(name));
  if (missing.length > 0) {
    const now = new Date().toISOString();
    const payload = missing.map(name => ({
      user_id: String(userId),
      name,
      color: DEFAULT_CATEGORY_COLORS[name] || '#0C4F41',
      icon: '📌',
      is_default: true,
      category_type: 'main',
      is_ai_suggested: false,
      updated_at: now
    }));

    const postRes = await supabaseRequest('/categories', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify(payload)
    });

    if (postRes.ok) {
      const inserted = await postRes.json().catch(() => []);
      for (const row of inserted || []) {
        if (row.name && row.id) map.set(row.name, row.id);
      }
    }
  }

  return map;
}

/**
 * 2b. Seed relacional da taxonomia completa de categorias.
 * syncUserCategories só grava as categorias referenciadas pelos dados do
 * usuário; uma conta nova nascia com 3 linhas em public.categories (as das
 * regras globais) e qualquer consumidor relacional enxergava a taxonomia
 * parcial. Aqui garantimos TODAS as categorias válidas do motor para o
 * usuário. Cache em memória por instância quente (TTL 10 min, mesmo padrão
 * de ensureUserProfileAndSettings) para não repetir as consultas a cada save.
 */
const _taxonomySeedCache = new Map();
const TAXONOMY_SEED_TTL_MS = 10 * 60 * 1000;
export async function ensureFullCategoryTaxonomy(userId) {
  if (!userId) return new Map();
  const key = String(userId);
  const hit = _taxonomySeedCache.get(key);
  if (hit && Date.now() - hit.at < TAXONOMY_SEED_TTL_MS) return hit.map;
  const map = await syncUserCategories(userId, [...VALID_CATEGORIES]);
  _taxonomySeedCache.set(key, { at: Date.now(), map });
  return map;
}

const _existingStoreProvisioningCache = new Map();
const EXISTING_STORE_PROVISIONING_TTL_MS = 10 * 60 * 1000;

/**
 * 2c. Reparo de provisionamento para stores que JÁ existem.
 *
 * A taxonomia completa e a projeção de regras só eram chamadas pelo caminho
 * de PERSISTÊNCIA (POST/sync). Uma conta criada antes dessas correções podia
 * fazer login e GETs indefinidamente sem nunca disparar o seed: o GET lia a
 * store existente e só reconciliava contas/transações relacionais. O mesmo
 * valia para o perfil: contas provisionadas antes do seed de perfil ficavam
 * com userProfile em branco para sempre, embora meta.userName/Auth tivessem
 * o nome. Este reparo roda no GET de store existente, é idempotente, tem
 * cache por instância e nunca sobrescreve nome/e-mail já preenchidos.
 */
export async function ensureExistingStoreProvisioning(user, store) {
  const userId = typeof user === 'string' ? user : user?.id;
  if (!userId || !store || typeof store !== 'object') {
    return { ok: false, profileRepaired: false };
  }
  const key = String(userId);
  const hit = _existingStoreProvisioningCache.get(key);
  if (hit && Date.now() - hit < EXISTING_STORE_PROVISIONING_TTL_MS) {
    return { ok: true, skippedByCache: true, profileRepaired: false };
  }
  _existingStoreProvisioningCache.set(key, Date.now());

  let profileRepaired = false;
  const profile = store.userProfile && typeof store.userProfile === 'object'
    ? store.userProfile
    : {};
  if (!String(profile.fname || '').trim() && !String(profile.email || '').trim()) {
    const userObj = typeof user === 'object' && user !== null ? user : {};
    const fullName = String(
      store.meta?.userName ||
      userObj.user_metadata?.full_name ||
      userObj.user_metadata?.name ||
      (userObj.email ? userObj.email.split('@')[0] : '') ||
      ''
    ).replace(/\s+/g, ' ').trim();
    if (fullName || userObj.email) {
      const parts = fullName.split(' ').filter(Boolean);
      store.userProfile = {
        ...profile,
        fname: parts[0] || '',
        lname: parts.slice(1).join(' '),
        email: userObj.email || profile.email || ''
      };
      profileRepaired = true;
      await saveUserStore(key, store).catch(() => false);
    }
  }

  await Promise.all([
    ensureFullCategoryTaxonomy(key),
    syncCategorizationRules(key, Array.isArray(store.userRules) ? store.userRules : [])
  ]);
  return { ok: true, profileRepaired };
}

export function __resetExistingStoreProvisioningCacheForTests() {
  _existingStoreProvisioningCache.clear();
}

/**
 * 3. Sincroniza regras pessoais de categorização (public.categorization_rules)
 * Preserva origin (system × user) e priority de cada regra: regra global do
 * FiFlow NÃO vira regra pessoal na projeção relacional.
 */
export async function syncCategorizationRules(userId, userRules = []) {
  if (!userId) return;
  const now = new Date().toISOString();
  const cleanRules = (Array.isArray(userRules) ? userRules : [])
    .filter(r => r && r.pattern && r.cat)
    .map((r, idx) => ({
      keyword: String(r.pattern).trim(),
      category_name: String(r.cat).trim(),
      priority: r.priority != null && Number.isFinite(Number(r.priority)) ? Number(r.priority) : idx + 1,
      origin: isSystemRule(r) ? 'system' : 'user'
    }))
    .filter(r => r.keyword && r.category_name);

  let res = await supabaseRequest(
    paginatedPath(`/categorization_rules?user_id=eq.${encodeURIComponent(userId)}&select=id,keyword,category_name,priority,origin`, { order: null })
  );
  if (!res.ok) {
    // Fallback pré-migração (coluna origin ausente): lê sem origin em vez de
    // tratar tudo como vazio e duplicar as regras no insert.
    res = await supabaseRequest(
      paginatedPath(`/categorization_rules?user_id=eq.${encodeURIComponent(userId)}&select=id,keyword,category_name,priority`, { order: null })
    );
  }
  const existing = res.ok ? (await res.json() || []) : [];

  const existingByKeyword = new Map();
  const duplicateIds = [];
  for (const row of existing) {
    if (!existingByKeyword.has(row.keyword)) {
      existingByKeyword.set(row.keyword, row);
    } else {
      duplicateIds.push(row.id);
    }
  }

  const desiredKeywords = new Set(cleanRules.map(r => r.keyword));
  const toDeleteIds = [
    ...duplicateIds,
    ...existing.filter(r => !desiredKeywords.has(r.keyword)).map(r => r.id)
  ];

  if (toDeleteIds.length > 0) {
    await supabaseRequest(`/categorization_rules?id=in.(${toDeleteIds.join(',')})`, {
      method: 'DELETE'
    });
  }

  const toInsert = [];
  const patchTasks = [];
  for (const rule of cleanRules) {
    const cur = existingByKeyword.get(rule.keyword);
    if (!cur) {
      toInsert.push({
        user_id: String(userId),
        keyword: rule.keyword,
        category_name: rule.category_name,
        priority: rule.priority,
        origin: rule.origin,
        is_active: true,
        updated_at: now
      });
    } else if (cur.category_name !== rule.category_name || cur.priority !== rule.priority || (cur.origin || 'user') !== rule.origin) {
      queuePatch(patchTasks, `/categorization_rules?id=eq.${cur.id}`, {
        category_name: rule.category_name,
        priority: rule.priority,
        origin: rule.origin,
        is_active: true,
        updated_at: now
      });
    }
  }
  await runPatchPool(patchTasks);

  if (toInsert.length > 0) {
    const postRes = await supabaseRequest('/categorization_rules', {
      method: 'POST',
      body: JSON.stringify(toInsert)
    }).catch(() => null);
    if (!postRes || !postRes.ok) {
      // Fallback pré-migração: sem a coluna origin o insert inteiro falharia;
      // grava sem origin (o padrão do banco é 'user') em vez de perder a regra.
      await supabaseRequest('/categorization_rules', {
        method: 'POST',
        body: JSON.stringify(toInsert.map(({ origin, ...rest }) => rest))
      }).catch(() => {});
    }
  }
}

/**
 * 4. Sincroniza metas de poupança (public.financial_goals)
 */
export async function syncFinancialGoals(userId, savingsGoals = []) {
  if (!userId) return;
  const now = new Date().toISOString();
  const goals = (Array.isArray(savingsGoals) ? savingsGoals : []).filter(g => g && g.name);

  const res = await supabaseRequest(
    paginatedPath(`/financial_goals?user_id=eq.${encodeURIComponent(userId)}&select=id,name,description,target_amount,current_amount,is_achieved`, { order: null })
  );
  const existing = res.ok ? (await res.json() || []) : [];

  const parseGoalKey = (row) => {
    if (row.description) {
      try {
        const parsed = JSON.parse(row.description);
        if (parsed?.storeGoalId) return String(parsed.storeGoalId);
      } catch {
        // descrição legada em texto simples
      }
    }
    return `name:${row.name}`;
  };

  const existingByKey = new Map();
  const duplicateIds = [];
  for (const row of existing) {
    const key = parseGoalKey(row);
    if (!existingByKey.has(key)) existingByKey.set(key, row);
    else duplicateIds.push(row.id);
  }

  const desiredKeys = new Set();
  const toInsert = [];
  const patchTasks = [];

  for (const g of goals) {
    const key = g.id ? String(g.id) : `name:${g.name}`;
    desiredKeys.add(key);

    const targetAmount = round2(g.target);
    const currentAmount = round2(g.current);
    const isAchieved = targetAmount > 0 && currentAmount >= targetAmount;
    const descJson = JSON.stringify({
      storeGoalId: g.id || key,
      icon: g.icon || '🎯',
      color: normalizeHexColor(g.color, '#0C4F41')
    });

    const cur = existingByKey.get(key) || existingByKey.get(`name:${g.name}`);
    if (cur) {
      desiredKeys.add(parseGoalKey(cur));
      if (
        cur.name !== g.name ||
        round2(cur.target_amount) !== targetAmount ||
        round2(cur.current_amount) !== currentAmount ||
        Boolean(cur.is_achieved) !== isAchieved ||
        cur.description !== descJson
      ) {
        queuePatch(patchTasks, `/financial_goals?id=eq.${cur.id}`, {
          name: g.name,
          description: descJson,
          target_amount: targetAmount,
          current_amount: currentAmount,
          is_achieved: isAchieved,
          updated_at: now
        });
      }
    } else {
      toInsert.push({
        user_id: String(userId),
        name: g.name,
        description: descJson,
        goal_type: 'custom',
        target_amount: targetAmount,
        current_amount: currentAmount,
        priority: 'medium',
        is_achieved: isAchieved,
        updated_at: now
      });
    }
  }

  await runPatchPool(patchTasks);

  const toDeleteIds = [
    ...duplicateIds,
    ...existing.filter(row => !desiredKeys.has(parseGoalKey(row))).map(row => row.id)
  ];

  if (toDeleteIds.length > 0) {
    await supabaseRequest(`/financial_goals?id=in.(${toDeleteIds.join(',')})`, {
      method: 'DELETE'
    });
  }

  if (toInsert.length > 0) {
    await supabaseRequest('/financial_goals', {
      method: 'POST',
      body: JSON.stringify(toInsert)
    });
  }
}

/**
 * 5. Sincroniza tetos mensais de orçamento por categoria (public.budgets)
 */
export async function syncBudgets(userId, budgetsObj = {}, categoryIdByName = new Map()) {
  if (!userId || !budgetsObj || typeof budgetsObj !== 'object' || Array.isArray(budgetsObj)) return;
  const now = new Date().toISOString();
  const { month, year } = getBrazilMonthYear();

  const res = await supabaseRequest(
    paginatedPath(`/budgets?user_id=eq.${encodeURIComponent(userId)}&month=eq.${month}&year=eq.${year}&select=id,category_id,monthly_limit`, { order: null })
  );
  const existing = res.ok ? (await res.json() || []) : [];

  const existingByCatId = new Map();
  const duplicateIds = [];
  for (const row of existing) {
    if (row.category_id && !existingByCatId.has(row.category_id)) {
      existingByCatId.set(row.category_id, row);
    } else {
      duplicateIds.push(row.id);
    }
  }

  const desiredCatIds = new Set();
  const toInsert = [];
  const patchTasks = [];

  for (const [catName, rawLimit] of Object.entries(budgetsObj)) {
    const limit = round2(rawLimit);
    if (limit <= 0) continue;
    const catId = categoryIdByName.get(catName);
    if (!catId) continue;

    desiredCatIds.add(catId);
    const cur = existingByCatId.get(catId);
    if (!cur) {
      toInsert.push({
        user_id: String(userId),
        category_id: catId,
        monthly_limit: limit,
        month,
        year,
        updated_at: now
      });
    } else if (round2(cur.monthly_limit) !== limit) {
      queuePatch(patchTasks, `/budgets?id=eq.${cur.id}`, {
        monthly_limit: limit,
        updated_at: now
      });
    }
  }
  await runPatchPool(patchTasks);

  const toDeleteIds = [
    ...duplicateIds,
    ...existing.filter(row => !desiredCatIds.has(row.category_id)).map(row => row.id)
  ];

  if (toDeleteIds.length > 0) {
    await supabaseRequest(`/budgets?id=in.(${toDeleteIds.join(',')})`, {
      method: 'DELETE'
    });
  }

  if (toInsert.length > 0) {
    await supabaseRequest('/budgets', {
      method: 'POST',
      body: JSON.stringify(toInsert)
    });
  }
}

function getTodayBrazilISO() {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Sao_Paulo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).formatToParts(new Date());
    const y = parts.find(p => p.type === 'year')?.value;
    const m = parts.find(p => p.type === 'month')?.value;
    const d = parts.find(p => p.type === 'day')?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch { }
  return new Date().toISOString().slice(0, 10);
}

/**
 * Calcula o saldo atual exato de uma conta do store considerando apenas lançamentos efetivados (data <= hoje)
 */
function computeStoreAccountBalance(acc, storeTransactions = []) {
  if (typeof acc.pluggyBalance === 'number' && Number.isFinite(acc.pluggyBalance) && acc.openFinance) {
    return round2(acc.pluggyBalance);
  }
  const todayISO = getTodayBrazilISO();
  const txs = storeTransactions.filter(t => {
    if (!t || t.accountId !== acc.id || t.excludeFromBalance) return false;
    const d = String(t.date || '').slice(0, 10);
    if (t.status === 'previsto' || (d && d > todayISO)) return false;
    return true;
  });
  const initial = Number(acc.initialBalance) || 0;
  if (acc.type === 'credit') {
    const movement = txs.reduce((s, t) => s - (Number(t.amount) || 0), 0);
    return round2(initial + movement);
  }
  const movement = txs.reduce((s, t) => s + (Number(t.amount) || 0), 0);
  return round2(initial + movement);
}

/**
 * 6. Sincroniza contas bancárias e cartões (Open Finance e Manuais) em public.accounts
 */
export async function syncAccountsRelational(userId, storeAccounts = [], storeTransactions = []) {
  const dbAccountIdByStoreAccId = new Map();
  if (!userId) return dbAccountIdByStoreAccId;

  const now = new Date().toISOString();
  const validAccounts = (Array.isArray(storeAccounts) ? storeAccounts : []).filter(a => a && !a.isDemo && a.id);

  const res = await supabaseRequest(
    paginatedPath(`/accounts?user_id=eq.${encodeURIComponent(userId)}&select=id,name,type,account_type,balance,credit_limit,is_active,item_id,pluggy_account_id`, { order: null })
  );
  const existing = res.ok ? (await res.json() || []) : [];

  const existingByExtKey = new Map();
  const existingByLowerExtKey = new Map();
  for (const row of existing) {
    if (row.pluggy_account_id && !existingByExtKey.has(row.pluggy_account_id)) {
      existingByExtKey.set(row.pluggy_account_id, row);
    }
    // Fingerprints pluggyacct: são normalizados em minúsculas no guard.
    const lowerExtKey = row.pluggy_account_id ? String(row.pluggy_account_id).toLowerCase() : null;
    if (lowerExtKey && !existingByLowerExtKey.has(lowerExtKey)) {
      existingByLowerExtKey.set(lowerExtKey, row);
    }
  }

  const activeExtKeys = new Set();
  const matchedExistingIds = new Set();
  const patchTasks = [];
  // Perf: movimento por conta em 1 passada (antes filter O(N) por conta).
  const todayISO = getTodayBrazilISO();
  const movementByAccount = new Map();
  for (const t of storeTransactions || []) {
    if (!t || !t.accountId || t.excludeFromBalance) continue;
    const d = String(t.date || '').slice(0, 10);
    if (t.status === 'previsto' || (d && d > todayISO)) continue;
    movementByAccount.set(t.accountId, (movementByAccount.get(t.accountId) || 0) + (Number(t.amount) || 0));
  }
  const balanceOf = (acc) => {
    if (typeof acc.pluggyBalance === 'number' && Number.isFinite(acc.pluggyBalance) && acc.openFinance) {
      return round2(acc.pluggyBalance);
    }
    const movement = movementByAccount.get(acc.id) || 0;
    const initial = Number(acc.initialBalance) || 0;
    return round2(initial + (acc.type === 'credit' ? -movement : movement));
  };
  const toInsert = [];
  const toInsertStoreIds = [];
  const currentExtKeys = new Set(
    validAccounts.map((acc) => acc.pluggyAccountId || `local:${acc.id}`)
  );

  for (const acc of validAccounts) {
    const extKey = acc.pluggyAccountId || `local:${acc.id}`;
    activeExtKeys.add(extKey);

    const accType = acc.type === 'credit' ? 'credit' : acc.type === 'savings' ? 'savings' : 'checking';
    const dbAccountType = accType === 'credit' ? 'credit' : 'debit';
    const balance = balanceOf(acc);
    const creditLimit = round2(acc.creditLimit || 0);
    const cleanName = String(acc.name || acc.bank || 'Conta').trim();

    let cur = existingByExtKey.get(extKey);
    if (!cur && acc.pluggyAccountId && Array.isArray(acc.accountFingerprints)) {
      // Reconexão: o pluggyAccountId mudou, mas a conta do store é a mesma. Os
      // fingerprints persistidos guardam o pluggyacct anterior; reutilizar a linha
      // relacional existente (atualizando pluggy_account_id abaixo) em vez de inserir
      // uma segunda linha e desativar a antiga. Só usa o fingerprint se nenhuma outra
      // conta atual reivindica aquela chave e a linha ainda não foi casada neste sync.
      for (const fp of acc.accountFingerprints) {
        if (typeof fp !== 'string' || !fp.startsWith('pluggyacct:')) continue;
        const previousExtKey = fp.slice('pluggyacct:'.length);
        if (!previousExtKey || previousExtKey === String(extKey).toLowerCase()) continue;
        if ([...currentExtKeys].some((k) => String(k).toLowerCase() === previousExtKey)) continue;
        const candidate = existingByExtKey.get(previousExtKey) || existingByLowerExtKey.get(previousExtKey);
        if (candidate && !matchedExistingIds.has(candidate.id)) {
          cur = candidate;
          break;
        }
      }
    }
    if (cur) {
      matchedExistingIds.add(cur.id);
      dbAccountIdByStoreAccId.set(acc.id, cur.id);
      if (
        cur.name !== cleanName ||
        cur.type !== accType ||
        cur.account_type !== dbAccountType ||
        round2(cur.balance) !== balance ||
        round2(cur.credit_limit) !== creditLimit ||
        cur.is_active !== true ||
        cur.pluggy_account_id !== extKey ||
        Boolean(acc.itemId && cur.item_id !== acc.itemId)
      ) {
        queuePatch(patchTasks, `/accounts?id=eq.${cur.id}`, {
          name: cleanName,
          type: accType,
          account_type: dbAccountType,
          balance,
          credit_limit: creditLimit,
          is_active: true,
          item_id: acc.itemId || cur.item_id || null,
          pluggy_account_id: extKey,
          updated_at: now
        });
      }
    } else {
      toInsertStoreIds.push(acc.id);
      toInsert.push({
        user_id: String(userId),
        name: cleanName,
        type: accType,
        account_type: dbAccountType,
        balance,
        credit_limit: creditLimit,
        is_active: true,
        item_id: acc.itemId || null,
        pluggy_account_id: extKey,
        account_subtype: acc.openFinance
          ? (accType === 'credit' ? 'CREDIT_CARD' : accType === 'savings' ? 'SAVINGS_ACCOUNT' : 'CHECKING_ACCOUNT')
          : 'MANUAL',
        currency: 'BRL',
        updated_at: now
      });
    }
  }

  await runPatchPool(patchTasks);

  if (toInsert.length > 0) {
    const postRes = await supabaseRequest('/accounts', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify(toInsert)
    });
    if (postRes.ok) {
      const inserted = await postRes.json().catch(() => []);
      for (let i = 0; i < inserted.length; i++) {
        if (inserted[i]?.id && toInsertStoreIds[i]) {
          dbAccountIdByStoreAccId.set(toInsertStoreIds[i], inserted[i].id);
        }
      }
    }
  }

  // Desativa contas removidas pelo usuário
  const removedAccountIds = existing
    .filter(row => row.is_active !== false && row.pluggy_account_id && !activeExtKeys.has(row.pluggy_account_id) && !matchedExistingIds.has(row.id))
    .map(row => row.id);

  if (removedAccountIds.length > 0) {
    await supabaseRequest(`/accounts?id=in.(${removedAccountIds.join(',')})`, {
      method: 'PATCH',
      body: JSON.stringify({ is_active: false, updated_at: now })
    });
  }

  return dbAccountIdByStoreAccId;
}

/**
 * Carrega todas as transações relacionais do usuário (paginado)
 */
async function fetchAllUserDbTransactions(userId) {
  const all = [];
  let offset = 0;
  const limit = 1000;

  while (offset < 25000) {
    const res = await supabaseRequest(
      paginatedPath(`/transactions?user_id=eq.${encodeURIComponent(userId)}&select=id,pluggy_transaction_id,account_id,category_id,amount,description,transaction_date,is_transfer,is_investment`, { limit, offset })
    );
    if (!res.ok) break;
    const rows = await res.json();
    if (!Array.isArray(rows) || rows.length === 0) break;
    all.push(...rows);
    if (rows.length < limit) break;
    offset += limit;
  }

  return all;
}

/**
 * Página de lançamentos direto da projeção relacional (Fase A):
 * LIMIT/OFFSET e count exato NO BANCO (PostgREST), ordem determinística
 * por data desc + chave externa. Devolve só as chaves da página e o
 * total; quem chama valida contra a store e cai no legado se divergir.
 * Retorna null em qualquer erro (fallback do chamador).
 */
export async function fetchRelationalTransactionsPage(userId, { limit = 500, offset = 0 } = {}) {
  if (!userId) return null;
  const safeLimit = Math.min(1000, Math.max(1, Math.trunc(Number(limit) || 500)));
  const safeOffset = Math.max(0, Math.trunc(Number(offset) || 0));
  try {
    const res = await supabaseRequest(
      `/transactions?user_id=eq.${encodeURIComponent(userId)}&select=id,pluggy_transaction_id,transaction_date&order=transaction_date.desc,pluggy_transaction_id.asc&limit=${safeLimit}&offset=${safeOffset}`,
      { headers: { Prefer: 'count=exact' } }
    );
    if (!res || !res.ok) return null;
    const rows = await res.json().catch(() => null);
    if (!Array.isArray(rows)) return null;
    const range = String(res.headers?.get?.('content-range') || '');
    const total = Number(range.split('/')[1]);
    if (!Number.isFinite(total)) return null;
    return { rows, total };
  } catch {
    return null;
  }
}

async function fetchUserDbTransactionsByExtKeys(userId, extKeys = []) {
  const keys = [...new Set((extKeys || []).filter(Boolean))];
  if (!userId || keys.length === 0) return [];
  const chunks = [];
  for (let i = 0; i < keys.length; i += 80) {
    chunks.push(keys.slice(i, i + 80));
  }
  const results = await Promise.all(
    chunks.map(async (chunk) => {
      const quoted = chunk.map(k => `"${String(k).replace(/"/g, '\\"')}"`).join(',');
      const res = await supabaseRequest(
        `/transactions?user_id=eq.${encodeURIComponent(userId)}&pluggy_transaction_id=in.(${encodeURIComponent(quoted)})&select=id,pluggy_transaction_id,account_id,category_id,amount,description,transaction_date,is_transfer,is_investment&limit=500`
      );
      if (!res.ok) return [];
      const rows = await res.json().catch(() => []);
      return Array.isArray(rows) ? rows : [];
    })
  );
  return results.flat();
}

/**
 * Constrói o payload relacional compatível com as CHECK constraints de public.transactions
 */
function buildDbTransactionPayload(userId, tx, isCard, dbAccountId, categoryId, extKey, now) {
  const amount = round2(tx.amount);
  const isYield = !tx.structuralNature && (tx.cat === 'Rendimento Financeiro' || tx.cat === 'Dividendos');
  const isTransfer = !isYield && Boolean(tx.isTransfer);
  const isInvestment = !isYield && Boolean(tx.isInvestment);
  const excluded = !isYield && Boolean(tx.excludedFromAnalytics);
  const cleanDate = String(tx.date || '').slice(0, 10) || now.slice(0, 10);
  const isPrevisto = tx.status === 'previsto' || cleanDate > getTodayBrazilISO();

  let dbTxType = amount >= 0 ? 'income' : 'expense';
  if (isTransfer) {
    dbTxType = tx.cat === 'Pagamento de Fatura' ? 'payment' : 'transfer';
  } else if (isCard) {
    dbTxType = amount >= 0 ? 'purchase' : 'payment';
  }

  const dbType = isYield
    ? 'income'
    : (isCard
        ? (amount >= 0 ? 'expense' : 'income')
        : (amount >= 0 ? 'income' : 'expense'));

  const affectsIncome = !isPrevisto && !excluded && !isTransfer && !isInvestment && (isYield || (isCard ? amount < 0 : amount > 0));
  const affectsExpenses = !isPrevisto && !excluded && !isTransfer && !isInvestment && !isYield && (isCard ? amount > 0 : amount < 0);

  const credit = dbType === 'income' ? Math.abs(amount) : 0;
  const debit = dbType === 'expense' ? Math.abs(amount) : 0;
  const cleanMerchant = tx.cleanMerchantName || (cleanBankDescription(tx.description || tx.cat).cleanName);
  const taxScope = ['personal', 'business', 'deductible_irpf'].includes(tx.taxScope) ? tx.taxScope : 'personal';
  const isInternalTransfer = Boolean(tx.isInternalTransfer || isTransfer);

  return {
    user_id: String(userId),
    account_id: dbAccountId || null,
    category_id: categoryId || null,
    amount,
    credit,
    debit,
    description: String(tx.description || '').slice(0, 500),
    transaction_date: cleanDate,
    type: dbType,
    transaction_type: dbTxType,
    is_transfer: isTransfer,
    is_investment: isInvestment,
    affects_income: affectsIncome,
    affects_expenses: affectsExpenses,
    clean_merchant_name: cleanMerchant,
    tax_scope: taxScope,
    is_internal_transfer: isInternalTransfer,
    pluggy_transaction_id: extKey,
    // Missão Malvo (28/12/2026): identidade genérica de provedor na
    // projeção relacional. external_id espelha a chave externa canônica;
    // dedup_hash é o fallback determinístico da missão
    // (conta + data + valor + descrição normalizada + tipo) e sustenta o
    // índice único parcial (user_id, external_id) anti-duplicidade.
    external_id: extKey || null,
    data_source: tx.openFinance ? 'open_finance' : (String(tx.operationType || '').toUpperCase().includes('IMPORT') || tx.importedFrom ? 'import' : 'manual'),
    dedup_hash: createHash('sha256')
      .update([String(dbAccountId || ''), cleanDate, String(amount), String(tx.description || '').trim().toLowerCase().replace(/\s+/g, ' '), dbType].join('|'))
      .digest('hex'),
    operation_type: tx.operationType || (tx.openFinance ? 'OPEN_FINANCE' : 'MANUAL_OR_IMPORT'),
    updated_at: now
  };
}

/**
 * 7. Sincroniza lançamentos (Open Finance, OFX/CSV e Manuais) em public.transactions
 */
export async function syncRelationalTransactions(
  userId,
  storeAccounts = [],
  storeTransactions = [],
  dbAccountIdByStoreAccId = new Map(),
  categoryIdByName = new Map(),
  options = {}
) {
  const deltaOnly = Boolean(options?.deltaOnly);
  const dbTxIdByExtKey = new Map();
  if (!userId) return { insertedCount: 0, updatedCount: 0, deletedCount: 0, dbTxIdByExtKey };

  const now = new Date().toISOString();
  const cardAccIds = new Set(
    (storeAccounts || []).filter(a => a && a.type === 'credit').map(a => a.id)
  );

  const validTxs = (Array.isArray(storeTransactions) ? storeTransactions : []).filter(
    // Soft-deletado sai do espelho relacional; permanece no store JSON p/ undo.
    t => t && !t.isDemo && !t.deletedAt && (t.id || t.pluggyTransactionId || t.hash)
  );
  if (deltaOnly && validTxs.length === 0) {
    return { insertedCount: 0, updatedCount: 0, deletedCount: 0, dbTxIdByExtKey };
  }

  const targetExtKeys = deltaOnly
    ? validTxs.map(tx => tx.pluggyTransactionId || `local:${tx.id || tx.hash}`)
    : [];
  const existingRows = deltaOnly
    ? await fetchUserDbTransactionsByExtKeys(userId, targetExtKeys)
    : await fetchAllUserDbTransactions(userId);
  const existingByExtKey = new Map();
  const duplicateDbIds = [];

  for (const row of existingRows) {
    if (row.pluggy_transaction_id) {
      if (!existingByExtKey.has(row.pluggy_transaction_id)) {
        existingByExtKey.set(row.pluggy_transaction_id, row);
        dbTxIdByExtKey.set(row.pluggy_transaction_id, row.id);
      } else {
        duplicateDbIds.push(row.id);
      }
    } else {
      duplicateDbIds.push(row.id);
    }
  }

  const desiredExtKeys = new Set();
  const toInsert = [];
  const categoryBulkGroups = new Map();
  const individualPatches = [];

  for (const tx of validTxs) {
    const extKey = tx.pluggyTransactionId || `local:${tx.id || tx.hash}`;
    if (desiredExtKeys.has(extKey)) continue;
    desiredExtKeys.add(extKey);

    const isCard = cardAccIds.has(tx.accountId);
    const dbAccountId = dbAccountIdByStoreAccId.get(tx.accountId) || null;
    const categoryId = tx.cat ? (categoryIdByName.get(tx.cat) || null) : null;
    const payload = buildDbTransactionPayload(userId, tx, isCard, dbAccountId, categoryId, extKey, now);

    const cur = existingByExtKey.get(extKey);
    if (!cur) {
      toInsert.push(payload);
    } else {
      const sameCoreFields =
        round2(cur.amount) === payload.amount &&
        (cur.description || '') === payload.description &&
        String(cur.transaction_date || '').slice(0, 10) === payload.transaction_date &&
        (cur.account_id || null) === payload.account_id;

      const changedCatOrFlags =
        (cur.category_id || null) !== payload.category_id ||
        Boolean(cur.is_transfer) !== payload.is_transfer ||
        Boolean(cur.is_investment) !== payload.is_investment;

      if (!sameCoreFields) {
        individualPatches.push({ id: cur.id, payload });
      } else if (changedCatOrFlags) {
        const groupKey = `${payload.category_id || 0}|${payload.is_transfer}|${payload.is_investment}|${payload.affects_income}|${payload.affects_expenses}|${payload.transaction_type}`;
        if (!categoryBulkGroups.has(groupKey)) {
          categoryBulkGroups.set(groupKey, {
            ids: [],
            patch: {
              category_id: payload.category_id,
              is_transfer: payload.is_transfer,
              is_investment: payload.is_investment,
              affects_income: payload.affects_income,
              affects_expenses: payload.affects_expenses,
              transaction_type: payload.transaction_type,
              updated_at: now
            }
          });
        }
        categoryBulkGroups.get(groupKey).ids.push(cur.id);
      }
    }
  }

  // Deletar lançamentos removidos pelo usuário ou duplicatas antigas sem chave (ignorado no modo deltaOnly)
  const toDeleteIds = deltaOnly
    ? []
    : [
        ...duplicateDbIds,
        ...existingRows
          .filter(r => r.pluggy_transaction_id && !desiredExtKeys.has(r.pluggy_transaction_id))
          .map(r => r.id)
      ];

  for (let i = 0; i < toDeleteIds.length; i += 200) {
    const chunk = toDeleteIds.slice(i, i + 200);
    await supabaseRequest(`/synced_transactions?local_transaction_id=in.(${chunk.join(',')})`, { method: 'DELETE' });
    await supabaseRequest(`/transactions?id=in.(${chunk.join(',')})`, { method: 'DELETE' });
  }

  // Inserir novos lançamentos em lotes de 200
  for (let i = 0; i < toInsert.length; i += 200) {
    const chunk = toInsert.slice(i, i + 200);
    let postRes = await supabaseRequest('/transactions', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify(chunk)
    });
    if (!postRes.ok) {
      // Fallback gracioso: remove colunas complementares caso a migration ainda não tenha sido executada
      const fallbackChunk = chunk.map(row => {
        const copy = { ...row };
        delete copy.clean_merchant_name;
        delete copy.tax_scope;
        delete copy.is_internal_transfer;
        return copy;
      });
      postRes = await supabaseRequest('/transactions', {
        method: 'POST',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify(fallbackChunk)
      });
    }
    if (postRes.ok) {
      const inserted = await postRes.json().catch(() => []);
      for (const row of inserted || []) {
        if (row.pluggy_transaction_id && row.id) {
          dbTxIdByExtKey.set(row.pluggy_transaction_id, row.id);
        }
      }
    } else {
      console.warn('[DB Persistence] Aviso ao inserir lote de transactions:', postRes.status, await postRes.text().catch(() => ''));
    }
  }

  // Atualizar recategorizações em lote (O(1) por grupo de categoria)
  let updatedCount = 0;
  for (const group of categoryBulkGroups.values()) {
    for (let i = 0; i < group.ids.length; i += 200) {
      const idChunk = group.ids.slice(i, i + 200);
      const patchRes = await supabaseRequest(`/transactions?id=in.(${idChunk.join(',')})`, {
        method: 'PATCH',
        body: JSON.stringify(group.patch)
      });
      if (patchRes.ok) updatedCount += idChunk.length;
    }
  }

  // Atualizar edições individuais de descrição/valor/data em lotes paralelos de 10
  for (let i = 0; i < individualPatches.length; i += 10) {
    const batch = individualPatches.slice(i, i + 10);
    const results = await Promise.all(
      batch.map((item) =>
        supabaseRequest(`/transactions?id=eq.${item.id}`, {
          method: 'PATCH',
          body: JSON.stringify(item.payload)
        })
      )
    );
    for (const patchRes of results) {
      if (patchRes?.ok) updatedCount++;
    }
  }

  return {
    insertedCount: toInsert.length,
    updatedCount,
    deletedCount: toDeleteIds.length,
    dbTxIdByExtKey
  };
}

/**
 * 8. Registra trilha de auditoria Open Finance em public.synced_transactions
 */
export async function syncOpenFinanceAuditTransactions(
  userId,
  connIdByItemId = new Map(),
  storeAccounts = [],
  storeTransactions = [],
  dbTxIdByExtKey = new Map()
) {
  if (!userId) return;
  const ofTxs = (storeTransactions || []).filter(t => t && t.openFinance && t.pluggyTransactionId);
  if (ofTxs.length === 0) return;

  const existingSet = new Set();
  let offset = 0;
  while (offset < 25000) {
    const res = await supabaseRequest(
      paginatedPath(`/synced_transactions?user_id=eq.${encodeURIComponent(userId)}&select=external_transaction_id`, { limit: 1000, offset })
    );
    if (!res.ok) break;
    const rows = await res.json();
    if (!Array.isArray(rows) || rows.length === 0) break;
    for (const r of rows) {
      if (r.external_transaction_id) existingSet.add(r.external_transaction_id);
    }
    if (rows.length < 1000) break;
    offset += 1000;
  }

  const accById = new Map((storeAccounts || []).map(a => [a.id, a]));
  const now = new Date().toISOString();
  const toInsert = [];

  for (const tx of ofTxs) {
    const extId = tx.pluggyTransactionId;
    if (!extId || existingSet.has(extId)) continue;
    existingSet.add(extId);

    const acc = accById.get(tx.accountId);
    const isCard = acc?.type === 'credit';
    const bankConnId = acc?.itemId ? (connIdByItemId.get(acc.itemId) || null) : null;
    const localTxId = dbTxIdByExtKey.get(extId) || null;

    let txType = tx.amount >= 0 ? 'income' : 'expense';
    if (tx.isTransfer) txType = tx.cat === 'Pagamento de Fatura' ? 'payment' : 'transfer';
    else if (isCard) txType = tx.amount >= 0 ? 'purchase' : 'payment';

    toInsert.push({
      user_id: String(userId),
      bank_connection_id: bankConnId,
      external_transaction_id: extId,
      local_transaction_id: localTxId,
      amount: round2(tx.amount),
      description: String(tx.description || '').slice(0, 500),
      transaction_date: String(tx.date || '').slice(0, 10) || now.slice(0, 10),
      transaction_type: txType,
      merchant_category: tx.cat || 'Outros',
      sync_status: 'imported',
      updated_at: now,
      // Fase 3 (dual-write): só transações novas do sync carregam as
      // dimensões; histórico sem flowNature grava NULL — sem backfill.
      ...(tx.flowNature ? {
        flow_nature: tx.flowNature,
        context_tags: Array.isArray(tx.contextTags) ? tx.contextTags : [],
        merchant_norm: tx.merchantNorm || null,
        classification_source: tx.classificationProvenance?.source || null,
        classification_rule_id: tx.classificationProvenance?.rule_id || null,
        classification_model_version: tx.classificationProvenance?.model_version || null,
        classification_confidence: tx.classificationProvenance?.confidence ?? null,
        classification_reason: tx.classificationProvenance?.reason || null,
        possible_duplicate: Boolean(tx.possibleDuplicate)
      } : {})
    });
  }

  for (let i = 0; i < toInsert.length; i += 200) {
    const chunk = toInsert.slice(i, i + 200);
    await supabaseRequest('/synced_transactions', {
      method: 'POST',
      body: JSON.stringify(chunk)
    });
  }
}

/**
 * Orquestrador completo: persiste o store JSON em fiflow_stores E sincroniza todas as tabelas relacionais no Supabase
 */
export async function persistFullUserDataToSupabase(user, store, options = {}) {
  const userId = typeof user === 'string' ? user : user?.id;
  if (!userId || !store || typeof store !== 'object') {
    return { ok: false, error: 'Parâmetros de persistência inválidos' };
  }

  const userObj = typeof user === 'object' && user !== null ? user : { id: userId };

  // Coletar todas as categorias referenciadas pelo usuário
  const referencedCategories = [
    ...(store.transactions || []).map(t => t?.cat),
    ...Object.keys(store.budgets || {}),
    ...(store.userRules || []).map(r => r?.cat)
  ].filter(Boolean);

  // 1. Perfil, preferências e snapshot principal em paralelo inicial.
  // Versionamento otimista: quando o chamador informa a versão base, um
  // conflito aborta a persistência inteira com código próprio (409).
  let storeSaved;
  try {
    const [, categoryIdByName, taxonomyIdByName, saved] = await Promise.all([
      ensureUserProfileAndSettings(userObj, store),
      syncUserCategories(userId, referencedCategories),
      ensureFullCategoryTaxonomy(userId),
      saveUserStore(userId, store, { expectedVersion: options.expectedStoreVersion ?? null })
    ]);
    storeSaved = saved;
    // Taxonomia completa como base; categorias referenciadas (incl. customizadas
    // fora da taxonomia) têm precedência no mapa final.
    var categoryMap = new Map([...(taxonomyIdByName || []), ...(categoryIdByName || [])]);
  } catch (err) {
    if (err?.code === 'STORE_VERSION_CONFLICT') {
      return { ok: false, error: 'STORE_VERSION_CONFLICT', code: 'STORE_VERSION_CONFLICT' };
    }
    throw err;
  }
  const categoryIdByName = categoryMap;

  // 2. Sincronizar contas, metas, regras e orçamentos em paralelo
  // (seção inalterada desde o último save desta instância é pulada)
  const [dbAccountIdByStoreAccId] = await Promise.all([
    syncAccountsRelational(userId, store.accounts || [], store.transactions || []),
    sectionUnchanged(userId, 'goals', store.savingsGoals || []) ? Promise.resolve() : syncFinancialGoals(userId, store.savingsGoals || []),
    sectionUnchanged(userId, 'rules', store.userRules || []) ? Promise.resolve() : syncCategorizationRules(userId, store.userRules || []),
    sectionUnchanged(userId, 'budgets', store.budgets || {}) ? Promise.resolve() : syncBudgets(userId, store.budgets || {}, categoryIdByName)
  ]);

  // 3. Lançamentos relacionais: se transações+contas+categorias não
  // mudaram, pula fetchAll (1.789 linhas) + comparação inteira.
  const txSection = {
    tx: (store.transactions || []).map(t => [t?.id, t?.pluggyTransactionId, t?.amount, t?.cat, t?.date, t?.description, t?.deletedAt || '']),
    acc: (store.accounts || []).map(a => a?.id)
  };
  const txSyncResult = sectionUnchanged(userId, 'transactions', txSection)
    ? { insertedCount: 0, updatedCount: 0, deletedCount: 0, dbTxIdByExtKey: new Map(), skippedUnchanged: true }
    : await syncRelationalTransactions(
      userId,
      store.accounts || [],
      store.transactions || [],
      dbAccountIdByStoreAccId,
      categoryIdByName
    );

  // 4. Se houver mapa de conexões Open Finance, registrar auditoria em synced_transactions
  if (options.connIdByItemId) {
    await syncOpenFinanceAuditTransactions(
      userId,
      options.connIdByItemId,
      store.accounts || [],
      store.transactions || [],
      txSyncResult.dbTxIdByExtKey
    );
  }

  // 5. Sincronizar entidades OaaS (Cofre de Economia, Raio-X Snapshots, Insights Proativos, Contas Recorrentes)
  await Promise.all([
    sectionUnchanged(userId, 'vault', store.savingsVault || []) ? Promise.resolve() : syncSavingsVault(userId, store.savingsVault || []),
    sectionUnchanged(userId, 'xray', store.financialXraySnapshots || []) ? Promise.resolve() : syncFinancialXraySnapshots(userId, store.financialXraySnapshots || []),
    sectionUnchanged(userId, 'insights', store.proactiveInsights || []) ? Promise.resolve() : syncProactiveInsights(userId, store.proactiveInsights || []),
    sectionUnchanged(userId, 'recurring', store.recurringBills || []) ? Promise.resolve() : syncRecurringBills(userId, store.recurringBills || []),
    reconcileInternalTransfersRpc(userId)
  ]);

  // Fonte de verdade declarada: fiflow_stores (JSON). Relacional é projeção
  // reconciliável; ok só é true se verdade E projeção gravaram.
  const projectionOk = !txSyncResult || txSyncResult.error == null;
  return {
    ok: Boolean(storeSaved && projectionOk),
    storeSaved: Boolean(storeSaved),
    projectionOk,
    sourceOfTruth: 'fiflow_stores',
    accountsCount: (store.accounts || []).length,
    transactionsCount: (store.transactions || []).length,
    txSyncResult
  };
}

/**
 * Persistência Fast-Path para sincronizações incrementais de Open Finance:
 * grava imediatamente fiflow_stores + accounts + (quando há novas transações) transactions,
 * sem bloquear a resposta com varreduras OaaS secundárias.
 */
export async function persistFastOpenFinanceDeltaToSupabase(user, store, options = {}) {
  const userId = typeof user === 'string' ? user : user?.id;
  if (!userId || !store || typeof store !== 'object') {
    return { ok: false, error: 'Parâmetros de persistência inválidos' };
  }

  const touchedTransactions = Array.isArray(options.touchedTransactions) ? options.touchedTransactions : [];
  const hasNewTransactions = Number(options.newTransactionsCount) > 0 || touchedTransactions.length > 0;
  const referencedCategories = hasNewTransactions
    ? [...new Set((touchedTransactions.length > 0 ? touchedTransactions : (store.transactions || []).slice(0, 120)).map(t => t?.cat).filter(Boolean))]
    : [];

  const [storeSaved, dbAccountIdByStoreAccId, referencedMap, taxonomyMap] = await Promise.all([
    // Versionamento otimista opt-in: quem informa expectedStoreVersion
    // (pipeline de ingestão) exige a versão base; divergência lança
    // STORE_VERSION_CONFLICT em vez de sobrescrever a store de outro sync.
    saveUserStore(userId, store, { expectedVersion: options.expectedStoreVersion ?? null }),
    syncAccountsRelational(userId, store.accounts || [], store.transactions || []),
    referencedCategories.length > 0 ? syncUserCategories(userId, referencedCategories) : Promise.resolve(new Map()),
    ensureFullCategoryTaxonomy(userId)
  ]);
  const categoryIdByName = new Map([...(taxonomyMap || []), ...(referencedMap || [])]);

  let txSyncResult = null;
  if (hasNewTransactions) {
    const txsToSync = touchedTransactions.length > 0 ? touchedTransactions : (store.transactions || []);
    txSyncResult = await syncRelationalTransactions(
      userId,
      store.accounts || [],
      txsToSync,
      dbAccountIdByStoreAccId,
      categoryIdByName,
      { deltaOnly: touchedTransactions.length > 0 }
    );
  }

  const projectionOk = !txSyncResult || txSyncResult.error == null;
  return {
    ok: Boolean(storeSaved && projectionOk),
    storeSaved: Boolean(storeSaved),
    projectionOk,
    sourceOfTruth: 'fiflow_stores',
    fastPath: true,
    accountsCount: (store.accounts || []).length,
    transactionsCount: (store.transactions || []).length,
    txSyncResult
  };
}

/**
 * Chaves de identidade de um lançamento na store (mesma precedência usada
 * no merge dos syncs): id próprio, id canônico do motor, id do provedor e
 * hash de conteúdo.
 */
export function storeTxIdentityKeys(tx) {
  if (!tx || typeof tx !== 'object') return [];
  return [tx.id, tx.canonicalId, tx.pluggyTransactionId, tx.hash]
    .filter((v) => v != null && String(v) !== '')
    .map((v) => String(v));
}

function cloneJson(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

/**
 * Reaplica o delta de UM sync (contas tocadas + lançamentos tocados) sobre
 * uma store recém-lida do banco, preservando todo o resto da store fresca —
 * inclusive lançamentos de OUTROS provedores/bancos gravados por um sync
 * concorrente e categorias manuais mais recentes. É a peça que permite
 * retry seguro após STORE_VERSION_CONFLICT sem reexecutar o provedor:
 * o merge pesado já aconteceu; aqui só transplantamos o delta.
 *
 * options: { accountIds: string[], touchedTransactions: object[] }
 */
export function mergeStoreDeltaIntoFreshStore(freshStore, deltaStore, options = {}) {
  const merged = cloneJson(freshStore) || {};
  merged.accounts = Array.isArray(merged.accounts) ? merged.accounts : [];
  merged.transactions = Array.isArray(merged.transactions) ? merged.transactions : [];
  const delta = deltaStore && typeof deltaStore === 'object' ? deltaStore : {};

  // Contas do sync (upsert por id; sem accountIds, considera as contas que
  // aparecem nos lançamentos tocados).
  const touched = Array.isArray(options.touchedTransactions) ? options.touchedTransactions : [];
  const accountIds = new Set((options.accountIds || []).map((v) => String(v)));
  if (accountIds.size === 0) {
    for (const tx of touched) {
      if (tx?.accountId) accountIds.add(String(tx.accountId));
    }
  }
  const accIdxById = new Map(merged.accounts.map((a, i) => [String(a?.id), i]));
  for (const acc of Array.isArray(delta.accounts) ? delta.accounts : []) {
    if (!acc?.id || !accountIds.has(String(acc.id))) continue;
    const copy = cloneJson(acc);
    const idx = accIdxById.get(String(acc.id));
    if (idx != null) merged.accounts[idx] = copy;
    else {
      accIdxById.set(String(acc.id), merged.accounts.length);
      merged.accounts.push(copy);
    }
  }

  // Lançamentos tocados (upsert pela primeira chave de identidade que
  // casar). Categoria manual da store FRESCA vence o delta defasado: se o
  // lançamento fresco está marcado como editado pelo usuário e o delta
  // traz outra categoria, os campos de categoria do fresco são mantidos —
  // mesma preservação que o merge do sync faz contra a store base.
  const txIdxByKey = new Map();
  merged.transactions.forEach((t, i) => {
    for (const k of storeTxIdentityKeys(t)) {
      if (!txIdxByKey.has(k)) txIdxByKey.set(k, i);
    }
  });
  for (const tx of touched) {
    if (!tx || typeof tx !== 'object') continue;
    let idx = null;
    for (const k of storeTxIdentityKeys(tx)) {
      if (txIdxByKey.has(k)) { idx = txIdxByKey.get(k); break; }
    }
    const copy = cloneJson(tx);
    if (idx == null) {
      const newIdx = merged.transactions.length;
      merged.transactions.push(copy);
      for (const k of storeTxIdentityKeys(copy)) txIdxByKey.set(k, newIdx);
      continue;
    }
    const freshTx = merged.transactions[idx];
    if (freshTx?.userEditedCat && copy.cat !== freshTx.cat) {
      copy.cat = freshTx.cat;
      copy.categorySource = freshTx.categorySource || 'manual';
      copy.categoryLayer = freshTx.categoryLayer || freshTx.categorySource || 'manual';
      copy.categoryConfidence = freshTx.categoryConfidence ?? 1;
      copy.categoryJustification = freshTx.categoryJustification || copy.categoryJustification;
      copy.needsIdentification = false;
      copy.isTransfer = Boolean(freshTx.isTransfer);
      copy.isInvestment = Boolean(freshTx.isInvestment);
      copy.userEditedCat = true;
      if (freshTx.structuralNature) copy.structuralNature = freshTx.structuralNature;
    }
    merged.transactions[idx] = copy;
    for (const k of storeTxIdentityKeys(copy)) {
      if (!txIdxByKey.has(k)) txIdxByKey.set(k, idx);
    }
  }

  merged.transactions.sort((a, b) => String(b?.date || '').localeCompare(String(a?.date || '')));
  merged.meta = {
    ...(merged.meta || {}),
    lastSyncedAt: delta.meta?.lastSyncedAt || merged.meta?.lastSyncedAt || new Date().toISOString()
  };
  return merged;
}

/**
 * Persiste a store de um sync Open Finance com proteção contra corrida
 * entre syncs simultâneos do mesmo usuário (incidente de 28/12/2026:
 * syncs concorrentes carregavam a mesma store_version e o save sem
 * versão de um sobrescrevia o merge do outro — o Santander sumiu da
 * store enquanto RAW/relacional ficaram íntegros).
 *
 * Estratégia: salvamento VERSIONADO com a versão lida no início do sync
 * (store.meta.storeVersion, gravada por getUserStore). Em
 * STORE_VERSION_CONFLICT, relê a store fresca (force), reaplica só o
 * delta deste sync (mergeStoreDeltaIntoFreshStore) e tenta de novo —
 * até maxAttempts. Sem versão conhecida (store legada/nova), mantém o
 * comportamento anterior (save sem versão) uma única vez.
 *
 * params: { user, store, options, persist, reloadStore, maxAttempts }
 * - persist: persistFastOpenFinanceDeltaToSupabase ou
 *   persistFullUserDataToSupabase (ambos aceitam options.expectedStoreVersion).
 * - reloadStore: (userId) => Promise<store fresca com meta.storeVersion>.
 * Retorna o resultado da persistência + { store, attempts, conflictRetries }.
 */
export async function persistOpenFinanceStoreWithRetry(params = {}) {
  const { user, store, options = {}, persist, reloadStore } = params;
  const maxAttempts = Math.max(1, Number(params.maxAttempts) || 3);
  const userId = typeof user === 'string' ? user : user?.id;
  if (!userId || !store || typeof store !== 'object' || typeof persist !== 'function') {
    return { ok: false, error: 'Parâmetros de persistência inválidos', store };
  }

  let current = store;
  let baseVersion = Number(current?.meta?.storeVersion);
  if (!Number.isFinite(baseVersion)) {
    const result = await persist(user, current, { ...options });
    return { ...(result || {}), store: current, attempts: 1, conflictRetries: 0 };
  }

  const isConflict = (err, result) =>
    err?.code === 'STORE_VERSION_CONFLICT' || result?.code === 'STORE_VERSION_CONFLICT';

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let result = null;
    let thrown = null;
    try {
      result = await persist(user, current, { ...options, expectedStoreVersion: baseVersion });
    } catch (err) {
      thrown = err;
    }
    if (!isConflict(thrown, result)) {
      if (thrown) throw thrown;
      // Save versionado confirmado: a store em memória avança a versão.
      current.meta = { ...(current.meta || {}), storeVersion: baseVersion + 1 };
      return { ...(result || {}), store: current, attempts: attempt, conflictRetries: attempt - 1 };
    }
    if (attempt === maxAttempts || typeof reloadStore !== 'function') break;
    const fresh = await reloadStore(userId);
    const freshVersion = Number(fresh?.meta?.storeVersion);
    if (!fresh || !Number.isFinite(freshVersion)) break;
    current = mergeStoreDeltaIntoFreshStore(fresh, current, options);
    baseVersion = freshVersion;
  }

  const conflict = new Error('STORE_VERSION_CONFLICT');
  conflict.code = 'STORE_VERSION_CONFLICT';
  throw conflict;
}

/**
 * 9. Sincroniza Cofre de Economia (public.savings_vault)
 */
export async function syncSavingsVault(userId, savingsVault = []) {
  if (!userId) return;
  const now = new Date().toISOString();
  const items = Array.isArray(savingsVault) ? savingsVault : [];
  // Só sincroniza economia com confirmação explícita do usuário (procedência
  // gravada pelo servidor). Registros antigos sem a marca ficam preservados
  // no store, mas não são somados nem replicados para a tabela.
  const confirmed = items.filter(it => {
    const details = it?.resolution_details || it?.resolutionDetails || {};
    return it?.status !== 'reverted' && details.provenance === 'explicit_user_confirmation_v1';
  });
  if (confirmed.length === 0) return;

  try {
    // Idempotente: não reinsere registro já presente na tabela (antes cada
    // persistência inseria duplicatas, com valores zerados por ler campos
    // camelCase de itens gravados em snake_case).
    const existingRes = await supabaseRequest(
      `/savings_vault?user_id=eq.${encodeURIComponent(userId)}&select=resolution_details&limit=1000`
    );
    if (!existingRes.ok) return;
    const existingRows = await existingRes.json();
    const existingIds = new Set((Array.isArray(existingRows) ? existingRows : [])
      .map(r => r?.resolution_details?.vault_entry_id)
      .filter(Boolean));

    const toInsert = confirmed
      .filter(it => {
        const entryId = (it.resolution_details || it.resolutionDetails || {}).vault_entry_id || it.id;
        return entryId && !existingIds.has(entryId);
      })
      .map(it => {
        const details = it.resolution_details || it.resolutionDetails || {};
        const monthly = Number(it.monthly_amount ?? it.monthlyAmount ?? it.amount) || 0;
        return {
          user_id: String(userId),
          source_transaction_id: it.source_transaction_id ?? it.sourceTransactionId ?? null,
          title: String(it.title || 'Economia FiFlow').slice(0, 200),
          category_name: it.category_name || it.categoryName || it.cat || 'Geral',
          monthly_amount: round2(monthly),
          annualized_amount: round2(it.annualized_amount ?? it.annualizedAmount ?? (monthly * 12)),
          action_type: it.action_type || it.actionType || 'subscription_cancel',
          status: it.status || 'confirmed',
          resolution_details: { ...details, vault_entry_id: details.vault_entry_id || it.id },
          confirmed_at: it.confirmed_at || it.confirmedAt || now,
          updated_at: now
        };
      });
    if (toInsert.length === 0) return;

    await supabaseRequest('/savings_vault', {
      method: 'POST',
      body: JSON.stringify(toInsert)
    });
  } catch (err) {
    console.warn('[DB Persistence] Aviso ao persistir savings_vault:', err.message);
  }
}

/**
 * 10. Sincroniza Snapshots de Raio-X de Vazamentos (public.financial_xray_snapshots)
 */
export async function syncFinancialXraySnapshots(userId, snapshots = []) {
  if (!userId) return;
  const items = Array.isArray(snapshots) ? snapshots : [];
  if (items.length === 0) return;

  const toInsert = items.slice(-5).map(s => ({
    user_id: String(userId),
    fees_quarterly: round2(s.feesQuarterly || s.fees_quarterly || 0),
    subscriptions_annualized: round2(s.subscriptionsAnnualized || s.subscriptions_annualized || 0),
    micro_quarterly: round2(s.microQuarterly || s.micro_quarterly || 0),
    total_annual_savings: round2(s.totalAnnualSavings || s.total_annual_savings || 0),
    idle_cash: round2(s.idleCash || s.idle_cash || 0),
    idle_cash_monthly_loss: round2(s.idleCashMonthlyLoss || s.idle_cash_monthly_loss || 0),
    actions_payload: s.actionsPayload || s.actions_payload || [],
    created_at: s.createdAt || s.created_at || new Date().toISOString()
  }));

  try {
    await supabaseRequest('/financial_xray_snapshots', {
      method: 'POST',
      body: JSON.stringify(toInsert)
    });
  } catch (err) {
    console.warn('[DB Persistence] Aviso ao persistir financial_xray_snapshots:', err.message);
  }
}

/**
 * 11. Sincroniza Caixa de Aprovações e Insights Proativos (public.proactive_insights)
 */
export async function syncProactiveInsights(userId, insights = []) {
  if (!userId) return;
  const now = new Date().toISOString();
  const items = Array.isArray(insights) ? insights : [];
  if (items.length === 0) return;

  const toInsert = items.map(ins => ({
    user_id: String(userId),
    type: String(ins.type || 'alert'),
    priority: ins.priority || 'medium',
    title: String(ins.title || '').slice(0, 300),
    description: String(ins.description || '').slice(0, 1000),
    impact_amount: round2(ins.impact_amount || ins.impactAmount || 0),
    impact_period: ins.impact_period || ins.impactPeriod || 'monthly',
    action_label: ins.action_label || ins.actionLabel || null,
    action_payload: ins.action_payload || ins.actionPayload || {},
    status: ins.status || 'pending',
    created_at: ins.created_at || now,
    resolved_at: ins.resolved_at || null
  }));

  try {
    await supabaseRequest('/proactive_insights', {
      method: 'POST',
      body: JSON.stringify(toInsert)
    });
  } catch (err) {
    console.warn('[DB Persistence] Aviso ao persistir proactive_insights:', err.message);
  }
}

/**
 * 12. Sincroniza Contas Recorrentes (public.recurring_bills)
 */
export async function syncRecurringBills(userId, bills = []) {
  if (!userId) return;
  const now = new Date().toISOString();
  const items = Array.isArray(bills) ? bills : [];
  if (items.length === 0) return;

  const toInsert = items.map(b => ({
    user_id: String(userId),
    name: String(b.name || b.merchant || 'Conta').slice(0, 200),
    clean_merchant_name: b.cleanMerchantName || null,
    amount: round2(b.amount || 0),
    due_day: Number(b.dueDay || b.day) || null,
    category_name: b.categoryName || b.cat || 'Outros',
    source: b.source || 'open_finance',
    status: b.status || 'pending',
    next_due_date: b.nextDueDate || null,
    metadata: b.metadata || {},
    updated_at: now
  }));

  try {
    await supabaseRequest('/recurring_bills', {
      method: 'POST',
      body: JSON.stringify(toInsert)
    });
  } catch (err) {
    console.warn('[DB Persistence] Aviso ao persistir recurring_bills:', err.message);
  }
}

/**
 * 13. Reconciliação Automática no Supabase via RPC (reconcile_internal_transfers)
 */
export async function reconcileInternalTransfersRpc(userId) {
  if (!userId) return null;
  try {
    const res = await supabaseRequest('/rpc/reconcile_internal_transfers', {
      method: 'POST',
      body: JSON.stringify({ p_user_id: String(userId) })
    });
    if (res.ok) {
      return await res.json();
    }
  } catch (err) {
    // Falha silenciosa caso a function RPC ainda não tenha sido criada no Postgres
  }
  return null;
}

/**
 * Reconcilia e recupera contas ativas (public.accounts) e lançamentos (public.transactions)
 * que existam nas tabelas relacionais mas estejam ausentes do snapshot JSON (fiflow_stores).
 */
export async function reconcileStoreWithRelationalTables(userId, store) {
  if (!userId || !store || typeof store !== 'object') return false;
  let mutated = false;
  store.accounts = Array.isArray(store.accounts) ? store.accounts : [];
  store.transactions = Array.isArray(store.transactions) ? store.transactions : [];

  const accRes = await supabaseRequest(
    paginatedPath(`/accounts?user_id=eq.${encodeURIComponent(userId)}&is_active=eq.true&select=id,name,type,account_type,balance,credit_limit,is_active,item_id,pluggy_account_id,account_subtype`, { order: null })
  );
  const dbAccounts = accRes.ok ? (await accRes.json() || []) : [];
  if (!Array.isArray(dbAccounts) || dbAccounts.length === 0) return false;

  const storeAccById = new Map();
  const storeAccByExtKey = new Map();
  for (const a of store.accounts) {
    if (!a || !a.id) continue;
    storeAccById.set(String(a.id), a);
    const extKey = a.pluggyAccountId || `local:${a.id}`;
    storeAccByExtKey.set(extKey, a);
  }

  const storeAccIdByDbAccId = new Map();
  for (const row of dbAccounts) {
    const extKey = row.pluggy_account_id || `local:${row.id}`;
    const derivedStoreId = extKey.startsWith('local:') ? extKey.slice(6) : extKey;
    const existingAcc = storeAccByExtKey.get(extKey) || storeAccById.get(derivedStoreId);
    if (existingAcc) {
      storeAccIdByDbAccId.set(row.id, existingAcc.id);
    } else {
      const bankGuess = /inter/i.test(row.name || '') ? 'Banco Inter'
        : /santander/i.test(row.name || '') ? 'Santander'
        : /picpay/i.test(row.name || '') ? 'PicPay'
        : /nubank/i.test(row.name || '') ? 'Nubank'
        : /ita[uú]/i.test(row.name || '') ? 'Itaú'
        : /bradesco/i.test(row.name || '') ? 'Bradesco'
        : (row.name || 'Banco');
      const colorGuess = /inter/i.test(bankGuess) ? '#FF7A00'
        : /santander/i.test(bankGuess) ? '#EC0000'
        : /picpay/i.test(bankGuess) ? '#11C76F'
        : '#0C4F41';
      const recoveredAcc = {
        id: derivedStoreId,
        name: row.name || 'Conta',
        bank: bankGuess,
        type: row.type === 'credit' ? 'credit' : row.type === 'savings' ? 'savings' : 'checking',
        color: colorGuess,
        initialBalance: 0,
        creditLimit: Number(row.credit_limit) || 0,
        openFinance: row.account_subtype !== 'MANUAL' && Boolean(row.item_id),
        ...(row.item_id ? { itemId: row.item_id } : {}),
        ...(row.pluggy_account_id && !row.pluggy_account_id.startsWith('local:') ? { pluggyAccountId: row.pluggy_account_id } : {})
      };
      store.accounts.push(recoveredAcc);
      storeAccById.set(recoveredAcc.id, recoveredAcc);
      storeAccByExtKey.set(extKey, recoveredAcc);
      storeAccIdByDbAccId.set(row.id, recoveredAcc.id);
      mutated = true;
    }
  }

  // Auto-recuperação relacional apenas se o store estiver sem lançamentos
  if (store.transactions.length === 0) {
    const dbTxs = await fetchAllUserDbTransactions(userId);
    if (Array.isArray(dbTxs) && dbTxs.length > 0) {
    const existingTxExtKeys = new Set();
    const existingTxIds = new Set();
    for (const t of store.transactions) {
      if (!t) continue;
      if (t.id) existingTxIds.add(String(t.id));
      const extKey = t.pluggyTransactionId || `local:${t.id || t.hash}`;
      existingTxExtKeys.add(extKey);
    }

    const catRes = await supabaseRequest(
      `/categories?user_id=eq.${encodeURIComponent(userId)}&select=id,name&limit=1000`
    );
    const catRows = catRes.ok ? (await catRes.json() || []) : [];
    const catNameById = new Map((catRows || []).map(c => [c.id, c.name]));

    for (const row of dbTxs) {
      const extKey = row.pluggy_transaction_id || `local:${row.id}`;
      const derivedId = extKey.startsWith('local:') ? extKey.slice(6) : String(row.id);
      if (existingTxExtKeys.has(extKey) || existingTxIds.has(derivedId)) continue;
      const targetAccId = storeAccIdByDbAccId.get(row.account_id) || (store.accounts[0]?.id || '');
      if (!targetAccId) continue;
      const dateStr = String(row.transaction_date || '').slice(0, 10);
      if (!dateStr) continue;
      const isPluggy = Boolean(row.pluggy_transaction_id && !row.pluggy_transaction_id.startsWith('local:'));
      store.transactions.push({
        id: derivedId,
        accountId: targetAccId,
        date: dateStr,
        period: dateStr.slice(0, 7),
        amount: round2(row.amount),
        description: row.description || 'Lançamento',
        cat: catNameById.get(row.category_id) || 'Outros',
        isTransfer: Boolean(row.is_transfer),
        isInvestment: Boolean(row.is_investment),
        excludedFromAnalytics: false,
        openFinance: isPluggy,
        ...(isPluggy ? { pluggyTransactionId: row.pluggy_transaction_id } : {})
      });
      existingTxExtKeys.add(extKey);
      existingTxIds.add(derivedId);
      mutated = true;
    }
  }
}

  if (mutated) {
    await saveUserStore(userId, store);
  }
  return mutated;
}
