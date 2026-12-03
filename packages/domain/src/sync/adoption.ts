import { type CivilDate, diffDays } from '../civil-date.ts';
import type { Installment } from '../import/types.ts';
import type { Cents } from '../money.ts';

/**
 * Adoção de linhas já importadas por arquivo (etapa 05, ADR 0017).
 *
 * Na primeira sincronização, o Pluggy devolve lançamentos que já estão no YuFin (importados do
 * CSV/OFX, sem `external_id`). Em vez de inserir de novo, a linha existente é **adotada**: recebe
 * o `external_id` do Pluggy e mantém categoria, entidade e histórico.
 *
 * Casamento, em passes (cada linha existente é adotada no máximo uma vez):
 * 1. **exato**: mesma conta + data + valor. Repetidos (mesmo dia e valor) pareiam primeiro pela
 *    mesma `key` (quando informada), depois pela ordem (ordinal), na ordem em que vieram.
 * 2. **valor ±`amountToleranceCents`** (padrão 1), mesma data: o Pluggy arredonda Pix no crédito,
 *    limite convertido e IOF 1 centavo acima do CSV.
 * 3. **parcela**: mesma conta + `key` + parcela k/N, valor ±tolerância e data a até
 *    `installmentWindowDays` (o Nubank redata parcelas entre exportações).
 * 4. **data ±`dateToleranceDays`** (padrão 1), valor ±tolerância: compra do fim do mês lançada no
 *    dia 1.
 * 5. **par único** (ADR 0017, sobras do cartão): valor ±tolerância e data a até
 *    `uniqueWindowDays` (padrão 10), **chave livre**, mas só quando o par é o único candidato dos
 *    dois lados e os dois são parcela com a mesma k/N ou nenhum é parcela. Cobre, nos dados reais,
 *    o Pix no crédito parcelado que o CSV antigo não chama de "Pix no Crédito" (P18) e o Pix no
 *    crédito com data do CSV 7 dias depois.
 *
 * Os passes 2 a 4 são aproximados e **só adotam com `key` igual nos dois lados** (sugestão:
 * `merchantKey` da descrição), mesmo sinal e, se os dois lados são parcela, a mesma k/N; sem
 * `key`, só o passe exato. Nos aproximados vence o par mais
 * próximo (data, depois valor, depois ordem).
 *
 * Só adota linha existente **sem** `externalId`. Linha existente com o mesmo `externalId` (mesma
 * conta) vai para `known` (o chamador decide se atualiza). O chamador deve incluir as linhas
 * apagadas (soft delete): adotadas, continuam apagadas e não voltam.
 */

export interface AdoptionIncoming {
  readonly externalId: string;
  readonly accountId: string;
  readonly date: CivilDate;
  readonly amountCents: Cents;
  /** Chave de comparação (ex.: `merchantKey`). Necessária para os passes aproximados. */
  readonly key?: string;
  readonly installment?: Installment;
}

export interface AdoptionExisting {
  readonly id: string;
  readonly accountId: string;
  readonly date: CivilDate;
  readonly amountCents: Cents;
  readonly externalId: string | null;
  readonly key?: string;
  readonly installment?: Installment;
}

export interface AdoptionOptions {
  /** Diferença de valor aceita nos passes aproximados (centavos). Padrão 1. */
  readonly amountToleranceCents?: number;
  /** Diferença de data aceita no passe 4 (dias). Padrão 1. */
  readonly dateToleranceDays?: number;
  /** Janela de data das parcelas (dias). Padrão 45. */
  readonly installmentWindowDays?: number;
  /** Janela de data do passe 5 (par único, chave livre). Padrão 10. */
  readonly uniqueWindowDays?: number;
}

export type AdoptionMatch = 'exact' | 'amount_near' | 'installment' | 'date_near' | 'unique_near';

export interface Adoption {
  readonly externalId: string;
  readonly transactionId: string;
  readonly match: AdoptionMatch;
  /** Valor do Pluggy − valor existente (centavos). */
  readonly amountDeltaCents: number;
  /** Data do Pluggy − data existente (dias). */
  readonly dateDeltaDays: number;
}

export interface AdoptionPlan {
  readonly adopt: readonly Adoption[];
  /** `externalId` sem par: inserir. */
  readonly insert: readonly string[];
  /** Já gravados com o mesmo `externalId` (sincronização anterior). */
  readonly known: readonly { readonly externalId: string; readonly transactionId: string }[];
}

export const DEFAULT_ADOPTION_OPTIONS = {
  amountToleranceCents: 1,
  dateToleranceDays: 1,
  installmentWindowDays: 45,
  uniqueWindowDays: 10,
} as const satisfies Required<AdoptionOptions>;

function checkOption(name: string, n: number): number {
  if (!Number.isSafeInteger(n) || n < 0) {
    throw new RangeError(`planAdoption: ${name} deve ser inteiro ≥ 0 (recebido ${String(n)})`);
  }
  return n;
}

const sameSign = (a: number, b: number) => Math.sign(a) === Math.sign(b);

/** Duas parcelas de números diferentes (k/N) nunca são a mesma linha. */
const differentInstallment = (a?: Installment, b?: Installment) =>
  a !== undefined && b !== undefined && (a.number !== b.number || a.count !== b.count);

export function planAdoption(
  incoming: readonly AdoptionIncoming[],
  existing: readonly AdoptionExisting[],
  options: AdoptionOptions = {},
): AdoptionPlan {
  const tol = checkOption(
    'amountToleranceCents',
    options.amountToleranceCents ?? DEFAULT_ADOPTION_OPTIONS.amountToleranceCents,
  );
  const dateTol = checkOption(
    'dateToleranceDays',
    options.dateToleranceDays ?? DEFAULT_ADOPTION_OPTIONS.dateToleranceDays,
  );
  const instWindow = checkOption(
    'installmentWindowDays',
    options.installmentWindowDays ?? DEFAULT_ADOPTION_OPTIONS.installmentWindowDays,
  );
  const uniqueWindow = checkOption(
    'uniqueWindowDays',
    options.uniqueWindowDays ?? DEFAULT_ADOPTION_OPTIONS.uniqueWindowDays,
  );

  // 0. já conhecidos e duplicados no lote (fica a 1ª ocorrência)
  const knownById = new Map<string, string>();
  for (const e of existing) {
    if (e.externalId !== null) knownById.set(`${e.accountId}\u0000${e.externalId}`, e.id);
  }
  const known: { externalId: string; transactionId: string }[] = [];
  const seen = new Set<string>();
  const pending: AdoptionIncoming[] = [];
  for (const inc of incoming) {
    const id = `${inc.accountId}\u0000${inc.externalId}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const tx = knownById.get(id);
    if (tx !== undefined) known.push({ externalId: inc.externalId, transactionId: tx });
    else pending.push(inc);
  }

  const free = existing.filter((e) => e.externalId === null);
  const usedExisting = new Set<number>();
  const matched = new Map<number, Adoption>(); // índice em `pending`

  const adopt = (i: number, j: number, match: AdoptionMatch) => {
    const inc = pending[i] as AdoptionIncoming;
    const ex = free[j] as AdoptionExisting;
    usedExisting.add(j);
    matched.set(i, {
      externalId: inc.externalId,
      transactionId: ex.id,
      match,
      amountDeltaCents: inc.amountCents - ex.amountCents,
      dateDeltaDays: diffDays(inc.date, ex.date),
    });
  };

  // 1. exato, com preferência pela mesma chave e depois ordinal
  const groups = new Map<string, number[]>();
  free.forEach((e, j) => {
    const g = `${e.accountId}\u0000${e.date}\u0000${e.amountCents}`;
    const list = groups.get(g);
    if (list) list.push(j);
    else groups.set(g, [j]);
  });
  const exactCandidates = (inc: AdoptionIncoming) =>
    (groups.get(`${inc.accountId}\u0000${inc.date}\u0000${inc.amountCents}`) ?? []).filter(
      (j) => !usedExisting.has(j),
    );
  pending.forEach((inc, i) => {
    if (inc.key === undefined) return;
    const j = exactCandidates(inc).find((k) => free[k]?.key === inc.key);
    if (j !== undefined) adopt(i, j, 'exact');
  });
  pending.forEach((inc, i) => {
    if (matched.has(i)) return;
    const j = exactCandidates(inc)[0];
    if (j !== undefined) adopt(i, j, 'exact');
  });

  // 2–4. aproximados: só com chave igual; vence o par mais próximo
  const fuzzyPass = (
    match: AdoptionMatch,
    accept: (inc: AdoptionIncoming, ex: AdoptionExisting, days: number, delta: number) => boolean,
  ) => {
    const edges: { i: number; j: number; days: number; delta: number }[] = [];
    pending.forEach((inc, i) => {
      if (matched.has(i) || inc.key === undefined) return;
      free.forEach((ex, j) => {
        if (usedExisting.has(j) || ex.accountId !== inc.accountId || ex.key !== inc.key) return;
        if (!sameSign(inc.amountCents, ex.amountCents)) return;
        if (differentInstallment(inc.installment, ex.installment)) return;
        const delta = Math.abs(inc.amountCents - ex.amountCents);
        const days = Math.abs(diffDays(inc.date, ex.date));
        if (delta <= tol && accept(inc, ex, days, delta)) edges.push({ i, j, days, delta });
      });
    });
    edges.sort((a, b) => a.days - b.days || a.delta - b.delta || a.i - b.i || a.j - b.j);
    for (const e of edges) {
      if (matched.has(e.i) || usedExisting.has(e.j)) continue;
      adopt(e.i, e.j, match);
    }
  };
  fuzzyPass('amount_near', (_i, _e, days) => days === 0);
  fuzzyPass(
    'installment',
    (inc, ex, days) =>
      inc.installment !== undefined &&
      ex.installment !== undefined &&
      inc.installment.number === ex.installment.number &&
      inc.installment.count === ex.installment.count &&
      days <= instWindow,
  );
  fuzzyPass('date_near', (_i, _e, days) => days <= dateTol);

  // 5. par único (chave livre): só quando cada lado tem exatamente um candidato
  const uniqueEdges: { i: number; j: number }[] = [];
  const perIncoming = new Map<number, number>();
  const perExisting = new Map<number, number>();
  pending.forEach((inc, i) => {
    if (matched.has(i) || inc.key === undefined) return;
    free.forEach((ex, j) => {
      if (usedExisting.has(j) || ex.accountId !== inc.accountId) return;
      if (!sameSign(inc.amountCents, ex.amountCents)) return;
      if ((inc.installment === undefined) !== (ex.installment === undefined)) return;
      if (differentInstallment(inc.installment, ex.installment)) return;
      if (Math.abs(inc.amountCents - ex.amountCents) > tol) return;
      if (Math.abs(diffDays(inc.date, ex.date)) > uniqueWindow) return;
      uniqueEdges.push({ i, j });
      perIncoming.set(i, (perIncoming.get(i) ?? 0) + 1);
      perExisting.set(j, (perExisting.get(j) ?? 0) + 1);
    });
  });
  for (const e of uniqueEdges) {
    if (perIncoming.get(e.i) === 1 && perExisting.get(e.j) === 1) adopt(e.i, e.j, 'unique_near');
  }

  const adoptList: Adoption[] = [];
  const insert: string[] = [];
  pending.forEach((inc, i) => {
    const a = matched.get(i);
    if (a) adoptList.push(a);
    else insert.push(inc.externalId);
  });
  return { adopt: adoptList, insert, known };
}
