# ADR 0014 — Undo genérico a partir do `audit_log`

Status: **Aceito**, 2026-10-01 · Etapa 03

## Contexto

O ADR 0006 prometeu `undo_operation` para qualquer operação: uma importação inteira, uma categorização em lote ou a troca de categoria de um lançamento. Escrever o inverso à mão para cada ação multiplicaria código e testes. O `audit_log` já guarda `before`/`after` de cada linha tocada, então basta um mecanismo único.

## Decisão

- `POST /api/operations/:id/undo {dryRun?}` e a tool `undo_operation`. O undo é uma operação nova (`operations.undo`, `undo_of = X`) e grava `X.undone_by` (o trigger da migration 0002 só permite isso uma vez).
- **Algoritmo**, numa transação:
  1. `SELECT ... FROM operations WHERE id = X FOR UPDATE`. Já desfeita → 409 `ALREADY_UNDONE`. X é ela mesma um undo, ou não alterou nada → 409 `NOT_UNDOABLE`.
  2. Lê as linhas do `audit_log` de X em **ordem reversa** de `id`.
  3. Toda `table_name` precisa estar em **`UNDOABLE_TABLES`** (mapa fechado no código, tabela → coluna da PK: `settings` (`key`), `accounts`, `invoices`, `import_batches`, `transactions`, `balance_snapshots`, todas com `id`; no Marco B, `categories`, `category_rules`, `merchants` e `merchant_aliases`, ADR 0015). Fora da lista → 409 `NOT_UNDOABLE`. O nome da tabela entra no SQL só como identificador vindo dessa lista; as colunas, do catálogo.
  4. **Conflito:** se uma operação posterior a X, ainda não desfeita, tocou alguma `(table_name, row_id)` de X → **409 `UNDO_CONFLICT`** com `details.blockingOperations` (id, ação, canal, data). Operações de undo não bloqueiam (L desfeita por U deixa as linhas como X deixou). O cliente desfaz as bloqueantes primeiro, da mais recente para a mais antiga.
  5. Aplica o inverso de cada linha:
     - `insert` → soft delete (`deleted_at = now()`, `deleted_reason = 'undo'` onde a coluna existe);
     - `update` → restaura o `before` com `jsonb_populate_record(NULL::<tabela>, before)`, **só nas colunas presentes no `before`** (uma coluna criada depois não é zerada), e `version = version + 1`;
     - `delete` → não ocorre no produto (sem hard delete) → 409 `NOT_UNDOABLE`.
- O trigger `yufin_audit` audita o próprio undo. **Undo de undo não existe**: refazer é repetir a ação (reimportar traz de volta as linhas `deleted_reason = 'undo'`).
- **`dryRun: true`** roda os passos 1–4 sem escrever e responde 200 com `canUndo`, o que seria revertido por tabela e `blockingOperations`.
- `GET /api/operations` (`list_operations`) lista as operações recentes com canal, ação, linhas alteradas por tabela, `undoneBy` e `undoable`, para o Claude e a web escolherem o que desfazer.

## Alternativas descartadas

- **Inverso escrito por ação** (`undoImport`, `undoCategorize`...): mais código, cada ação nova precisaria do seu, e um esquecimento deixaria a ação irreversível.
- **Desfazer em cascata as operações posteriores**: apaga trabalho do Yuri sem ele ver; o 409 com a lista deixa a decisão explícita.
- **Snapshot da tabela inteira**: caro e não isola uma operação.

## Consequências

- Toda tabela nova de negócio entra em `UNDOABLE_TABLES` na mesma migration (um teste compara a lista com as tabelas auditadas, como o teste de catálogo do ADR 0006).
- Undo de importação devolve o banco ao estado anterior: linhas inseridas viram `deleted_reason = 'undo'` e voltam numa reimportação; linhas `import_replaced` são restauradas.
- Restaurar o `before` volta o `updated_at` antigo, mas não o `version`: a concorrência otimista continua valendo.
- `jsonb_populate_record` e `FOR UPDATE` são testados no PGlite (tarefa A8).
