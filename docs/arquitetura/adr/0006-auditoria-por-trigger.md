# ADR 0006 — Auditoria por trigger, operações, undo e soft delete

Status: **Aceito**, 2026-09-30 · Etapa 01

## Contexto

O Claude tem autonomia total via MCP. A segurança contra erro não é bloqueio, é **reversibilidade**: toda mutação precisa ser rastreável (quem, por qual canal, antes/depois) e desfazível. A auditoria não pode depender de cada handler lembrar de gravá-la.

## Decisão

- Tabelas:
  - `operations(id uuid v7, channel web|mcp|cli|system, actor, action, request_id?, undo_of?, undone_by?, created_at)`: uma linha por ação de negócio.
  - `audit_log(id identity, op_id → operations, table_name, row_id, action insert|update|delete, before jsonb?, after jsonb?, created_at)`, com índices em `op_id` e `(table_name, row_id)`.
  - `settings(key, value jsonb, version, updated_at, deleted_at)`: primeira tabela auditada.
- Função plpgsql `yufin_audit()` (trigger `AFTER ... FOR EACH ROW`) lê `current_setting('yufin.op_id', true)`; **sem operação no contexto, a mutação falha com `YF001`**. Grava `before`/`after` com `to_jsonb`; UPDATE sem mudança não gera linha. `SET search_path = public, pg_temp`; **não** é `SECURITY DEFINER`.
- `yufin_attach_audit(tabela, pk default 'id')` cria o trigger. **Convenção: toda migration que cria tabela de negócio chama `SELECT yufin_attach_audit('<tabela>');` explicitamente.** Um teste percorre o catálogo e exige o trigger em toda tabela auditável.
- `audit_log` é **append-only**: trigger `BEFORE UPDATE OR DELETE` levanta `YF002`.
- **TRUNCATE e imutabilidade de `operations`** (migration 0002, achado A3 do fechamento da Etapa 01): `BEFORE TRUNCATE` em `audit_log` e `operations` levanta `YF002`; `operations` rejeita DELETE e todo UPDATE (`YF002`), exceto definir `undone_by` uma única vez (NULL → id, nenhuma outra coluna muda), o que impede adulterar canal/ator. `yufin_attach_audit` cria também `audit_truncate` (`BEFORE TRUNCATE ... FOR EACH STATEMENT`, `YF001`) em toda tabela auditada. Os triggers não protegem contra quem pode `ALTER TABLE ... DISABLE TRIGGER`: o papel da app sem TRUNCATE/ALTER fica para a Etapa 02.
- Na app, `withOperation(db, caller, meta, fn)`: abre a transação, insere em `operations`, faz `set_config('yufin.op_id', id, true)` (escopo da transação) e roda `fn(tx, opId)`. Rollback desfaz operação e auditoria juntos.
- Produto sem hard delete: tabelas de negócio têm `deleted_at` (soft delete) e `version` (concorrência otimista). O MCP não tem tool de SQL, reset ou migration.
- `undo_operation` (Etapa 03) é também uma operação: aplica o inverso a partir de `audit_log` e liga as duas por `undo_of`/`undone_by`.

## Alternativas descartadas

- **Auditoria na aplicação (hooks/serviços)**: basta um caminho esquecido para perder o rastro.
- **Event triggers para anexar auditoria automaticamente**: não disparam no PGlite (dev/testes divergiriam de produção).
- **CDC / logical replication**: infraestrutura desproporcional para um usuário e sem o contexto de operação.

## Consequências

- Impossível mutar tabela auditada sem operação, mesmo por SQL manual (é preciso `set_config` explícito, o que deixa rastro).
- Scripts de manutenção e seeds usam `withOperation` com canal `system` ou `cli`.
- **Risco:** esquecer `yufin_attach_audit` numa migration; mitigado pelo teste de catálogo.
- **Exceção (Etapa 02):** `auth_sessions` não recebe `yufin_attach_audit` (motivos no ADR 0010). O teste de catálogo a lista em `UNAUDITED_TABLES`, e outra exceção exige ADR. O papel sem TRUNCATE/ALTER citado acima está no ADR 0011.
- `audit_log` cresce indefinidamente; retenção/arquivamento reavaliados se o volume incomodar (improvável para um usuário).
- Operações em massa (Etapa 06+) usam `dryRun` e `expectedCount`, com teto de itens por chamada.
