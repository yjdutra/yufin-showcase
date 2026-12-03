import { sql } from 'drizzle-orm';
import type { Caller } from '../caller.ts';
import type { Db, Tx } from './client.ts';
import { newId } from './ids.ts';
import { operations } from './schema/index.ts';

export interface OperationMeta {
  /** Nome estável da ação de negócio (ex.: `settings.set`). */
  action: string;
  requestId?: string;
  /** Operação que esta desfaz (undo, Etapa 03). */
  undoOf?: string;
}

/**
 * Única forma de mutar tabela auditada (ADR 0006). Numa transação: grava a linha em `operations`,
 * faz `set_config('yufin.op_id', id, true)` (escopo da transação) e roda `fn`. O trigger
 * `yufin_audit()` grava `audit_log` com esse id; sem ele a mutação falha com YF001. Rollback desfaz
 * operação e auditoria juntos.
 */
export async function withOperation<T>(
  db: Db,
  caller: Caller,
  meta: OperationMeta,
  fn: (tx: Tx, operationId: string) => Promise<T>,
): Promise<{ result: T; operationId: string }> {
  const operationId = newId();
  const result = await db.transaction(async (tx) => {
    await tx.insert(operations).values({
      id: operationId,
      channel: caller.channel,
      actor: caller.actor,
      action: meta.action,
      requestId: meta.requestId ?? null,
      undoOf: meta.undoOf ?? null,
    });
    await tx.execute(sql`select set_config('yufin.op_id', ${operationId}, true)`);
    return fn(tx, operationId);
  });
  return { result, operationId };
}
