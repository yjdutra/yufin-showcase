# Etapa 04: Plano e metas (+ teste do MeuPluggy)

**Status:** concluída em 2026-10-01 (ref de início `7a9a8bc`).

## Entregue

- **Banco (migration 0007):** `plans`, `budgets`, `savings_goals`, `accounts.kind = 'savings'` e conta "Caixinha" (ADR 0016).
- **Domínio:** `packages/domain/src/plan/` (teto em vigor, status e ritmo, progresso da Caixinha com marcos e previsões), `expensesByMerchant` no resumo e reconhecimento das linhas de Caixinha como reserva.
- **API:** 10 endpoints (plano, histórico, metas, status, Caixinha, saldo manual).
- **MCP:** 10 tools novas (43 no total); skill nova `/revisar-plano`; `/atualizar-financas` ganhou o passo "Metas e Caixinha".
- **Web:** tela `/plano` (metas do mês com ritmo, Caixinha com marcos, fase e regras, histórico), card "Metas do mês" na home, item Plano no menu e na barra inferior.
- **Teste do MeuPluggy:** `pnpm pluggy:setup` e `pnpm pluggy:spike` prontos; falta rodar com as credenciais do Yuri.
- **Gates:** `pnpm test:etapa` verde; segurança sem crítico/alto/médio; revisão visual sem bloqueante (médios corrigidos).

## Resultado do teste do MeuPluggy (2026-10-01)

Só conclusões e proporções (E4-B2). Período comparado: jun–set/2026, Pluggy × CSV do Nubank.

- **Conexão:** item MeuPluggy com status `UPDATED`; conta corrente, cartão, 12 faturas (com total, vencimento e fechamento) e as Caixinhas (investimentos de renda fixa, com saldo e data).
- **Conta corrente:** 100% dos lançamentos casam por valor; ~97% também pela data exata (o resto com ±1 dia). Já traz lançamentos mais novos que os arquivos.
- **Cartão:** ~94% casam exatamente por data + valor usando `creditCardMetadata.billPostDate` (a `date` do Pluggy vem ~1 dia depois). As sobras (~6%) são as linhas especiais: Pix no crédito (parcelado ou não), encargos, IOF e estornos. O Pluggy marca o Pix no crédito como categoria "Transfers", e parcelas trazem `installmentNumber`/`totalInstallments`; a maioria dos lançamentos do cartão traz `billId`.
- **Endpoints:** `/transactions` v1 já responde 410; usar `/v2/transactions` (cursor `after`, filtros `dateFrom`/`dateTo`).
- **Decisão:** aprovado. A etapa 05 é a sincronização diária automática.

## Dívidas

- Histórico sem plano mostra meses vazios antes da primeira meta (médio de UX; some quando o plano existe).
- Barra inferior apertada em 320 px (baixo).
- Prompt MCP de revisão mensal e resources MCP continuam no backlog.
- Linhas de Caixinha já importadas com títulos novos continuam `other` até reclassificar; confirmar o título real (P15–P17 em `regras-de-negocio.md`).

## Contexto

Com os dados de jun a set organizados, o Claude montou um plano financeiro para o Yuri sair do ciclo do Pix no crédito. O plano hoje vive só num arquivo local, fora do git.

O Yuri pediu três coisas:

1. **Metas mensais**, por **categoria** e por **entidade**. Exemplo fictício: Mercado R$ 900; Padaria Exemplo R$ 150.
2. **Ver o plano dentro do YuFin**, com o andamento das metas. O plano vai mudar depois de conversas que o Yuri ainda vai ter. Quem ajusta é o Claude, pelo chat.
3. **Atualização automática** com o Nubank. Decisão: testar antes o **MeuPluggy**, que é Open Finance e grátis para uso pessoal. A sincronização de verdade vira a próxima etapa, se o teste passar.

**Decisão nova do Yuri:** o colchão é a **Caixinha do Nubank**, com uma meta total e **marcos**: cada marco tira um gasto fixo do Pix no crédito (ex. fictício: R$ 1.000 → "a conta de luz sai do Pix no crédito"). Os valores reais ficam só no banco de produção, carregados pelo MCP.

**Critério de pronto**

- **Pelo Claude (MCP):** o Yuri diz no chat "mercado 900 a partir de novembro", "Padaria Exemplo no máximo 150" ou "mudei o plano: …". O Claude ajusta, com desfazer. Na resposta a cada atualização de extratos, o Claude inclui o andamento das metas.
- **Na web, tela nova "Plano"** (desktop primeiro, 1280×800; celular em 390×844). Mostra:
  - a fase atual e as regras do plano;
  - as metas do mês: gasto × teto, com o ritmo do mês (ok, atenção ou estourou);
  - a Caixinha rumo à meta, com os marcos;
  - o histórico mês a mês: metas atingidas ou estouradas, quanto foi guardado e o custo do Pix no crédito.
- **Na home:** um card "Metas do mês" com o que estiver em atenção ou estourado.
- **Teste do MeuPluggy:** um relatório que compara um mês do Pluggy com o CSV já importado, para decidir se a etapa 05 é a sincronização automática.

## Desenho técnico

### Modelo de dados (migration `0007_plan`; toda tabela termina com `yufin_attach_audit` e entra em `UNDOABLE_TABLES`, em `apps/api/src/services/undo.ts`)

**`budgets`: teto mensal**
- O alvo é `target_type` (`category` | `merchant`) + `category_id` | `merchant_id`. Um CHECK garante que exatamente um dos dois está preenchido.
- `amount_cents`, `month_from` (AAAA-MM), `month_to` (nulo = sem fim) e `notes`.
- **Teto em vigor no mês M:** a linha mais recente com `month_from ≤ M ≤ month_to`. Com isso:
  - "a partir de novembro" fecha a linha anterior em outubro e cria uma nova;
  - "só em dezembro" cria uma linha com `month_from = month_to = dez`, que tem precedência por ser a mais específica.
- **Categoria pai:** o teto soma as filhas.
- **Teto de entidade:** conta só os lançamentos da entidade. Pode coexistir com o teto da categoria dela; são duas visões independentes.

**`savings_goals`: meta de guardar**
- Campos: `name` ("Caixinha"), `account_id` (conta do tipo `savings`), `target_cents`, `target_date` (opcional) e `milestones` jsonb (`[{cents, label}]`).

**`accounts.kind`** ganha `savings`. A migration altera o `accounts_kind_check` e cria a conta "Caixinha".
- **Saldo da Caixinha** = último `balance_snapshot` + o líquido das linhas `lineClass = 'reserve'` da conta corrente depois dessa data. Aplicação soma; resgate subtrai.
- O snapshot (`source = 'manual'`) é informado pelo Claude ("minha caixinha tem R$ X"). O rendimento entra a cada novo snapshot. No futuro, o Pluggy também traz o saldo dos investimentos.

**`plans`: o plano em si**
- Uma linha ativa, editada inteira pelo Claude. Os campos são estruturados, **não markdown**: a web renderiza texto puro, sem HTML injetado.
- `title`, `summary`, `started_on`, `rules: string[]`, `phases: [{title, description, status: done|current|next}]` e `notes`.
- **Histórico:** sai do `audit_log`. A web mostra "atualizado em dd/mm".

### Domínio (`packages/domain/src/plan/`, puro)

- `resolveBudget(budgets, month)`.
- `budgetStatus({ teto, gasto, dia, diasNoMês })` devolve `% usado`, `ritmo esperado = teto × dia/diasNoMês` e o status:
  - `ok`;
  - `attention`: 80% do teto ou acima do ritmo;
  - `over`: 100% do teto.
  - Mês fechado: só `achieved` ou `over`.
- `savingsProgress(snapshot, reserveFlows, goal)` devolve o saldo, o % da meta, o próximo marco e o ETA pela média guardada nos últimos 3 meses.
- **Gasto por categoria e por entidade:** reaproveita `monthlySummary` (`packages/domain/src/reports/monthly-summary.ts`). Só `regular`, estorno abate, mês pela data. Falta acrescentar o agrupamento por entidade sem o corte em top 10.
- **Linhas da Caixinha:** além de `RESGATE RDB` e `APLICACAO RDB` (`packages/domain/src/import/normalize.ts`, `classify.ts`), reconhecer variações de "Caixinha" e "Dinheiro guardado/resgatado" como `reserve` (transferência). O texto real será confirmado na próxima importação.

### API e MCP

O padrão é o de merchants:
- contrato: `packages/contracts/src/endpoints/merchants.ts`;
- rota: `apps/api/src/routes/categories.ts`, com `registerEndpoint`;
- serviço: `runMutation` (`apps/api/src/services/mutation.ts`);
- tool: `defineTool` (`packages/mcp/src/tools/merchants.ts`).

| API | Tool MCP |
|---|---|
| `GET/PUT /api/plan` | `get_plan`, `update_plan` (substitui inteiro, `dryRun`) |
| `GET/POST /api/budgets`, `DELETE /api/budgets/:id` | `list_budgets`, `set_budget` (alvo por id, valor em reais, `fromMonth`, `onlyThisMonth`, `dryRun`), `delete_budget` |
| `GET /api/budgets/status?month=` | `get_budget_status` |
| `GET/PUT /api/savings-goals`, `POST /api/accounts/:id/balance` | `get_savings_progress`, `set_savings_goal`, `set_account_balance` |
| `GET /api/plan/history?months=` | `get_plan_history`: por mês, gastos, sobra, guardado, custo do Pix no crédito e metas atingidas ou estouradas |

- Todas as respostas são montadas campo a campo, sem espalhar o objeto da API. Os testes usam `listTools()` (lição do bug do `get_pix_credit_cost`).
- **Skills:**
  - `atualizar-financas` ganha um passo final com o andamento das metas e da Caixinha;
  - skill nova `/revisar-plano`: revisão mensal e ajuste do plano depois de uma conversa.

### Web (`apps/web`)

- **Rota `/plano`** (`apps/web/src/router.tsx` + `routes/plan.tsx`), com o item "Plano" no menu (`components/shell.tsx`).
- **Desktop:** coluna principal com "Metas do mês" e a Caixinha; coluna lateral com a fase atual e as regras; histórico embaixo.
- **Celular:** os blocos empilhados.
- **Metas do mês:**
  - reaproveita `Bar` e `CategoryChip` (`routes/overview.tsx`, `components/category.tsx`);
  - marca vertical do ritmo do dia;
  - status sempre com palavra e ícone, nunca só a cor.
- **Caixinha:** barra até a meta com os marcos e o ETA.
- **Histórico:** tabela no desktop, cards no celular. Custo do Pix no crédito em magenta (`--interest`).
- **Home:** card "Metas do mês" mostrando só o que está em atenção ou estourado, com link para `/plano`.
- **A web é só leitura nesta etapa:** quem edita é o Claude, que é o canal preferido do Yuri.
- **CSP:** sem Radix Dialog/Select; Recharts direto com `var(--token)`.

### Teste do MeuPluggy (trilha paralela, sem tocar em produção)

- **`pnpm pluggy:setup`:** pede o Client ID e o Secret **com entrada oculta**, sem eco e sem passar pelo chat. Grava em `.env.local`, que está no gitignore e cujo Read o Claude já tem bloqueado.
- **`pnpm pluggy:spike <itemId>`:**
  1. autentica em `api.pluggy.ai`;
  2. baixa contas, transações (conta e cartão), faturas e investimentos (Caixinha);
  3. grava tudo em `docs/extratos/pluggy/` (fora do git);
  4. imprime só contagens e somas por mês, comparadas com o que o YuFin tem: lançamentos que batem, lançamentos que faltam, como aparece o Pix no crédito e se as descrições casam com as entidades.
- O resultado vai para `docs/etapas/etapa-04.md`, com a decisão sobre a etapa 05.

## Tarefas

| # | Onda | Agente | Entrega | Dep. |
|---|---|---|---|---|
| 1 | 0 | arquiteto | ADR 0016 (plano, metas, Caixinha); roadmap renumerado | — |
| 2 | 0 | backend | **Contratos primeiro** (`packages/contracts/src/endpoints/{plan,budgets,savings}.ts`) | — |
| 3 | 1 | especialista-financeiro | `packages/domain/src/plan/*`, agrupamento por entidade no resumo, linhas da Caixinha; skill `regras-financeiras` §7 atualizada | — |
| 4 | 1 | backend | Migration 0007, schema, serviços, rotas, `undo.ts` | 2 |
| 5 | 1 | ui-ux | `docs/ux/telas/plano.md` e o card da home | — |
| 6 | 1 | devops | `pluggy:setup` e `pluggy:spike` (scripts locais) | — |
| 7 | 2 | mcp | Tools, `docs/arquitetura/mcp-tools.md`, skills `atualizar-financas` e `revisar-plano` | 2 |
| 8 | 2 | frontend | `/plano`, card da home, item no menu | 2, 5 |
| 9 | 2 | backend | Integrar o domínio (3) aos serviços | 3, 4 |
| G | 3 | qa + cybersecurity (rápido) + ui-ux → curador | Fechamento, deploy, carga do plano real | 1–9 |

Durante a execução, só `pnpm check`. Todo exemplo em docs, testes e journal usa **dados fictícios**.

**Depois do deploy, o Claude carrega o plano real pelo MCP:**
- regras, fases e tetos da Fase 1;
- a Caixinha com a meta e os marcos;
- o saldo atual da Caixinha, que o Yuri informa.

## Testes de fechamento

- **Domínio:**
  - resolução do teto: a partir de um mês, só um mês e sobreposição;
  - status e ritmo nas fronteiras de 80%, 100%, dia 1 e último dia;
  - teto da categoria pai soma as filhas;
  - estorno abate;
  - transferência e Caixinha não contam como gasto;
  - progresso da Caixinha com snapshot e fluxos antes e depois dele;
  - ETA com média zero = sem previsão.
- **API (PGlite):**
  - `set_budget` "a partir de" fecha a linha anterior, e o undo restaura;
  - `update_plan` com undo;
  - status do mês com dados sintéticos;
  - `UNDOABLE_TABLES` cobre as tabelas novas.
- **MCP:** `listTools()` + a sequência `set_budget` → `get_budget_status` → `update_plan` → `get_plan`.
- **e2e:** `/plano` e o card da home em 1280 e 390, sem erro de console nem de CSP.

## Pontos de atenção de segurança

- Texto do plano renderizado como texto puro, sem `dangerouslySetInnerHTML`.
- O Pluggy Secret nunca aparece em log, chat ou git. A saída do spike mostra só contagens e somas.
- Dados do Pluggy só em `docs/extratos/`.

## O que o Yuri faz

1. **Agora:** criar a conta do MeuPluggy (instruções já enviadas) e mandar o ID da conexão.
2. **Quando eu avisar:** rodar `pnpm pluggy:setup`. Ele pede a chave sem mostrá-la na tela.
3. **Depois do deploy:** dizer o saldo atual da Caixinha e abrir "Plano" na web.

## Decisões tomadas por mim (sem bloquear)

- A web só mostra o plano e as metas; quem edita é o Claude, pelo chat.
- Alerta de atenção a partir de 80% do teto ou quando o gasto passa do ritmo do mês.
- Teto de entidade e teto da categoria dela são independentes; um gasto pode contar nos dois.

## Ao aprovar

1. Gravar este plano em `docs/etapas/etapa-04.md`.
2. Criar o journal `etapa-04.md` com a ref `7a9a8bc`.
3. Renumerar o roadmap:

   | Nº | Etapa |
   |---|---|
   | 04 | Plano e metas (absorve as antigas 08 Orçamentos e parte da 07) |
   | 05 | Sincronização automática (MeuPluggy), se o teste passar |
   | 06 | Faturas, parcelamentos e limite |
   | 07 | Gastos fixos |
   | 08 | Juros e encargos |
   | 09 | Projeção e saída do crédito |
   | 10 | Polimento |

4. Disparar a Onda 0.
