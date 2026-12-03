import {
  type ApiClient,
  ApiError,
  endpoints,
  type ListTransactionsQuery,
  type Transaction,
} from '@yufin/contracts';
import { expect } from 'vitest';
import { nubankFixture } from './fixtures.ts';

// Atalhos de teste sobre o client tipado (inject) para as specs do livro-razão.

/** Vencimentos das fixtures sintéticas (os nomes não seguem `Nubank_AAAA-MM-DD.csv`). */
export const DUE_FECHADA = '2026-03-08';
export const DUE_FUTURA = '2026-04-08';

export function importFixture(api: ApiClient, fileName: string, dueDate?: string) {
  return api.call(endpoints.importsCreate, {
    body: { fileName, content: nubankFixture(fileName), ...(dueDate ? { dueDate } : {}) },
  });
}

/** Todas as páginas de `transactions.list`. */
export async function listAll(
  api: ApiClient,
  query: ListTransactionsQuery = {},
): Promise<Transaction[]> {
  const out: Transaction[] = [];
  let cursor: string | undefined;
  do {
    const page = await api.call(endpoints.transactionsList, {
      query: { limit: 200, ...query, ...(cursor ? { cursor } : {}) },
    });
    out.push(...page.items);
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  return out;
}

export async function apiError(promise: Promise<unknown>): Promise<ApiError> {
  const err = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(ApiError);
  return err as ApiError;
}

export function only<T>(items: T[]): T {
  expect(items).toHaveLength(1);
  return items[0] as T;
}
