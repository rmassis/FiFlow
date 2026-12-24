# FiFlow — Gestão Financeira Pessoal

Plataforma brasileira de gestão financeira pessoal (`pt-BR`) com integração ao **Open Finance Brasil**, banco de dados em nuvem segura (**Supabase**), assistente financeiro com IA, planos de assinatura (**Freemium**, **Premium** e **Pro**) e checkout dedicado.

---

## 1. Estrutura Organizada do Workspace

```text
FiFlow/
├── AGENTS.md                        # Contexto persistente para agentes de código
├── GEMINI.md                        # Referência rápida de workspace
├── README.md                        # Documentação geral do projeto
├── .gitignore                       # Regras globais (.env, node_modules, .vercel, public/)
├── docs/
│   └── DECISOES_VISUAIS.md          # Diretrizes visuais e registros de design
├── scripts/
│   └── sync-site.mjs                # Sincroniza Home, Checkout, CSS e JS de main_files -> site/
├── supabase/
│   └── migrations/                  # Migrações SQL oficiais do banco Supabase
├── site/                            # Projeto Vercel: fiflow-site-vendas (https://www.fiflow.com.br)
│   ├── index.html                   # Landing Page oficial (sincronizada de main_files/home.html)
│   ├── checkout.html                # Página oculta de assinatura e pagamento (noindex, nofollow)
│   ├── robots.txt / sitemap.xml     # SEO Google (checkout bloqueado de indexação)
│   ├── llms.txt / llms-full.txt     # Referência estruturada para buscadores de IA
│   ├── vercel.json                  # CSP, HSTS, X-Robots-Tag noindex em /checkout
│   ├── assets/                      # Apenas CSS, JS e imagens usados no site/checkout
│   └── api/                         # Endpoints de pagamento Asaas (create-payment, check-payment, webhook, health)
└── FiFlow/
    └── main_files/                  # Projeto Vercel: fiflow-v3-oficial (https://app.fiflow.com.br)
        ├── server.mjs               # Servidor local full-stack (Frontend + /api/*)
        ├── build-vercel.mjs         # Compila HTMLs + partials para public/
        ├── home.html / checkout.html
        ├── signin.html / signup.html / privacy-policy.html / 404.html / oauth-complete.html
        ├── index.html / transaction.html / my-wallet.html / bills.html
        ├── budgets.html / categories.html / notifications.html / integrations.html / settings.html
        ├── partials/                # Sidebar, header, banner Open Finance, carteira
        ├── assets/                  # Apenas CSS, JS, fontes e imagens em uso
        └── api/                     # Endpoints serverless da aplicação + api/_lib/
```

---

## 2. Fluxo de Desenvolvimento, Sincronização e Deploy

### Rodar servidor full-stack local

```bash
node /Users/rodrigomagalhaesdeassis/Documents/FiFlow/FiFlow/main_files/server.mjs
```

- Painel local: `http://localhost:8080/index.html`
- Em `localhost`/`127.0.0.1`, `api/_lib/supabase.js` permite fallback local para desenvolvimento; em produção (`app.fiflow.com.br`), todas as rotas protegidas exigem sessão JWT válida.

### Sincronizar Home e Checkout (`main_files` -> `site`)

Sempre que editar `home.html`, `checkout.html`, `assets/css/home-unified.css` ou `assets/js/fiflow-home-*.js`:

```bash
node /Users/rodrigomagalhaesdeassis/Documents/FiFlow/scripts/sync-site.mjs
```

### Compilar e publicar na Vercel

```bash
# 1. Plataforma SaaS (app.fiflow.com.br)
cd /Users/rodrigomagalhaesdeassis/Documents/FiFlow/FiFlow/main_files
node build-vercel.mjs
npx vercel --prod --yes

# 2. Site oficial e checkout (www.fiflow.com.br)
cd /Users/rodrigomagalhaesdeassis/Documents/FiFlow/site
npx vercel --prod --yes
```
