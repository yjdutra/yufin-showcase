# Journal — Etapa 06: Limites visíveis

Início: 2026-10-01 · Ref git de início: e462402

Cada agente acrescenta uma entrada ao terminar uma tarefa, ANTES da seção do curador. Máximo ~10 linhas por entrada. Não reescreva entradas de outros.

---

## [arquiteto] Renumeração do roadmap (entra a 06 Limites visíveis)

- **Feito:** `docs/plano-de-construcao.md` §6 e `docs/etapas/README.md` com a 06 Limites visíveis (P, em execução) e 06→07 Faturas, 07→08 Gastos fixos, 08→09 Juros, 09→10 Projeção, 10→11 Polimento; dependências ajustadas (Juros dep. 07; Projeção dep. 04, 07, 08, 09; Polimento dep. 10; nota "08 e 09 podem trocar de ordem") e nota de renumeração de 2026-10-01. Referências vivas corrigidas em `docs/produto/regras-de-negocio.md` (parcela [a confirmar] e PDF → 07; juros → 09) e na skill `regras-financeiras` (juros → 09).
- **Decisões:** ADRs não foram tocados (registro histórico): 0012 cita "Etapa 06" para juros do Pix no crédito (hoje 09) e 0006 cita "Etapa 06+" de uma numeração ainda mais antiga.
- **Pendências:** nenhuma.
- **Candidatos à memória:** roadmap renumerado pela terceira vez em 2026-10-01: 06 Limites visíveis, 07 Faturas, 08 Gastos fixos, 09 Juros, 10 Projeção, 11 Polimento.

---

## [especialista-financeiro] Tarefa 1: domínio de "quanto ainda posso gastar"

- **Feito:** `packages/domain/src/reports/monthly-summary.ts` (`SummaryTransaction.installment?: {number,count}|null`; `committedCents` em `CategoryGroupTotal`, `CategoryChildTotal` e `MerchantExpense`) e `packages/domain/src/plan/budgets.ts` (`budgetSpentBreakdown`, `perDayCents`/`daysLeft` em `budgetStatus`, `freeWithinBudgetsCents`, `uncappedSpending`), exportados no index. Testes em `budgets.test.ts` e `monthly-summary.test.ts` (145 passando); `pnpm check` ok.
- **Assinaturas:** `budgetSpentBreakdown(summary, target) → { spentCents, committedCents, newSpentCents }` · `BudgetStatusResult` + `daysLeft: number`, `perDayCents: number | null` · `freeWithinBudgetsCents(items: {target, remainingCents}[], categories: {id, parentId}[]) → number` · `uncappedSpending(summary, budgets: {target}[]) → { categoryId, cents, count }[]`.
- **Decisões:** `freeWithinBudgetsCents` ganhou 2º parâmetro `categories` (pai de cada categoria): a filha sem gasto não aparece no resumo, então o pai não sai dele. Teto no pai e na filha: conta só o pai, mesmo estourado (folga da filha não entra). Por dia = ⌊disponível ÷ daysLeft⌋. Estorno com parcela k≥2 abate parcelas antigas; sem parcela abate as novas (`newSpentCents` pode ser negativo). Parcela malformada = compra nova + aviso. `reason` do mês corrente agora termina com "Restam … Dá R$ X por dia…". `uncappedSpending` só grupos `expense` (sem encargos, sem "sem categoria"), gasto líquido > 0.
- **Pendências:** documentar estas regras em `docs/produto/regras-de-negocio.md` §7.G (fora do escopo pedido; arquivo é meu). Backend: passar `installmentNumber/Count` em `summaryTransactions` e a lista de categorias a `freeWithinBudgetsCents`. Decidir se "sem categoria" (`summary.uncategorized.cents`) aparece na lista "Sem limite" (UX).
- **Candidatos à memória:** `committedCents` = parcela k≥2 (1/N é compra nova), propagado do `monthlySummary`; `freeWithinBudgetsCents` exige `categories` para achar o pai.

---

## [backend] Tarefa 2a: contrato `budgets.status` pronto (frontend e mcp podem começar)

- **Contrato** (`packages/contracts/src/endpoints/budgets.ts`), campos novos obrigatórios, antigos mantidos:
  - item: `committedCents` (parcelas k≥2), `newSpentCents` (= spent − committed, pode ser < 0), `daysLeft` (int ≥ 0, contando hoje; fechado 0; futuro = dias do mês), `perDayCents: number | null` (só mês corrente com disponível > 0);
  - resposta: `freeTotalCents` (≥ 0, só tetos de categoria), `uncapped: [{ category: { id, label, parentLabel, color|null, icon|null }, cents, count }]` (decrescente) e `uncategorizedCents` (saídas sem categoria do mês).
  - Schemas exportados: `BudgetCategoryLabelSchema`, `UncappedSpendingSchema` (tipos `BudgetCategoryLabel`, `UncappedSpending`).
- **MCP:** `get_budget_status` precisa mapear os campos novos (campo a campo; `uncapped[].category.label` é nome de categoria, não texto de extrato).

---

## [backend] Tarefa 2b: serviço `budgets.status` + teste API

- **Feito:** `apps/api/src/services/reports.ts` (`summaryTransactions` lê `installmentNumber/Count` → `installment`); `apps/api/src/services/budgets.ts` (`budgetSpentBreakdown`, `daysLeft`/`perDayCents` do `budgetStatus`, `freeWithinBudgetsCents` com a lista de categorias do índice, `uncappedSpending` com rótulo/cor/ícone da categoria, `uncategorizedCents = summary.uncategorized.cents`; `budgetStatusItems` agora devolve também o `limit`). Teste em `apps/api/test/plan-api.test.ts` (describe "quanto ainda posso gastar", relógio 2026-10-10): 3/10 → committed, 1/4 → nova, por dia ⌊disp ÷ 22⌋, filha estourada coberta pelo pai fora do livre e do sem limite, entidade fora do livre, mês fechado com `perDayCents` null e `daysLeft` 0, `uncategorizedCents`. `plan-api`, `plan-mcp`, `ledger-api`, `categories-api` passam.
- **Rota alterada (QA):** `GET /api/budgets/status`. Efeito colateral: `reports.monthly`/`overview`/`planHistory` agora passam a parcela ao domínio (só muda `committedCents` interno; contratos de relatório inalterados).
- **Pendências:** `pnpm check` falha só em `packages/mcp/test/plan-tools.test.ts:70` (`sampleStatus` sem `committedCents`, `newSpentCents`, `daysLeft`, `perDayCents` no item e sem `freeTotalCents`, `uncapped`, `uncategorizedCents` na resposta) — tarefa 5 (mcp). Mês fechado soma a folga em `freeTotalCents` (domínio não distingue mês); a web decide se mostra.
- **Candidatos à memória:** `summaryTransactions` precisa repassar todo campo novo de `SummaryTransaction` (o resumo do domínio só vê o que o select traz).

---

## [mcp] Tarefa 5: `get_budget_status` com "quanto ainda posso gastar"

- **Feito:** `packages/mcp/src/tools/budgets.ts`: item ganha `committedCents`, `newSpentCents`, `daysLeft`, `perDayCents|null` (campo a campo, com `.describe`); resposta ganha `freeTotalCents`, `uncapped[{category:{id,label,parentLabel},cents,count}]` (rótulos via `sanitizeName`, sem cor/ícone) e `uncategorizedCents`. Descrição: usar para "quanto ainda posso gastar em X" (pode gastar = `remainingCents`, por dia = `perDayCents`, parcelas antigas = `committedCents`). Skill `revisar-plano`: seção 2a "Quanto posso gastar" e gatilhos novos na description. Teste em `packages/mcp/test/plan-tools.test.ts` (fixture com os campos novos, `listTools` do `get_budget_status`, mês fechado com `perDayCents` null e rótulo de `uncapped` saneado). `pnpm check` ok; 70 testes do mcp passam.
- **Tool alterada (QA, `docs/arquitetura/mcp-tools.md`):** `get_budget_status({ month? }) → { month, today, dayOfMonth, daysInMonth, counts, items[{ budgetId, target, limitCents, spentCents, committedCents, newSpentCents, expectedCents, remainingCents, usedRatio, daysLeft, perDayCents|null, status, reason }], freeTotalCents, uncapped[{ category{id,label,parentLabel}, cents, count }], uncategorizedCents }`. Nenhuma tool nova.
- **Pendências:** atualizar a linha de `get_budget_status` em `docs/arquitetura/mcp-tools.md` (fora do território desta tarefa). `uncapped` vai inteira (limitada pelo nº de categorias de despesa).
- **Candidatos à memória:** nenhum novo.

---

## [ui-ux] Tarefa 3: spec de "Quanto ainda posso gastar", textura das parcelas e "Sem limite"

- **Feito:** `docs/ux/telas/visao-geral.md` (§ "Quanto ainda posso gastar (Etapa 06)" substitui "Metas do mês": desktop 1280, celular 390 com um card por limite, estados corrente/fechado/futuro/sem limites/erro, rodapé "Sem limite"); `docs/ux/telas/plano.md` (`BudgetRow` com destaque "pode gastar", apoio "≈ R$ X/dia", linha "já foi", "livre R$ X" no h3 de categorias, seção `#sem-limite`, wireframes refeitos); `docs/ux/design-system.md` §5.14 (segmento "parcelas antigas": listras 45° em `card` via `<pattern>` + `clipPath` + fresta de 2 px, só atributos SVG; legenda; tabela de textos do destaque).
- **Decisões:** home mostra até **5 limites no desktop e 4 no celular** (card inteiro acima da dobra em 1280×800; categorias/faturas descem, troca consciente), categorias e entidades misturadas na ordem da API; "Ver os N limites no plano →" no rodapé. Destaque = rótulo + valor (`text-lg`/600 desktop, `text-2xl`/600 no card do celular), nunca verde. Mês fechado: "Como fecharam os limites" / "sobraram" / "passou do teto"; futuro: "Quanto vou poder gastar", só parcelas. Sem limites no mês → card some (como antes); erro → agora mostra erro de seção. "Sem categoria" (`uncategorizedCents`) entra na lista "Sem limite" pela posição do valor. Atenção por ritmo: "· acima do ritmo de hoje (R$ X)" vai para o fim do "já foi". Legenda sem "·" (flex-wrap). Contraste listra `card` × `meter-*`: ≥ 3,6:1 nos dois temas (sem token novo).
- **Pendências:** frontend (tarefa 4) implementa layouts `home`/`stacked`/`wide`, `useId` saneado para `url(#…)`. Pré-existente, baixo: no hover da linha o trilho vira `border` e `meter-attention` (claro) / `meter-ok` e `meter-over` (escuro) caem para 2,8–3,0:1 contra ele.
- **Candidatos à memória:** textura de parcelas = listras `card` 2/6 px a 45° sobre o preenchimento do status, recortadas por `clipPath` (sem `rx` no retângulo da textura); contraste herdado dos `meter-*` × `card`. Separadores "·" em linhas que quebram no celular viram `flex-wrap` com gap.

---

## [frontend] Tarefa 4: "Quanto ainda posso gastar" na home e no Plano

- **Feito:** `apps/web/src/components/budget.tsx` (`BudgetMeter` com segmento de parcelas: `<pattern>` 45° + `clipPath` com a forma do preenchimento + fresta, ids por `useId` saneado; `HatchSwatch`; `BudgetRow` layouts `wide`/`home`/`stacked` (+`card`) com destaque "pode gastar"/"passou do teto"/"sobraram", apoio "≈ R$ X/dia"/"último dia do mês"/"chegou ao teto", "já foi" com parcelas + novas/estornos e "acima do ritmo de hoje"; `aria-label` começando pelo destaque; `uncappedRows` intercala "Sem categoria"). `routes/overview.tsx`: card `SpendableCard` (todos os limites, 5 desktop/4 celular, total livre/sobrou, legenda, rodapé "Sem limite" top 3 + "ver todas", celular com card por limite e card "Sem limite"; estados corrente/fechado/futuro, carregando e erro de seção). `routes/plan.tsx`: linhas novas, "livre/sobrou R$ X" no h3 de categorias, 2ª linha da legenda com a amostra, seção `#sem-limite` (foco no h3). `shell.tsx`: com hash que existe na tela, não rouba o foco para o h1 ao trocar de seção. `styles.css`: h3 com `tabindex=-1` sem anel. e2e `plan.e2e.ts` atualizado (título do card, "passou do teto", "Sem limite").
- **Verificado:** `pnpm check` ok; build ok; e2e plan/sync/shell 8/8. Telas em 1280 e 390, claro e escuro, com dados fictícios (parcelas 2/10, 3/10, 2/6, 1/4) em mês corrente, fechado e futuro; sem overflow, sem erro de console/CSP.
- **Rotas para QA/ui-ux:** `/` (card "Quanto ainda posso gastar", `section[aria-labelledby="limites-titulo"]`, antes `metas-home-titulo`), `/plano` e `/plano?mes=…#sem-limite`.
- **Decisões:** no layout `home` as peças do "já foi" ficam em `flex-wrap` sem "·"; no `wide` o "·" vai colado ao trecho seguinte (` `). Alertas escondidos com estourado viram "(mais N com alerta)". Mês futuro: a barra usa `spentCents` como parcelas (spec).
- **Pendências:** nenhuma de código. A ordem do "Sem limite" vem da API (só "Sem categoria" é intercalado na web).
- **Candidatos à memória:** `useFocusTitleOnSectionChange` (shell) foca o h1 num rAF depois dos efeitos da tela: navegar para outra seção com `hash` precisa que o shell respeite a âncora (feito). `useId` do React 19 gera `_r_6_`; saneado para `[A-Za-z0-9_-]` serve em `url(#…)`.

---

## [cybersecurity] Revisão rápida de fechamento (diff desde e462402)

- **Feito:** revisados contrato/serviço `budgets.status`, `reports.ts` (parcela no select), tool `get_budget_status`, skill `revisar-plano`, `budget.tsx`/`overview.tsx`/`plan.tsx`/`shell.tsx`, docs de UX, plano e journal. Sem dependência nova (sem `pnpm audit`).
- **Resultado:** nenhum crítico/alto/médio. Superfície inalterada (rota segue `authenticated`, só campos de leitura). `uncapped` saneado por `sanitizeName`, campo a campo; web só JSX, ids SVG de `useId` filtrados; hash usado só em `getElementById` ou comparado a constantes. Exemplos e testes fictícios; nenhum UUID novo.
- **Backlog:** E6-B1 (baixo, pré-existente): contagem real "5 séries de parcelas" em `docs/produto/regras-de-negocio.md:13`. Registrado em `docs/seguranca/modelo-de-ameacas.md`.
- **Candidatos à memória:** nenhum novo.

---

## [qa] Fechamento: `pnpm test:etapa` verde (40,2 s)

- **Feito:** domínio já cobria as fronteiras pedidas (por dia no dia 1/último dia/estouro → null, 1/N nova × k/N antiga, livre sem entidade nem negativos, sem limite sem categoria com teto nem transferência): nada novo. API (`apps/api/test/plan-api.test.ts`, +2): parcela k≥2 em mês **fechado** (jul) e **futuro** (nov) → `committedCents`, `perDayCents` null, `daysLeft` 0/30; `reports.monthly`/`overview`/`planHistory` com e sem `installment_*` (zerados no banco via `withOperation`) dão resultado idêntico, com âncora de R$ 300 conferida à mão. MCP→API real (`apps/api/test/plan-mcp.test.ts`): campos novos atravessam o output schema (`freeTotalCents`, `uncapped`, `uncategorizedCents`, `daysLeft` 1, `perDayCents`). e2e novo `apps/web/e2e/spendable.e2e.ts` (390 e 1280): mês **corrente** com `budgets/status` e `budgets` simulados e validados pelo contrato; card "Quanto ainda posso gastar", os 4 limites (categoria + entidade, estourados), "pode gastar", "≈ R$ X/dia", "Livre nos limites", 1 segmento listrado (só a meta com parcela), link "ver todas"/"Ver todas (5) no plano →" → `/plano?mes=…#sem-limite` com foco no h3, lista completa com "Sem categoria"; sem erro de console/CSP nem estouro horizontal.
- **Resultado:** domain 1158, mcp 70, contracts 12, web unit 35, api 299 (+20 opt-in), e2e 17. Nenhum bug de produto. Sem órfãos de `main.ts`.
- **Lacunas aceitas:** mês corrente na tela só com mock (o relógio do servidor de e2e é o real); o fio API real → tela fica com `plan.e2e.ts` (mês fechado). Sem e2e de mês futuro na home e do "Ver os N limites" (> 5 metas): regra no domínio/API, texto trivial na web.
- **Candidatos à memória:** e2e de estado "mês corrente" sem depender do relógio: simular `budgets/status` com `month`/`today` do mês das fixtures (a web deriva o estado de `data.month` × `data.today`); simular junto `GET /api/budgets`, senão `/plano` sem plano/metas/Caixinha mostra só o convite "Nenhum plano ainda". No card, `svg pattern` também aparece na legenda e no "já foi": contar `rect[clip-path][fill^="url(#"]` para o segmento da barra.

---

## [ui-ux] Revisão visual de fechamento (home e Plano)

- **Feito:** build no scratchpad + API própria (porta 24961, PGlite em memória, fixtures sintéticas), `budgets/status` e `budgets` simulados com 8 limites fictícios (estourado, atenção por uso e por ritmo, só parcelas, estorno, removido, entidade de nome longo) validados pelo contrato. Home e `/plano` em 1280×800, 390×844 e 320, claro e escuro, mês corrente/fechado/futuro, mais último dia, só entidade, sem "Sem limite", todos estourados, carregando, erro e `#sem-limite`; escala de cinza por CDP (`achromatopsia`). Sem estouro horizontal, sem erro de console/CSP, alvos ≥ 44 no celular.
- **Resultado:** nenhum bloqueante nem alto. Listras das parcelas se distinguem em cinza nos dois temas (contraste listra × preenchimento confere com o §5.14). Médios: (M1) teto exato (`spent = limit`) mostra badge "Estourou" ao lado de "pode gastar R$ 0,00 · chegou ao teto"; (M2) `/plano?mes=…#sem-limite` aberto direto (recarregar, link salvo) rola o h3 para y=0, sob o header fixo do celular (`scroll-mt-20` está no `div`, mas o `scrollIntoView` é no h3); pelo clique da home fica certo. Baixos: card da home termina em y≈826 em 1280×800 (spec ~750; rodapé visível); legenda "o livre soma só as categorias" no mês fechado, onde o total se chama "Sobrou"; spec ainda com "·" no "já foi" do layout `home` e "(mais N em atenção)" onde o código diz "com alerta".
- **Pendências:** decidir M1 (texto do badge ou do destaque) e M2 (frontend); acertar a spec nos baixos de texto.
- **Candidatos à memória:** escala de cinza na revisão via `Emulation.setEmulatedVisionDeficiency {type:'achromatopsia'}` (CDP), sem mexer na CSP; screenshot de elemento/página inteira no celular pinta header e barra fixos no meio da imagem (artefato, não bug); ~50 contextos em 90 s estouram o rate limit geral da API (429), refazer os que falharam depois de 1 min.

---

## [frontend] Ajustes da revisão visual (M1, M2, baixos)

- **Feito:** (M1) badge diz "No teto" quando `over` e `remainingCents = 0`, mantendo ícone/cor de estouro; também no `aria-label` (`budgetStatusLabel` em `components/badges.tsx`). (M2) `scroll-mt-20` no h3 `#sem-limite-titulo` e no h2 `#metas-titulo`, que recebem o `scrollIntoView`. Layout `home`: "acima do ritmo (R$ X)". Legenda: "o total soma só as categorias".
- **Validação:** `biome check` + typecheck do web ok; build ok; e2e `spendable` e `plan` 4/4. Sem órfãos.
- **Pendências:** nenhuma.

---

## [ui-ux] Specs acertadas com as decisões da revisão de fechamento

- **Feito:** `docs/ux/telas/visao-geral.md` (§ Quanto ainda posso gastar: badge "No teto" na coluna de status, no resumo do destaque, nos estados e nos critérios; legenda "o total soma só as categorias"; "já foi" do layout `home` em `flex-wrap` sem "·", wireframe incluído; "acima do ritmo (R$ X)" no `home`; "(mais N com alerta)"; conta da dobra refeita com linhas de ~68 px: linhas até y≈750, rodapé cruza a dobra em y≈825, aceito). `docs/ux/design-system.md` §5.14 (regra "No teto", tabela do destaque, junção das peças do "já foi" por layout `wide`/`home`/`stacked`, forma curta do ritmo) e uma linha nova no catálogo de badges §5.9 (Meta **No teto**, `CircleAlert`, `danger-soft`/`danger`).
- **Decisões:** "No teto" é só apresentação (`over` + `remainingCents = 0`, mês corrente); status, ordem e contagens da API não mudam. "com alerta" vale sempre no link do plano (cobre estourado, no teto e atenção).
- **Pendências:** `docs/ux/telas/plano.md:193` ainda mapeia `over → Estourou` sem citar "No teto" (fora do escopo pedido; o §5.14 já cobre). M2 (`#sem-limite` sob o header fixo) segue com o frontend.
- **Candidatos à memória:** conta de dobra deve usar alturas medidas (linha `home` ≈ 68 px: `py-2` + `text-lg` 26 + gap 4 + `text-sm` 20), não estimadas.

---

## [curador] Fechamento

- **especialista-financeiro:** entrou regra de teto (parcela k>=2 consome o teto, 1/N e compra nova, estorno, pai+filha conta so o pai, `freeWithinBudgetsCents` exige categorias).
- **backend:** entrou armadilha do `summaryTransactions` (campo novo precisa entrar no select).
- **frontend:** entraram ids `useId` saneados em SVG, foco x hash no shell + `scroll-mt` no alvo do scrollIntoView, `flex-wrap` no lugar de "·", "No teto".
- **ui-ux:** entraram escala de cinza via CDP e conta de dobra com alturas medidas.
- **qa:** entrou receita de e2e de mes corrente com mocks (`budgets/status` + `budgets`) e contagem do segmento listrado.
- **orquestrador:** entrou decisao de produto (parcelas separadas do teto). **arquiteto:** roadmap atualizado (06 Limites visiveis feita; 07-11 renumeradas), linha antiga removida.
- **Descartados:** uma decisão financeira pessoal (fora do escopo do software); baixos de texto da spec e M1/M2 (resolvidos no codigo/spec); rate limit 429 e processos orfaos (ja registrados); cybersecurity/mcp (nada novo).
- **Recomendacoes de doc:** documentar em `docs/produto/regras-de-negocio.md` §7.G as regras de parcelas/teto (pendencia do especialista-financeiro, se ainda nao feita); `docs/ux/telas/plano.md:193` ainda mapeia `over -> Estourou` sem "No teto".
