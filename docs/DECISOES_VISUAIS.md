# Decisões Visuais e de Conteúdo Pendentes — FiFlow

> **Regra de criação:** todos os itens abaixo foram apenas **mapeados e registrados**, sem alteração de layout, fontes, cores, ícones, espaçamentos ou componentes visuais existentes, aguardando decisão e aprovação do responsável pelo produto/design.

---

## 1. Fontes menores que `10 px`

Abaixo estão os textos renderizados com tamanho computado inferior a `10 px` identificados nas páginas ativas (`1920x1080`, tema claro):

| Elemento / Classe CSS | Tamanho medido | Exemplo de texto | Onde aparece |
| :--- | :--- | :--- | :--- |
| `span.fiflow-card-network-tier` | `8,5 px` | `mastercard`, `platinum`, `black` | Carrossel `Minha Carteira` em [index.html](file:///Users/rodrigomagalhaesdeassis/Documents/FiFlow/FiFlow/main_files/index.html) |
| `span.fiflow-card-product-pill` | `9,5 px` | `CRÉDITO`, `ELITE`, `BLACK`, `CONTA CORRENTE` | Carrossel `Minha Carteira` em [index.html](file:///Users/rodrigomagalhaesdeassis/Documents/FiFlow/FiFlow/main_files/index.html) |
| `span.fiflow-card-bank-badge` | `9,5 px` | `Pix • 033` | Carrossel `Minha Carteira` em [index.html](file:///Users/rodrigomagalhaesdeassis/Documents/FiFlow/FiFlow/main_files/index.html) |

*(Decisão sugerida para avaliação: elevar esses três seletores em `assets/css/style.css` para no mínimo `10 px`–`11 px` para leitura confortável.)*

---

## 2. Pares de cores com baixo contraste (WCAG 2.1 AA)

Referência mínima WCAG AA: **4,5:1** para texto normal e **3,0:1** para texto grande (`>= 18,66 px` ou `>= 14 px` negrito). Todos os pares abaixo pertencem à paleta original do template:

| Tema | Cor do texto | Cor de fundo | Razão medida | Mínimo WCAG | Onde aparece |
| :--- | :--- | :--- | :--- | :--- | :--- |
| Claro e Escuro | `#FFFFFF` | `#22C55E` (`success-300`) | **2,28:1** | 4,5:1 | Todos os botões primários (`+ Novo orçamento`, `+ Nova conta a pagar`, `+ Nova categoria`, `Salvar alterações`, `Sincronizar`, `+ Conectar Banco`, `Configurar 2FA`) e badge do sino (`15`) |
| Claro | `#22C55E` (`success-300`) | `#FFFFFF` | **2,28:1** | 4,5:1 | Item ativo na barra lateral esquerda, links verdes (`Ver contas`, `Ver transações →`, `Configurações > Documentos`), valores positivos (`+ R$ 0,01`, `R$ 8.478,11`) |
| Claro | `#22C55E` (`success-300`) | `#D9FBE6` (`success-50`) | **2,05:1** | 4,5:1 | Círculo de iniciais `RM`, selos `Conectado`, `Ativo`, `Não lida`, `Open Finance`, `Sessão atual`, página ativa `1` |
| Claro | `#A0AEC0` (`bgray-500`) | `#FFFFFF` | **2,26:1** | 4,5:1 | Subtítulos informativos, estados vazios de tabelas, textos corridos dos Termos e Condições, Política de Privacidade e FAQ |
| Claro | `#A0AEC0` (`bgray-500`) | `#F7FAFC` (`bgray-100`) | **2,15:1** | 4,5:1 | Rótulos internos de dropdowns de filtro (`Todas as Categorias`, `Todos os Valores`, `Conta ou origem: Todas`) |
| Claro | `#94A3B8` | `#FFFFFF` | **2,56:1** | 4,5:1 | Dicas auxiliares (`Clique para fixar` no card de Eficiência Financeira) |
| Claro | `#718096` (`bgray-600`) | `#FFFFFF` / `#F7FAFC` | **4,02:1** / **3,83:1** | 4,5:1 | Subtítulo do cabeçalho (`Resumo das suas finanças`) e selos `Mês Vigente` / `0 contas` |
| Escuro | `#747681` | `#1D1E24` (`darkblack-600`) | **3,68:1** | 4,5:1 | Dicas e subtítulos com `text-darkblack-300` em `settings.html`, `index.html` e `privacy-policy.html` |
| Escuro | Preto padrão (`#000000`) | `#1D1E24` (`darkblack-600`) | **1,26:1** | 4,5:1 | Cabeçalhos `<th>` `Descrição` e `Data` da tabela em [transaction.html](file:///Users/rodrigomagalhaesdeassis/Documents/FiFlow/FiFlow/main_files/transaction.html#L298-L335) (faltou `span.text-bgray-600.dark:text-bgray-50` no HTML original do template) e rótulos de percentual da rosca SVG |

---

## 3. Ícones que não combinam com a função

Itens identificados e mantidos exatamente como no template original aguardando aprovação de novos ícones:

1. **`Configurações > Configurações de Notificação` ([settings.html](file:///Users/rodrigomagalhaesdeassis/Documents/FiFlow/FiFlow/main_files/settings.html#L358-L554)):**
   - **Todas as notificações:** ícone de **cadeado verde** (simboliza segurança, não notificações).
   - **Novos Lançamentos:** ícone de **cubo 3D amarelo** (template SaaS/produto).
   - **Metas de Gastos:** ícone de **carrinho de compras ciano** (template e-commerce).
   - **Contas a Vencer:** ícone `follower.svg` (**usuário com sinal `+`**, herdado de módulo social).
   - **Relatórios Semanais:** ícone de **troféu roxo** (herdado de gamificação/conquistas).
2. **Menu lateral ([partials/sidebar.html](file:///Users/rodrigomagalhaesdeassis/Documents/FiFlow/FiFlow/main_files/partials/sidebar.html#L54-L212)):**
   - `Transações` e `Contas a pagar` usam o **mesmo SVG** de prancheta/extrato.
   - `Minha Carteira` e `Orçamentos` usam o **mesmo SVG** de carteira.
   - `Categorias e regras` e `Open Finance` usam o **mesmo SVG** de blocos + sinal `+`.

---

## 4. Sobrecarga semântica da cor verde (`#22C55E` / `success-300`)

No tema atual, o mesmo tom de verde (`#22C55E`) é usado simultaneamente para **quatro significados distintos**:
- **Navegação / estado ativo:** item selecionado no menu lateral, aba selecionada e switch ligado;
- **Ação primária (CTA):** todos os botões principais (`Salvar alterações`, `+ Nova conta a pagar`, `+ Novo orçamento`, `+ Conectar Banco`, `Sincronizar`, `Configurar 2FA`);
- **Status neutro/informativo de vínculo:** selos `Conectado`, `Open Finance`, `Sessão atual`, `Aceite registrado`;
- **Financeiro positivo / tendência:** receitas (`+ R$ ...`), variações positivas (`+39,3%`) e linha de receita no gráfico.

*(Decisão sugerida: separar cor de ação primária/marca da cor exclusiva de variação financeira positiva ou status de conexão.)*

---

## 5. Quebras de responsividade abaixo de `1024 px` (registradas sem corrigir)

Varredura automatizada nas larguras **`900 px`**, **`768 px`** e **`390 px`** across todas as 10 páginas ativas (`docOverflowPx` = scroll horizontal no documento; `clipped` = elementos que ultrapassam a borda direita da viewport):

| Página | `900 px` | `768 px` | `390 px` | Causa / Elementos afetados |
| :--- | :--- | :--- | :--- | :--- |
| [index.html](file:///Users/rodrigomagalhaesdeassis/Documents/FiFlow/FiFlow/main_files/index.html) | `docOverflow=0`, `clipped=1` | `docOverflow=0`, `clipped=1` | `docOverflow=0`, `clipped=4` | `.slick-track` do carrossel de cartões (`+1224` a `+1534 px`); em `390 px`, botões de sugestão rápida `.fiflow-ai-chip` do Copiloto ultrapassam a largura (`+35` a `+263 px`). |
| [transaction.html](file:///Users/rodrigomagalhaesdeassis/Documents/FiFlow/FiFlow/main_files/transaction.html) | `docOverflow=0`, `clipped=32` | `docOverflow=0`, `clipped=45` | `docOverflow=0`, `clipped=83` | `table.fiflow-tx-table` larga dentro do container com `overflow-x-auto` (`+47 px` em `900 px`, `+179 px` em `768 px`, `+461 px` em `390 px`), exigindo rolagem horizontal na tabela. |
| [my-wallet.html](file:///Users/rodrigomagalhaesdeassis/Documents/FiFlow/FiFlow/main_files/my-wallet.html) | Sem quebras (`0`) | `docOverflow=0`, `clipped=2` | `docOverflow=0`, `clipped=8` | `table.fiflow-tx-table` de lançamentos da conta selecionada excede o container em `768 px` (`+36 px`) e `390 px` (`+318 px`). |
| [bills.html](file:///Users/rodrigomagalhaesdeassis/Documents/FiFlow/FiFlow/main_files/bills.html) | Sem quebras (`0`) | Sem quebras (`0`) | `docOverflow=0`, `clipped=1` | `#fiflow-bills-table` com 6 colunas ultrapassa `390 px` em `+210 px` (rolagem horizontal interna). |
| [budgets.html](file:///Users/rodrigomagalhaesdeassis/Documents/FiFlow/FiFlow/main_files/budgets.html) | Sem quebras (`0`) | Sem quebras (`0`) | `docOverflow=0`, `clipped=2` | `#fiflow-budgets-cat-table` (`+133 px`) e `#fiflow-budgets-goals-table` (`+81 px`) exigem rolagem horizontal em `390 px`. |
| [notifications.html](file:///Users/rodrigomagalhaesdeassis/Documents/FiFlow/FiFlow/main_files/notifications.html) | Sem quebras (`0`) | `docOverflow=0`, `clipped=49` | `docOverflow=0`, `clipped=65` | `#fiflow-notifications-table` com botões `whitespace: nowrap` ultrapassa em `768 px` (`+119 px`) e `390 px` (`+401 px`). |
| [categories.html](file:///Users/rodrigomagalhaesdeassis/Documents/FiFlow/FiFlow/main_files/categories.html), [integrations.html](file:///Users/rodrigomagalhaesdeassis/Documents/FiFlow/FiFlow/main_files/integrations.html), [settings.html](file:///Users/rodrigomagalhaesdeassis/Documents/FiFlow/FiFlow/main_files/settings.html), [privacy-policy.html](file:///Users/rodrigomagalhaesdeassis/Documents/FiFlow/FiFlow/main_files/privacy-policy.html) | `0` | `0` | `0` | Sem extravasamentos detectados na varredura automática. |

*(Observação adicional de tema escuro em páginas curtas: em `1920x1080`, quando o conteúdo é menor que a altura da janela — como em `bills.html`, `settings.html#tab3` com tabela vazia e `privacy-policy.html` — surge faixa branca abaixo de `.body-wrapper` porque o `<body>` do template não aplica fundo escuro global; mantido sem alteração conforme Regra 1.)*

---

## 6. Lacunas de componentes e pendências jurídicas

1. **Verificação de identidade no card `Completar Perfil`:** como não existe serviço real de KYC/verificação documental neste estágio, o botão `Verificar identidade` permanece oculto até integração futura (`_systemStatus.identityVerificationAvailable = false`), e o texto do card aponta diretamente os campos cadastrais pendentes.
2. **Revisão jurídica obrigatória (Termos e Privacidade):** os textos inseridos em [settings.html#tab7](file:///Users/rodrigomagalhaesdeassis/Documents/FiFlow/FiFlow/main_files/settings.html#L1198-L1277) (`Termos e Condições`) e [privacy-policy.html](file:///Users/rodrigomagalhaesdeassis/Documents/FiFlow/FiFlow/main_files/privacy-policy.html) (`Política de Privacidade`) são **rascunhos funcionais para o produto e precisam de revisão jurídica especializada** antes de publicação comercial (incluindo definição formal do controlador, CNPJ, DPO/Encarregado LGPD e prazos exatos de retenção).
