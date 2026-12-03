# Tools do MCP

Atualizado em 2026-10-01 (Etapa 05, sincronização com o MeuPluggy). Catálogo das tools, resources e prompts expostos em `/mcp` pelo pacote `packages/mcp`. Cada tool é um adaptador fino sobre um endpoint de `packages/contracts`. O canal `mcp` da auditoria vem da credencial (ADR 0008).

Convenções que valem para todas as tools:

- A saída vem sempre como `structuredContent`, validado contra o `outputSchema`. `content[0].text` traz o JSON do mesmo objeto.
- Um erro volta com `isError: true` e `{ error: { code, message, hint?, issues? } }`. A mensagem é saneada e o `hint` é um texto fixo nosso: primeiro por código da API (`UNDO_CONFLICT`, `TRANSFER_LINKED`, `IMPORT_*`…), depois por status HTTP. Um erro inesperado vira `INTERNAL`, sem a mensagem original. Erros de uso detectados na própria tool (`ToolInputError`: `INVALID_AMOUNT`, `EXPECTED_COUNT_REQUIRED`, `EXPECTED_COUNT_MISMATCH`) seguem o mesmo formato e não chamam a API. Marco B acrescentou dicas para `CATEGORY_*`, `CATEGORIZE_INVALID`, `MERCHANT_MERGE_INVALID`, `EXPECTED_COUNT_MISMATCH` e `BULK_LIMIT_EXCEEDED`; a Etapa 04, para `BUDGET_TARGET_INVALID`, `SAVINGS_ACCOUNT_REQUIRED`, `SAVINGS_ACCOUNT_AMBIGUOUS` e `BALANCE_ACCOUNT_INVALID` (e o erro de uso `BUDGET_TARGET_REQUIRED`); a Etapa 05, para os `SyncErrorCode` (`SYNC_DISABLED` → "falta `pnpm prod:setup pluggy`", `PLUGGY_CONSENT_REQUIRED` → "renove em meu.pluggy.ai", `SYNC_RUNNING`, `PLUGGY_AUTH_FAILED`, `PLUGGY_UNAVAILABLE`, `PLUGGY_BAD_RESPONSE`, `SYNC_FAILED`). A busca da dica usa `Object.hasOwn` (`hintForErrorCode`), também reaproveitada por `get_sync_status`.
- Valores em centavos inteiros de BRL, salvo quando o parâmetro disser reais (sufixo `Reais`; convertido para centavos na borda, no máximo 2 casas decimais). Datas são civis (`YYYY-MM-DD`) em `America/Sao_Paulo`.
- **Texto de extrato** (de arquivo ou do Pluggy: descrição de lançamento, apelido e grafias de entidade, `sampleDescription`, padrão de regra, favorecido do Pix, avisos, nome de arquivo, `itemStatus` e códigos vindos do Pluggy) sai saneado por `sanitizeUntrustedText` (NFC, sem controle/zero-width/bidi, quebras colapsadas, ~200 caracteres) e o campo é documentado no `outputSchema` como dado não confiável. Não há tool para ler a descrição bruta (nem endpoint `GET /api/transactions/:id`).
- **Saída montada campo a campo**, nunca `...objeto` da API: o `outputSchema` vira JSON Schema com `additionalProperties: false`, e campo novo no contrato quebraria a validação no cliente. Os testes em memória chamam `listTools()` antes (o SDK v2 só valida a saída das tools já listadas).
- **Toda mutação devolve `operationId`**; `undo_operation` desfaz. A exceção é `revoke_web_sessions` (sem desfazer, dito na descrição).
- Anotações: `readOnlyHint` em toda leitura; `destructiveHint: true` em tool que apaga ou substitui dados existentes (`import_statements` substitui a fatura reexportada, `delete_transaction`, `unlink_transfer`, `undo_operation`, `revoke_web_sessions`, `delete_category`, `delete_category_rule`, `merge_merchants`, `update_plan`, `set_budget`, `delete_budget`, `set_savings_goal`); edição pontual e reversível (`update_*`, `link_transfer`, `set_account_balance`) fica `destructiveHint: false`.
- Paginação por cursor opaco: `cursor` na entrada, `nextCursor` (nulo no fim) na saída.
- Referências compactas: categoria = `{ id, label ("Grupo › Filha"), kind, systemKey }` (sem cor/ícone); entidade = `{ id, displayName (saneado), kind }`.
- Operações em massa: `bulk_update_merchants` e `merge_merchants` exigem `dryRun` explícito (prévia, depois grava); `apply_category_rules` tem `dryRun` padrão `true` e exige `expectedCount` (= `changed` da prévia) para gravar; `categorize_transactions` aceita `dryRun` para prever o alcance de `remember`.

## Tools

| Tool | Endpoint | Entrada (resumo) | Saída (resumo) | Anotações | Desde |
|---|---|---|---|---|---|
| `get_status` | `system.status` | `{}` | `StatusSchema` | read-only, idempotente | Etapa 01 |
| `revoke_web_sessions` | `auth.revokeSessions` (sempre `scope: 'all'`) | `{}` | `{ revoked }` | destrutiva, idempotente, sem desfazer | Etapa 02 |
| `list_accounts` | `accounts.list` | `{}` | `{ items: Account[] }` (sem `createdAt`; nome saneado) | read-only | Etapa 03 |
| `update_account` | `accounts.update` | `{ accountId, name?, isPrimary?: true, cycleStrategy?, dueDay?, closingOffsetDays?, creditLimitReais? }` | `{ account, operationId }` | idempotente | Etapa 03 |
| `import_statements` | `imports.create` (1 chamada por arquivo, em sequência) | `{ files: [{ fileName, content, dueDate?, accountId? }] (1–12), dryRun = false }` | `{ dryRun, files: FileResult[], totals }` | destrutiva, idempotente | Etapa 03 |
| `list_imports` | `imports.list` | `{ accountId?, cursor?, limit = 20 }` | `{ items: ImportBatch[], nextCursor }` | read-only | Etapa 03 |
| `list_invoices` | `invoices.list` | `{ accountId?, dueFrom?, dueTo? }` | `InvoiceListSchema` | read-only | Etapa 03 |
| `get_invoice` | `invoices.get` | `{ invoiceId }` | `InvoiceDetailSchema` (+ `previousId`, `nextId`) | read-only | Etapa 03 |
| `list_transactions` | `transactions.list` | `{ from?, to?, accountId?, invoiceId?, search?, kind?, categoryId?, uncategorized?, merchantId?, includeDeleted = false, cursor?, limit = 50 }` | `{ items: TransactionOut[], nextCursor }` | read-only | Etapa 03 (filtros de categoria/entidade no Marco B) |
| `categorize_transactions` | `transactions.categorize` | `{ items: [{ transactionIds[], categoryId\|null }] (≤ 100 grupos, ≤ 500 ids), remember = false, dryRun = false }` | `{ dryRun, transactions: TransactionOut[], changed, propagated, merchantsUpdated, rulesUpserted, operationId\|null }` | idempotente | Etapa 03 B |
| `update_transaction` | `transactions.update` | `{ transactionId, notes?: string\|null, kind?: 'regular'\|'debt_movement' }` | `{ transaction, operationId }` | idempotente | Etapa 03 |
| `delete_transaction` | `transactions.delete` | `{ transactionId }` | `{ transaction, operationId }` | destrutiva, idempotente | Etapa 03 |
| `link_transfer` | `transfers.link` | `{ transactionIdA, transactionIdB }` | `{ transferId, legs: [TransactionOut, TransactionOut], operationId }` | — | Etapa 03 |
| `unlink_transfer` | `transfers.unlink` | `{ transferId }` | `{ transferId, legs, operationId }` | destrutiva | Etapa 03 |
| `list_operations` | `operations.list` | `{ channel?, action? (prefixo), includeEmpty = false, cursor?, limit = 20 }` | `{ items: Operation[], nextCursor }` | read-only | Etapa 03 |
| `undo_operation` | `operations.undo` (prévia sempre; execução só com `expectedCount`) | `{ operationId, dryRun, expectedCount? }` | `{ dryRun, executed, operationId, undoOperationId, canUndo, affectedRows, reverted[], blockingOperations[] }` | destrutiva | Etapa 03 |
| `list_categories` | `categories.list` | `{ includeDeleted = false }` | `{ items: CategoryOut[] }` | read-only | Etapa 03 B |
| `create_category` | `categories.create` (+ `categories.list` para o rótulo, se filha) | `{ name, parentId?, kind?: 'expense'\|'income', color?, icon?, isEssential = false, sortOrder? }` | `{ category, operationId }` | — | Etapa 03 B |
| `update_category` | `categories.update` (+ `categories.list`, se filha) | `{ categoryId, name?, parentId?: id\|null, color?, icon?, isEssential?, sortOrder? }` | `{ category, operationId }` | idempotente | Etapa 03 B |
| `delete_category` | `categories.delete` (+ `categories.list`, se filha) | `{ categoryId, reassignTo? }` | `{ category, operationId, transactionsAffected, merchantsAffected, rulesDeleted, rulesMoved }` | destrutiva | Etapa 03 B |
| `list_merchants` | `merchants.list` | `{ uncategorized?, search?, categoryId?, kind?, from?, to?, includeDeleted = false, cursor?, limit = 30 }` | `{ items: MerchantOut[] (até 5 grafias), nextCursor }` | read-only | Etapa 03 B |
| `get_merchant` | `merchants.get` + `transactions.list?merchantId` | `{ merchantId, recentTransactions = 10 (0–50) }` | `{ merchant: MerchantOut (até 50 grafias), recentTransactions: TransactionOut[], moreTransactions }` | read-only | Etapa 03 B |
| `update_merchant` | `merchants.update` | `{ merchantId, displayName?, categoryId?: id\|null, kind?, notes?: string\|null, isEssential? }` | `{ merchant, recategorized, operationId }` | idempotente | Etapa 03 B |
| `bulk_update_merchants` | `merchants.bulkUpdate` | `{ items: [{ merchantId, …mesmos campos }] (1–200), dryRun }` | `{ dryRun, items: [{ merchant: MerchantSummary, recategorized }], recategorized, operationId\|null }` | idempotente | Etapa 03 B |
| `merge_merchants` | `merchants.merge` | `{ targetId, sourceIds[] (1–50), dryRun }` | `{ dryRun, merchant, aliasesMoved, transactionsMoved, recategorized, operationId\|null }` | destrutiva | Etapa 03 B |
| `list_category_rules` | `categoryRules.list` | `{ categoryId? }` | `{ items: RuleOut[] }` | read-only | Etapa 03 B |
| `upsert_category_rule` | `categoryRules.upsert` | `{ categoryId, matchType, pattern, sign = null, accountKind = null, priority? }` | `{ rule, created, operationId }` | idempotente | Etapa 03 B |
| `update_category_rule` | `categoryRules.update` | `{ ruleId, categoryId?, matchType?, pattern?, sign?, accountKind?, priority? }` | `{ rule, created, operationId }` | idempotente | Etapa 03 B |
| `delete_category_rule` | `categoryRules.delete` | `{ ruleId }` | `{ rule, created, operationId }` | destrutiva | Etapa 03 B |
| `apply_category_rules` | `categoryRules.apply` | `{ scope = 'uncategorized'\|'nonManual', from?, to?, ruleIds?, dryRun = true, expectedCount? }` | `{ dryRun, evaluated, changed, byCategory[], operationId\|null }` | idempotente | Etapa 03 B |
| `get_monthly_summary` | `reports.monthly` | `{ month: 'AAAA-MM' }` | `{ month, from, to, expensesCents, incomeCents, netCents, feesCents, transactionCount, expensesByCategory[], incomeByCategory[], uncategorized, topMerchants[] }` | read-only | Etapa 03 B |
| `get_overview` | `reports.overview` | `{ months = 6 (1–24), until? }` | `OverviewSchema` | read-only | Etapa 03 B |
| `get_pix_credit_cost` | `reports.pixCreditCost` | `{ month? \| from?+to?, detail = false }` | `{ from, to, principalCents, chargedCents, costCents, costRateBps, count, byPayee[{ source, merchant, payee, count, …totais }], items[{ …, source, firstCardDate }]\|null, unmatched, assumptions[], warnings[] }` | read-only | Etapa 03 B |
| `get_plan` | `plan.get` | `{}` | `{ plan: PlanOut \| null }` | read-only | Etapa 04 |
| `update_plan` | `plan.update` | `{ title, summary, startedOn, rules[], phases[{ title, description, status }], notes\|null, dryRun = false }` (todos obrigatórios menos `dryRun`) | `{ dryRun, created, plan: PlanOut, operationId\|null }` | destrutiva, idempotente | Etapa 04 |
| `get_plan_history` | `plan.history` | `{ months = 6 (1–24), until? }` | `{ months: [{ month, closed, expensesCents, incomeCents, netCents, savedCents, pixCreditCostCents, budgets { total, achieved, over } }] }` | read-only | Etapa 04 |
| `list_budgets` | `budgets.list` | `{ month?, targetType? }` | `{ items: BudgetOut[] }` | read-only | Etapa 04 |
| `set_budget` | `budgets.set` | `{ categoryId? \| merchantId? (exatamente um), amountReais, fromMonth?, onlyThisMonth = false, notes = null, dryRun = false }` | `{ dryRun, budget, closed[], replaced[], operationId\|null }` | destrutiva, idempotente | Etapa 04 |
| `delete_budget` | `budgets.delete` | `{ budgetId, fromMonth? }` | `{ budget, deleted, operationId }` | destrutiva | Etapa 04 |
| `get_budget_status` | `budgets.status` | `{ month? }` | `{ month, today, dayOfMonth, daysInMonth, counts, items: [{ budgetId, target, limitCents, spentCents, committedCents, newSpentCents, expectedCents, remainingCents, usedRatio, daysLeft, perDayCents\|null, status, reason }], freeTotalCents, uncapped: [{ category{id,label,parentLabel}, cents, count }], uncategorizedCents }` | read-only | Etapas 04 e 06 |
| `get_savings_progress` | `savingsGoals.list` | `{}` | `{ today, items: GoalOut[] }` | read-only | Etapa 04 |
| `set_savings_goal` | `savingsGoals.set` | `{ accountId?, name = 'Caixinha', targetReais, targetDate = null, milestones: [{ reais, label }] = [], dryRun = false }` | `{ dryRun, created, goal: GoalOut, operationId\|null }` | destrutiva, idempotente | Etapa 04 |
| `set_account_balance` | `accounts.setBalance` | `{ accountId, balanceReais, asOf?, dryRun = false }` | `{ dryRun, account, replaced, operationId\|null }` | idempotente | Etapa 04 |
| `get_sync_status` | `sync.status` | `{}` | `{ enabled, running, health, hint, lastRun \| null, lastSuccessAt, nextRunAt, consentExpiresAt, itemStatus, lastTransactionDate }` | read-only, idempotente | Etapa 05 |
| `sync_now` | `sync.run` | `{ dryRun = false }` | `{ dryRun, startedAt, finishedAt, window { from, to }, counts, warnings[≤20], warningsOmitted, batchId\|null, operationId\|null }` | aditiva (não destrutiva), não idempotente, **mundo aberto** | Etapa 05 |

Todas são de mundo fechado (`openWorldHint: false`), menos `sync_now` (consulta o Pluggy).

### `get_status`

Use no início de uma sessão ou quando algo parecer errado. A tool confirma versão, banco, relógio e canal (que deve ser `mcp`). Não altera nada. Devolve também `dashboardUrl` (a `PUBLIC_ORIGIN` da API, `null` no dev local): é de onde as skills tiram o link "Veja em …", para o domínio não ficar fixo no repositório.

### `revoke_web_sessions`

Use quando o Yuri perder o celular ou o navegador em que entrou no YuFin, ou se houver suspeita de acesso indevido ao dashboard. A tool encerra **todas** as sessões web ativas, e o Yuri precisa entrar de novo com a senha. O token do MCP continua válido e os dados financeiros não mudam.

- A entrada é sempre vazia. O MCP não tem sessão web própria, então manda sempre `scope: 'all'`. A API recusa `others` vindo do canal `mcp` com 400.
- Não tem desfazer: sessão encerrada não volta. A tabela `auth_sessions` fica fora da auditoria por trigger (ADR 0010), e por isso não há id de operação. A revogação registra `revoked_by = 'mcp'` na própria sessão.
- `revoked` é o número de sessões que estavam ativas e foram encerradas. Repetir a chamada é seguro e devolve 0.

### `list_accounts` / `update_account`

As contas nascem sozinhas na primeira importação ("Nubank Conta", "Nubank Cartão"). `balance` é o saldo ancorado no último `LEDGERBAL` de OFX (nulo sem OFX). `update_account` aceita o limite em **reais** (`creditLimitReais`, `null` apaga); campos de cartão numa conta corrente dão 400.

### `import_statements`

Canal de reserva desde a Etapa 05 (skill `atualizar-financas`; o principal é `sync_now`): o Claude lê os arquivos locais como texto e envia até 12 por chamada.

- Cada arquivo vira **uma** chamada `POST /api/imports`, em sequência e na ordem recebida (conta antes das faturas, faturas por vencimento). Erro num arquivo (`ApiError`, `ContractError` ou inesperado) vira `status: 'error'` com `error: { code, message, hint }` naquele item; os outros seguem. Erro inesperado também vai para `onUnexpectedError` e sai como `INTERNAL`.
- O `content` não tem teto no schema da tool, para que um arquivo grande falhe sozinho (o contrato limita a 512 KiB por arquivo). O corpo de `/mcp` é limitado a 4 MiB; extratos Nubank têm poucos KB.
- `FileResult`: `fileName` (saneado), `status` (`imported | dry_run | error`), `format`, `account { id, kind, name, created }`, `invoice { id, dueDate, periodStart, periodEnd, created } | null`, `file { entries, sumCents, firstDate, lastDate }`, `balanceAnchor { date, cents } | null` (OFX), `counts` (`inserted, restored, updated, unchanged, removed, skippedUserDeleted, reconciled, categorized, merchantsCreated, adopted`; `adopted` = linhas que a sincronização já tinha trazido, sem duplicar), `warnings` (até 20, mensagem saneada) + `warningsOmitted`, `batchId`, `operationId` (desfaz só aquele arquivo), `error`.
- `totals`: `files`, `succeeded`, `failed`, `counts` (soma dos arquivos sem erro), `warnings`.
- Sem `dryRun` por padrão (decisão do plano: o undo existe). Com `dryRun: true`, nada é gravado e `operationId` vem nulo.

### `list_imports`

Histórico de lotes, mais recente primeiro, com `operationId` e `undone`. Desde a Etapa 05 inclui os lotes da sincronização (`format: 'pluggy'`).

### `list_invoices` / `get_invoice`

Valores no sentido da fatura (positivo = devido). `status` derivado (`future | open | closed | paid`, tolerância de 10 centavos). `composition` separa compras, Pix no crédito, movimento de dívida, encargos e estornos; a soma é `totalCents`. Os lançamentos de uma fatura vêm de `list_transactions` com `invoiceId`.

### `list_transactions`

`search` vira o `q` da API (sem acento/caixa); `uncategorized` vira `'true'|'false'`. `TransactionOut` é compacto: `id, date, amountCents, description (saneada), kind, accountId, invoiceId, transferId, installment ("k/N" | null), lineClass, relatedTransactionId, merchant (ref compacta | null), category (ref compacta | null), categorySource (manual | system | merchant | rule | null), notes, deleted ({ at, reason } | null)`. Ficam de fora `importBatchId`, `createdAt`, `updatedAt`.

### `update_transaction` / `delete_transaction`

`update_transaction` só alterna `regular ↔ debt_movement` e edita `notes`; transferência é por `link_transfer`. `delete_transaction` é soft delete: some de listas e somas e não volta em reimportação; perna de transferência desfaz o par.

### `link_transfer` / `unlink_transfer`

Pareia dois lançamentos de contas diferentes e sinais opostos (valores podem diferir: Pix no crédito). Perna já pareada → `TRANSFER_LINKED` com dica de `unlink_transfer`.

### `list_operations` / `undo_operation`

`undo_operation` sempre roda a prévia (`dryRun: true` na API) primeiro:

1. `dryRun: true` → devolve a prévia (`affectedRows` = Σ inserts + updates + deletes de `reverted`, e `blockingOperations`).
2. `dryRun: false` exige `expectedCount` (senão `EXPECTED_COUNT_REQUIRED`, sem chamar a API). Se a prévia disser `canUndo: false`, devolve a prévia com `executed: false`, sem gravar. Se `affectedRows ≠ expectedCount`, `EXPECTED_COUNT_MISMATCH`, sem gravar. Só então executa.
3. O undo em si não pode ser desfeito (`NOT_UNDOABLE`).

### Entidades: `list_merchants`, `get_merchant`, `update_merchant`, `bulk_update_merchants`, `merge_merchants`

Ponto de partida para organizar. A ideia que as descrições passam ao Claude: **classificar a entidade (apelido + categoria), não lançamentos soltos**. Trocar a categoria da entidade reclassifica, na mesma operação, os lançamentos não manuais dela.

- `MerchantOut`: `id, displayName (saneado, 80), kind, category (ref | null), notes, isEssential, aliases (saneadas, 120 cada; até 5 na lista, 50 no detalhe) + aliasesOmitted, sampleDescription (saneada), count, totalCents (Σ regular com sinal), uncategorizedCount, firstDate, lastDate, deleted ({ at, mergedIntoId } | null)`. Sem `createdAt`/`updatedAt`.
- `MerchantSummary` (resultado de `bulk_update_merchants`) = `MerchantOut` sem `aliases`, `aliasesOmitted`, `sampleDescription` e `deleted`.
- `get_merchant` faz duas leituras (entidade + `transactions.list?merchantId&limit`); com `recentTransactions: 0` só a primeira.
- `bulk_update_merchants` e `merge_merchants`: `dryRun` obrigatório na entrada (sem padrão), para o Claude escolher conscientemente entre prévia e gravação. O contrato não tem `expectedCount` nessas rotas.
- O MCP renomeia `id` → `merchantId` nos itens do lote.

### Categorias: `list_categories`, `create_category`, `update_category`, `delete_category`

`CategoryOut`: `id, name, label ("Grupo › Filha"), parentId, key, kind, systemKey, assignable, color, icon, isEssential, sortOrder, deleted`. `assignable` = `kind ∈ {expense, income, fee}` e não apagada (o que `categorize_transactions`, `update_merchant` e regras aceitam). Nas mutações de uma filha, o MCP chama `categories.list` para montar o `label` com o nome do grupo. `delete_category` não tem `dryRun` no contrato; tem undo.

### Regras: `list_category_rules`, `upsert_category_rule`, `update_category_rule`, `delete_category_rule`, `apply_category_rules`

Secundárias à entidade: valem só para lançamento sem categoria manual/sistema e cuja entidade não tem categoria. `RuleOut`: `id, category (ref), matchType, pattern (saneado), sign, accountKind, priority`. Criar/alterar regra não mexe em lançamento: `apply_category_rules` faz isso, com `dryRun: true` padrão; `dryRun: false` sem `expectedCount` → `EXPECTED_COUNT_REQUIRED` sem chamar a API; divergência → `EXPECTED_COUNT_MISMATCH` (409 da API), nada gravado. `update_category_rule` e `delete_category_rule` existem por cobertura total da API.

### `categorize_transactions`

Exceções pontuais. Sem `remember`, a categoria fica `manual`. Com `remember`, vira a categoria padrão da entidade (ou regra `equals` sem entidade) e os parecidos acompanham (`propagated`). Só `regular`; `CATEGORIZE_INVALID` cita os ids.

### Relatórios: `get_monthly_summary`, `get_overview`, `get_pix_credit_cost`

- `get_monthly_summary`: grupos de gasto e receita com filhas (`{ category: ref, cents, count, children[] }`), `uncategorized`, `topMerchants` (até 10, `displayName` saneado). Valores em magnitude.
- `get_overview`: repasse de `OverviewSchema` (não há texto de terceiros).
- `get_pix_credit_cost`: `month` **ou** `from`+`to` (o contrato valida; erro vira `CONTRACT_REQUEST` com `issues`). `payee` e `displayName` saneados (80), `warnings[].message` saneada. `items` só com `detail: true` (senão `null`), para a saída ficar compacta. `source` (`pix_credit` \| `limit_conversion`) em `byPayee` e `items`; `assumptions` é texto fixo do servidor. Saída montada campo a campo (sem `...objeto` da API): o `outputSchema` publica `additionalProperties: false`, e campo novo no contrato quebrava a validação no cliente.

### Plano: `get_plan`, `update_plan`, `get_plan_history`

O plano é uma linha só, em texto puro (sem markdown/HTML), escrita pelo Claude depois das conversas com o Yuri (skill `revisar-plano`).

- `PlanOut`: `id, title, summary, startedOn, rules[], phases[{ title, description, status: done|current|next }], notes, updatedAt`. Sem `createdAt`.
- **`update_plan` substitui tudo.** Por isso a tool exige todos os campos (o contrato tem padrões `''`/`[]`/`null`, que apagariam regras e fases esquecidas). A descrição manda ler `get_plan` antes e alterar só o pedido. No máximo uma fase `current` (o contrato valida; vira `CONTRACT_REQUEST`).
- Saneamento: título, regras e títulos de fase por `sanitizeUntrustedText`; `summary`, `notes` e descrição de fase por `sanitizeMultilineText`, que preserva `\n` (senão o ciclo get → update apagaria as quebras de linha).
- Versões anteriores: `list_operations` com `action: 'plan.'`; desfazer com `undo_operation`.
- `get_plan_history`: metas de cada mês contadas com os tetos cadastrados hoje (teto apagado some também do passado).

### Metas: `list_budgets`, `set_budget`, `delete_budget`, `get_budget_status`

Teto mensal por **categoria** (grupo soma as filhas) ou por **entidade** (independente do teto da categoria dela). Regras em `docs/produto/regras-de-negocio.md` §7.G e ADR 0016.

- `set_budget`: o alvo é achatado em `categoryId` **ou** `merchantId` (a tool monta o `target` discriminado do contrato); nenhum ou os dois → `BUDGET_TARGET_REQUIRED`, sem chamar a API. Valor em **reais** (`amountReais`, até R$ 1 milhão, 2 casas). "A partir de" é o padrão (`closed` = linhas encerradas no mês anterior; `replaced` = linhas que começavam depois, apagadas); `onlyThisMonth: true` cria a exceção de um mês. `dryRun` padrão `false` (há undo); a skill pede prévia quando já existe meta do alvo.
- `delete_budget`: sem `fromMonth` apaga; com `fromMonth` encerra no mês anterior (`deleted: false`).
- `BudgetOut`: `id, target, amountCents, fromMonth, toMonth, notes, updatedAt`. Alvo compacto: `{ type, id, label, parentLabel, deleted }` (sem cor/ícone); `label` e `parentLabel` saneados (o apelido da entidade pode vir do extrato).
- `get_budget_status`: itens na ordem da API (estouradas, atenção, resto por % usado); `reason` é texto do servidor em português, saneado (300). Etapa 06: responde "quanto ainda posso gastar" (pode gastar = `remainingCents`, por dia = `perDayCents`, parcelas antigas k≥2 = `committedCents`); `freeTotalCents` soma só metas de categoria; `uncapped` traz rótulos saneados por `sanitizeName`.

### Caixinha: `get_savings_progress`, `set_savings_goal`, `set_account_balance`

- `GoalOut`: `goalId, name, accountId, accountName, targetCents, targetDate, milestones[{ cents, label }], progress { balanceCents, ratio, reached, missingCents, reachedMilestones[], next ({ cents, label, remainingCents, etaMonth } | null), monthlyAverageCents, etaMonth, snapshot ({ date, cents, source: ofx_ledgerbal | manual | pluggy } | null), snapshotAgeDays, flowsSinceSnapshotCents, explanation[] }`.
- `snapshotAgeDays` é calculado no MCP (`today` da API − data do snapshot): a descrição manda perguntar o saldo ao Yuri quando é `null` ou > 35. Em `set_savings_goal` vem sempre `null` (a resposta não traz `today`).
- `set_savings_goal` substitui a meta inteira (marco omitido some); valores em reais (`targetReais`, `milestones[].reais`). Sem `accountId`, a API usa a única conta `savings`.
- `set_account_balance`: snapshot manual em reais (`balanceReais`), para conta corrente ou `savings` (cartão → `BALANCE_ACCOUNT_INVALID`). O `accountId` sai de `get_savings_progress` ou de `list_accounts` (`kind: 'savings'`).
- `list_accounts` passa a listar a Caixinha (`kind: 'savings'`, semeada pela migration 0007). `list_category_rules`/`upsert_category_rule`/`update_category_rule` usam `StatementAccountKindSchema` (`checking | credit_card`) em `accountKind`.

### Sincronização: `get_sync_status`, `sync_now`

Etapa 05 (ADR 0017). A sincronização roda sozinha às 07h, 13h e 19h; as tools servem para consultar e antecipar.

- `get_sync_status`: campos do contrato montados um a um, mais dois derivados no MCP:
  - `health` (`disabled | running | never_ran | ok | consent_required | error`), por ordem: desligada → rodando → nunca rodou → `itemStatus` `LOGIN_ERROR`/`WAITING_USER_INPUT` ou último erro `PLUGGY_CONSENT_REQUIRED` (= `consent_required`) → último erro (= `error`) → `ok`;
  - `hint`: próximo passo, texto fixo por `health` (ex.: `disabled` → "falta `pnpm prod:setup pluggy`"; `consent_required` → "renove em meu.pluggy.ai").
  - `lastRun { startedAt, finishedAt, status, trigger, errorCode, errorHint, counts, operationId } | null`; `errorHint` = dica fixa do código. `errorCode` e `itemStatus` saem saneados (60 caracteres).
- `sync_now`: `dryRun` opcional (padrão `false`; sem `expectedCount`, pois a execução é aditiva e desfazível). `counts` = `inserted, adopted, updated, restored, unchanged, skippedUserDeleted, warnings` (total). `warnings` até 20 (`{ code, message }`, saneados) + `warningsOmitted` (calculado do total). `operationId` desfaz com `undo_operation`; a descrição avisa que, com o agendador ligado, a próxima execução restaura o desfeito (para tirar de vez, `delete_transaction`).
- Erros: `SYNC_DISABLED` (503), `SYNC_RUNNING` (409), `PLUGGY_*` (502) e `SYNC_FAILED` (500) chegam com dica acionável (ver convenções).
- A skill `atualizar-financas` decide o caminho por `health`: sincronização como padrão; arquivos (`import_statements`) quando o Yuri manda arquivos ou a sincronização está desligada/com erro.

## Resources

Nenhum ainda (backlog: resumo do mês, fatura atual e categorias como resources).

## Prompts

| Prompt | Argumentos | O que faz | Desde |
|---|---|---|---|
| `organizar_financas` | `month?` (`AAAA-MM`, validado) | Roteiro fixo: `get_status` → `list_categories` + `list_merchants` sem categoria (por gasto) → propor apelido, categoria, tipo e merges em lote → perguntar só o ambíguo (pessoas, nomes crípticos, "Crédito em conta") → `merge_merchants`/`bulk_update_merchants` (dryRun, depois grava; lote grande só com OK) → `get_monthly_summary` → resumo curto em PT | Etapa 03 B |

O texto do prompt é todo nosso; o único valor interpolado é `month`, validado por regex. Nada de extrato entra no prompt. As skills de projeto `organizar-financas` e `atualizar-financas` (passo 4) seguem o mesmo roteiro. A skill `revisar-plano` (Etapa 04) cobre a revisão do plano, das metas e da Caixinha; `atualizar-financas` ganhou o passo final "Metas e Caixinha" e, na Etapa 05, o caminho por sincronização (`get_sync_status` → `sync_now`) antes dos arquivos. Prompt MCP de revisão mensal fica no backlog.
