import type { AccountKind, StatementAccountKind } from '@yufin/contracts';
import { sql } from 'drizzle-orm';
import { accounts } from '../db/schema/index.ts';

/**
 * `accounts.kind` numa consulta de lançamentos. Só conta com extrato (`checking`/`credit_card`) tem
 * lançamento: a conta `savings` (Caixinha) não recebe transação (ADR 0016).
 */
export function statementKindColumn() {
  return sql<StatementAccountKind>`${accounts.kind}`;
}

/** Estreita o tipo de uma conta que recebe extrato; `savings` aqui é bug. */
export function asStatementKind(kind: AccountKind): StatementAccountKind {
  if (kind === 'savings') throw new Error('Conta savings não recebe extrato.');
  return kind;
}
