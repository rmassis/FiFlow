# FiFlow V2 — Instruções de Contexto Persistente (GEMINI.md)

Este workspace hospeda o **FiFlow V2**, plataforma de gestão financeira em evolução para integração direta com **Open Finance Brasil** e backend **Supabase**.

Consulte e siga integralmente as especificações em [AGENTS.md](./AGENTS.md):
- Web root ativo: `FiFlow/main_files/` (18 páginas HTML em `UTF-8` e `pt-BR`, Tailwind CSS v3.2.7 + Chart.js + FullCalendar v6.1.5 + jsVectorMap + Flatpickr + Quill + `assets/js/main.js` + `assets/js/supabase.js`).
- Build CSS: `cd FiFlow/main_files && npm run build`.
- Todos os gráficos internos do sistema já utilizam `<canvas>` Chart.js dinâmicos (prontos para binding via API Open Finance), e não imagens estáticas.
- Ao implementar módulos V2, seguir a matriz **Manter / Adaptar / Substituir** definida em [AGENTS.md](./AGENTS.md) (Open Finance `accounts`, `balances`, `transactions`, `credit-cards/bills`, `investments`, `loans`, `identity`, além de padronização monetária para `R$` / `pt-BR`).

