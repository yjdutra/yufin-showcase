import { classifyNubankLine, type LineClassification } from './classify.ts';
import { normalizeDescription } from './normalize.ts';
import type { ParsedStatement, RawEntry } from './types.ts';

/**
 * Chaves de idempotência v1 (ADR 0013): `v1:` + `JSON.stringify(tupla)`.
 *
 * - **Conta (CSV e OFX):** `[uuid, sinal, ordinal]`. uuid = Identificador do CSV ou FITID sem
 *   `:reversal` (minúsculas); sinal `"+"` (≥ 0) ou `"-"`. CSV e OFX do mesmo mês dão as mesmas
 *   chaves (mesmo id, mesmo sinal, mesma ordem).
 * - **Fatura, linha comum:** `[vencimento, data, valor, título canônico, ordinal]`.
 * - **Fatura, parcela:** `[vencimento, título canônico sem sufixo, k, N, valor, ordinal]`, **sem a
 *   data** (o Nubank redata parcelas futuras entre exportações).
 *
 * Valor em centavos no sinal do domínio. Título canônico = `normalizeDescription(...).key`.
 * Ordinal = quantas linhas anteriores do **mesmo arquivo** têm a mesma tupla (0, 1, 2…): 4 compras
 * idênticas no mesmo dia geram 4 chaves.
 *
 * `v1` nunca muda de significado; mudar a tupla ou a normalização exige `v2` (e migração).
 */
export const IDEMPOTENCY_KEY_VERSION = 'v1';

type Tuple = readonly (string | number)[];

const encode = (t: Tuple): string => `${IDEMPOTENCY_KEY_VERSION}:${JSON.stringify(t)}`;

/** Tupla sem o ordinal de uma linha, conforme o formato do arquivo. */
export function idempotencyTuple(statement: ParsedStatement, entry: RawEntry): Tuple {
  if (statement.format === 'nubank_card_csv') {
    const title = normalizeDescription(entry.description).key;
    const inst = entry.installment;
    return inst
      ? [statement.dueDate, title, inst.number, inst.count, entry.amountCents]
      : [statement.dueDate, entry.date, entry.amountCents, title];
  }
  if (entry.externalId === undefined || entry.externalId === '') {
    throw new RangeError(
      `idempotencyTuple: lançamento de conta sem identificador (índice ${entry.index})`,
    );
  }
  return [entry.externalId, entry.amountCents < 0 ? '-' : '+'];
}

/** Chaves v1 de todas as linhas, na ordem do arquivo. */
export function idempotencyKeys(statement: ParsedStatement): string[] {
  const seen = new Map<string, number>();
  return statement.entries.map((e) => {
    const tuple = idempotencyTuple(statement, e);
    const id = JSON.stringify(tuple);
    const ordinal = seen.get(id) ?? 0;
    seen.set(id, ordinal + 1);
    return encode([...tuple, ordinal]);
  });
}

/** Linha pronta para gravar: dados do arquivo + chave + classificação. */
export interface PreparedEntry extends RawEntry {
  readonly idempotencyKey: string;
  readonly classification: LineClassification;
}

/** Junta chave de idempotência e `classifyNubankLine` a cada linha do arquivo. */
export function prepareEntries(statement: ParsedStatement): PreparedEntry[] {
  const keys = idempotencyKeys(statement);
  return statement.entries.map((e, i) => ({
    ...e,
    idempotencyKey: keys[i] as string,
    classification: classifyNubankLine({ entity: statement.entity, description: e.description }),
  }));
}
