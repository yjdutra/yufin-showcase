# ADR 0016 — Plano financeiro estruturado, metas mensais com vigência e Caixinha como conta `savings`

Status: **Aceito**, 2026-10-01 · Etapa 04 · Complementa os ADRs 0012 e 0015

## Contexto

Com os gastos organizados (ADR 0015), o Claude montou um plano para o Yuri sair do ciclo do Pix no crédito, mas ele vive num arquivo local. O Yuri quer tetos mensais por categoria e por entidade, ver o plano e o andamento no YuFin e acompanhar a Caixinha do Nubank rumo a uma meta com marcos. Quem altera é o Claude, pelo chat, com frequência. A sincronização automática (MeuPluggy) ainda não foi testada com dados reais.

## Decisão

- **Tabelas** (migration `0007_plan`; UUIDv7, `version`, `deleted_at`, `yufin_attach_audit` e `UNDOABLE_TABLES`):
  - `plans(title, summary, started_on, rules jsonb, phases jsonb, notes?)`: **uma linha viva** (índice único parcial). Campos **estruturados, sem markdown**: `rules: string[]` e `phases: [{title, description, status done|current|next}]`, com limites e no máximo uma fase `current` (Zod). `PUT /api/plan` substitui inteiro (`dryRun`). O histórico é o `audit_log`; "atualizado em" é o `updated_at`.
  - `budgets(target_type category|merchant, category_id?, merchant_id?, amount_cents ≥ 0, month_from, month_to?, notes?)`: CHECK de exatamente um alvo, coerente com `target_type`; meses em texto `AAAA-MM` (regex; ordena como texto), `month_to` nulo = sem fim. Categoria-alvo de `kind` `expense` ou `fee`.
  - `savings_goals(name, account_id → conta savings, target_cents > 0, target_date?, milestones jsonb [{cents, label}])`: uma meta viva por conta; marcos crescentes e ≤ meta.
  - `accounts.kind` ganha `savings`. A migration cria a conta "Caixinha" numa operação `system` (`plan.seed`, como o `categories.seed` da 0006).
- **Teto em vigor no mês M** (`resolveBudget`, domínio): entre as linhas vivas do alvo com `month_from ≤ M ≤ month_to`, vence a **mais específica** (menor janela; sem fim = infinita) e, no empate, a **mais recente** (`month_from`, depois `id`). O serviço nunca reescreve mês passado: "a partir de M" fecha em M−1 a linha que começou antes, apaga as não pontuais que começam em M ou depois e cria a nova (ou atualiza a que começa em M); "só em M" cria ou atualiza a linha pontual. Uma operação, com undo.
- **Gasto** = o de `monthlySummary` (só `regular`, estorno abate, mês pela data do lançamento). Categoria pai soma as filhas; teto de entidade é **independente** do da categoria. `budgetStatus`: `ok`, `attention` (≥ 80% ou acima do ritmo `teto × dia ÷ dias do mês`), `over` (≥ 100%); mês fechado só `achieved` ou `over`.
- **Saldo da Caixinha** (`savingsBalance`, domínio) = último snapshot vivo da conta `savings` − Σ `amount_cents` das linhas `line_class = 'reserve'` da conta corrente **com data posterior** ao snapshot (a aplicação é negativa na corrente e soma na Caixinha). As linhas `reserve` seguem `transfer` sem par: fora dos gastos, e o consolidado fecha. Snapshot `source = 'manual'`, gravado pelo Claude quando o Yuri informa o saldo (`POST /api/accounts/:id/balance`); o rendimento entra a cada snapshot. `GET /api/accounts` usa a mesma função para `savings`.
- **Histórico do plano** (`GET /api/plan/history`) é derivado na leitura: gastos, sobra, guardado, custo do Pix no crédito e metas pelo teto que vigorava em cada mês.
- **Superfícies:** cada endpoint nasce com sua tool MCP. A **web é só leitura nesta etapa** (`/plano` e card na home), com texto puro, nunca `dangerouslySetInnerHTML`.
- **MeuPluggy é spike local antes de sincronizar:** scripts `pluggy:setup`/`pluggy:spike` na máquina do Yuri, credenciais fora do git, dados só em `docs/extratos/pluggy/`, saída só com contagens e somas. Nada entra no serviço, no schema ou no Railway. A sincronização (etapa 05), se aprovada, terá ADR próprio (credencial em produção, idempotência e dedupe contra o CSV).

## Alternativas descartadas

- **Plano em markdown**: exige sanitizar HTML e não mostra fase atual e regras como blocos.
- **Tabela `plan_versions`**: duplica o `audit_log`.
- **Uma linha de teto por mês**: "a partir de" viraria N inserts, e teto sem fim seria impossível.
- **Teto sem vigência**: reescreveria o histórico dos meses fechados.
- **Perna espelhada na conta `savings` na importação**: mexe na importação idempotente (ADR 0013) sem extrato da Caixinha para conferir.
- **Saldo da Caixinha só por snapshot**: fica velho entre um snapshot e outro.

## Consequências

- Importação e `category_rules.account_kind` usam `StatementAccountKindSchema` (`checking | credit_card`); `imports.create` recusa conta `savings`.
- Todas as linhas `reserve` vão para a **única** conta `savings`; mais de uma Caixinha exigiria mapear linha → conta (backlog).
- Linha com a mesma data do snapshot conta como já incluída: o Claude informa o saldo depois de importar o extrato do dia.
- `merchants.merge` passa a mover os `budgets` da origem para o alvo na mesma operação (cobrir em teste de API).
- Testes que contam contas precisam considerar a Caixinha semeada pela migration.
