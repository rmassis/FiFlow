import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Slice B da auditoria visual: onepage Casa×Negócio, login/cadastro
// humanizados, onboarding mínimo e área de plano. IDs internos de plano
// (freemium/premium/pro) são do backend e não mudam; nome/preço de
// exibição seguem a estratégia: Grátis / Essencial R$29,90 / Pro R$49,90.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repo = path.resolve(root, '..', '..');
const readApp = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const readRepo = (rel) => fs.readFileSync(path.join(repo, rel), 'utf8');

const OLD_PRICE = /(?<![0-9])R\$ ?(9,90|14,90|16,58|24,90|118,80|199,00)\b|(?<![0-9])9\.90|16\.58/;
const OLD_NAME = /\bFreemium\b|\bPremium\b/;

test('onepage: hero pela cena Casa×Negócio, CTA único Começar grátis', () => {
  const site = readRepo('site/index.html');
  assert.match(site, /O dinheiro da casa e o do negócio,/);
  assert.match(site, /sem você virar contador/);
  assert.match(site, /MEI, autônomo e família/);
  assert.match(site, /o que vence, quanto falta e o que sobrou/i);
  // nenhum CTA de assinatura paga / preço antigo / nome antigo
  assert.doesNotMatch(site, OLD_PRICE);
  assert.doesNotMatch(site, OLD_NAME);
  assert.doesNotMatch(site, /Assinar|Conectar meus bancos|Escolher Plano/);
  assert.doesNotMatch(site, /data-choose-plan="(premium|pro)"/);
  assert.doesNotMatch(site, /data-home-cycle/);
  // ids antigos que o JS de checkout fora do escopo sobrescrevia sumiram
  assert.doesNotMatch(site, /id="homePremiumPrice"|id="homeProPrice"/);
  assert.ok((site.match(/Começar grátis/g) || []).length >= 5);
});

test('onepage: preços Essencial/Pro sem prometer billing, Pluggy não é requisito', () => {
  const site = readRepo('site/index.html');
  assert.match(site, /Essencial/);
  assert.match(site, /R\$ 29,90/);
  assert.match(site, /R\$ 49,90/);
  assert.match(site, /assinatura paga, ainda em implantação|assinatura em implantação/);
  assert.match(site, /ninguém é cobrado/);
  assert.doesNotMatch(site, /Pluggy/);
  assert.doesNotMatch(site, /conta gratuita do Pluggy|crie sua conta.*[Pp]luggy/);
  // objeções de frente + FAQ sincronizada
  for (const q of [
    'Preciso conectar meu banco',
    'movimenta meu dinheiro',
    'Substitui meu contador',
    'E se eu cancelar',
  ]) {
    assert.ok(site.includes(q), `objeção/FAQ ausente: ${q}`);
  }
  // prova sem inventar depoimento/número
  assert.match(site, /Sem depoimento inventado/);
  assert.doesNotMatch(site, /depoimento de|milhares de usuários|\d+\.?\d* usuários/);
  // JSON-LD válido e coerente
  const ld = JSON.parse(site.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  const app = ld['@graph'].find((n) => n['@type'] === 'SoftwareApplication');
  assert.deepEqual(
    app.offers.map((o) => [o.name, o.price]),
    [['Começar grátis', '0.00'], ['Plano Essencial', '29.90'], ['Plano Pro', '49.90']],
  );
  const faq = ld['@graph'].find((n) => n['@type'] === 'FAQPage');
  assert.equal(faq.mainEntity.length, 6);
});

test('checkout (site e app): não cobra plano pago divergente', () => {
  for (const rel of ['site/checkout.html', 'FiFlow/main_files/checkout.html']) {
    const html = readRepo(rel);
    assert.doesNotMatch(html, OLD_PRICE, rel);
    assert.doesNotMatch(html, /FiFlow Premium|Assinar Premium|Ativar Conta Gratuita Freemium/, rel);
    assert.match(html, /Essencial \(R\$ 29,90\/mês previsto\)/, rel);
    assert.match(html, /Pro \(R\$ 49,90\/mês previsto\)/, rel);
    assert.match(html, /não cobra plano pago hoje/, rel);
    // link antigo ?plan=premium|pro cai no grátis; abas pagas desabilitadas
    assert.match(html, /plan !== 'freemium'/, rel);
    assert.doesNotMatch(html, /data-checkout-plan-tab="(premium|pro)"/, rel);
    assert.match(html, /id="checkoutPaidWrap" class="hidden" hidden/, rel);
    assert.match(html, /Começar grátis/, rel);
  }
});

test('login/cadastro humanizados sem quebrar auth nem campos exigidos', () => {
  const signin = readApp('signin.html');
  const signup = readApp('signup.html');
  for (const html of [signin, signup]) {
    assert.match(html, /Casa e negócio organizados/);
    assert.doesNotMatch(html, /Gestão Financeira Pessoal/);
    assert.match(html, /id="btnGoogleAuth"/);
    assert.match(html, /assets\/js\/fiflow-auth\.js/);
  }
  assert.match(signin, /o que vence hoje — na Casa e no Negócio/);
  for (const id of ['signinForm', 'signinEmail', 'signinPassword', 'btnSignInSubmit',
    'recoveryModal', 'recoveryEmail', 'recoveryNewPassword']) {
    assert.ok(signin.includes(`id="${id}"`), `signin perdeu #${id}`);
  }
  assert.match(signup, /Sem cartão, sem conectar banco/);
  // campos exigidos pelo backend/auth continuam presentes e required
  for (const id of ['signupForm', 'signupFirstName', 'signupLastName', 'signupEmail',
    'signupPassword', 'signupConfirmPassword', 'signupReferralCode', 'signupTerms',
    'btnSignUpSubmit']) {
    assert.ok(signup.includes(`id="${id}"`), `signup perdeu #${id}`);
  }
  assert.match(signup, /id="signupFirstName" type="text" required/);
  assert.match(signup, /id="signupEmail" type="email" required/);
  assert.match(signup, /id="signupPassword" type="password" required/);
  assert.match(signup, /id="signupTerms" required/);
  // atrito visual menor: indicação opcional recolhida, jornada visível
  assert.match(signup, /<details class="mb-6">/);
  assert.match(signup, /Primeiros passos no FiFlow/);
  assert.match(signup, /MEI\/autônomo ou família/);
  assert.match(signup, /Atribua a primeira conta à Casa ou ao Negócio/);
});

test('fiflow-plans.js: exibição Essencial/Pro, IDs internos preservados, sem checkout pago', () => {
  const plans = readApp('assets/js/fiflow-plans.js');
  assert.match(plans, /name: 'Grátis'/);
  assert.match(plans, /name: 'Essencial'/);
  assert.match(plans, /monthlyPrice: 29\.9/);
  assert.match(plans, /monthlyPrice: 49\.9/);
  // backend/entitlements usam estes IDs: não renomear
  for (const id of ["id: 'freemium'", "id: 'premium'", "id: 'pro'", "requiredPlan: 'premium'"]) {
    assert.ok(plans.includes(id), `ID interno sumiu: ${id}`);
  }
  assert.doesNotMatch(plans, /name: '(Freemium|Premium)'/);
  assert.doesNotMatch(plans, /monthlyPrice: (14\.9|24\.9)|annualMonthlyEquivalent: (9\.9|16\.58)/);
  // sem promessa de cobrança que não existe nos novos valores
  assert.doesNotMatch(plans, /checkout\?plan=|Assinar \$\{/);
  assert.match(plans, /Assinatura em implantação/);
  assert.match(plans, /Você não será cobrado aqui/);
  // quota de perguntas coerente (100, não 250)
  assert.doesNotMatch(plans, /250 requisições/);
  assert.match(plans, /aiMonthlyQuota: 100/);
});

test('settings: área de plano, onboarding honesto, segurança legível e mascaramento', () => {
  const settings = readApp('settings.html');
  // aba Meu plano + painel
  assert.match(settings, /data-tab="tab8"/);
  assert.match(settings, /id="tab8" class="tab-pane"/);
  assert.match(settings, /id="fiflowCurrentPlanText"/);
  assert.match(settings, /PlanGuard\.getSnapshot\(\)/);
  assert.match(settings, /Essencial — R\$ 29,90\/mês previsto/);
  assert.match(settings, /Pro — R\$ 49,90\/mês previsto/);
  assert.match(settings, /nenhuma fatura é gerada nesta tela/);
  assert.match(settings, /Cancelar, exportar ou encerrar/);
  // onboarding mínimo sem fingir persistência nova
  assert.match(settings, /Primeiros passos/);
  assert.match(settings, /Nada aqui finge salvar uma escolha nova/);
  assert.match(settings, /href="empresa\.html"/);
  assert.match(settings, /href="my-wallet\.html"/);
  assert.match(settings, /href="index\.html"/);
  // segurança em linguagem humana, ids preservados
  for (const id of ['fiflowSetup2faBtn', 'fiflowDisable2faBtn', 'fiflowRevokeOtherSessionsBtn',
    'fiflowExportMyDataBtn', 'fiflowDeleteAccountBtn', 'fiflowSecSessionsTbody']) {
    assert.ok(settings.includes(`id="${id}"`), `settings perdeu #${id}`);
  }
  assert.match(settings, /Quem está conectado/);
  assert.match(settings, /Baixar meus dados ou encerrar a conta/);
  assert.match(settings, /Confirmação em duas etapas \(2FA\)/);
  // CPF/telefone mascarados por padrão, valor intacto (só alterna type)
  assert.match(settings, /id="profile-cpf"[^>]*data-masked-field="CPF"|data-masked-field="CPF"/);
  assert.match(settings, /type="password" id="profile-cpf"/);
  assert.match(settings, /type="password" id="profile-phone"/);
  assert.match(settings, /input\.type = hidden \? 'text' : 'password'/);
});
