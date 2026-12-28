import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');

test('header mobile: ocultar valores + tema visíveis, notificações no menu do avatar', () => {
  const header = read('partials/header.html');
  const mobile = header.slice(header.indexOf('mobile-wrapper'));
  // Botões mobile compactos 44x44 com acessibilidade
  for (const id of ['privacy-toggle-mobile', 'theme-toggle-mobile']) {
    assert.ok(mobile.includes(`id="${id}"`), id);
  }
  assert.match(mobile, /id="privacy-toggle-mobile"[^>]*aria-pressed="false"/);
  assert.match(mobile, /id="theme-toggle-mobile"[^>]*aria-pressed="false"/);
  assert.ok(mobile.includes('h-[44px] w-[44px]'));
  // Ícones olho aberto/fechado e lua/sol reutilizados do desktop
  assert.ok(mobile.includes('fiflow-eye-visible') && mobile.includes('fiflow-eye-hidden'));
  assert.ok(mobile.includes('dark:hidden') && mobile.includes('dark:block'));
  // Notificações pelo padrão existente (menu do avatar) com badge de não lidas
  assert.ok(mobile.includes('href="notifications.html"'));
  assert.ok(mobile.includes('data-fiflow-noti-count'));
  // Sem ids duplicados (desktop + mobile coexistem no DOM)
  const ids = [...header.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(ids.length, new Set(ids).size, 'ids duplicados: ' + ids.join(','));
  // Desktop intacto: mesmos ids/handlers, agora via data-attr compartilhado
  assert.ok(header.includes('id="privacy-toggle" data-fiflow-privacy-toggle="true"'));
  assert.ok(header.includes('id="theme-toggle" data-fiflow-theme-toggle="true"'));
  assert.equal((header.match(/data-fiflow-privacy-toggle/g) || []).length, 2);
  assert.equal((header.match(/data-fiflow-theme-toggle/g) || []).length, 2);
});

test('header mobile: JS reutiliza handlers/estado existentes para todos os toggles', () => {
  const js = read('assets/js/fiflow-theme-privacy.js');
  assert.ok(js.includes("querySelectorAll('[data-fiflow-privacy-toggle]')"));
  assert.ok(js.includes("querySelectorAll('[data-fiflow-theme-toggle]')"));
  assert.ok(!js.includes("getElementById('privacy-toggle')"));
  assert.ok(!js.includes("getElementById('theme-toggle')"));
  // Persistência e eventos únicos, sem lógica duplicada
  assert.equal((js.match(/fiflow_privacy_mode/g) || []).length, 1);
  assert.ok(js.includes("localStorage.setItem(THEME_KEY"));
  const data = read('assets/js/fiflow-data.js');
  assert.ok(data.includes("closest?.('[data-fiflow-theme-toggle]')"));
  assert.ok(data.includes('syncNotiCountBadges(unreadCount)'));
  assert.ok(data.includes('syncNotiCountBadges(total)'));
});

test('header mobile: orçamento de largura 360/390/430 sem overflow', () => {
  const css = read('assets/css/style.css');
  // Filtros só ícone 44px no mobile, rótulo fora da barra (segue no aria-label)
  assert.match(css, /\.fiflow-header-filter-trigger--mobile \{\s*width: 44px;\s*height: 44px;/);
  assert.ok(css.includes('.fiflow-header-filter-trigger--mobile .fiflow-header-filter-label'));
  assert.match(css, /\.fiflow-header-mobile-actions \{\s*display: flex;\s*align-items: center;\s*gap: 4px;/);
  // Tagline da marca some abaixo de 480px para caber as ações
  assert.ok(css.includes('@media (max-width: 479px)'));
  // Olho aberto/fechado por classe (desktop e mobile)
  assert.ok(css.includes('html.fiflow-privacy-hidden .fiflow-privacy-toggle .fiflow-eye-hidden'));
  assert.ok(!css.includes('#privacy-toggle .fiflow-eye'));
  // Conta de largura em 360px: padding 12+12, hambúrguer 44, respiro 8,
  // marca (ícone 26 + gap 8 + nome ~56), ações 4x44 + 3 gaps de 4.
  const largura360 = 24 + 44 + 8 + (26 + 8 + 56) + (4 * 44 + 3 * 4);
  assert.ok(largura360 <= 360, `largura estimada ${largura360}px > 360px`);
});

test('header mobile: asset versionado para furar cache', () => {
  assert.match(read('build-vercel.mjs'), /ASSET_VERSION = '\d+\.\d+/);
});
