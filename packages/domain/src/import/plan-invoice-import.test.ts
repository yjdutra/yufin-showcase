import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { nubankFixture } from '../../test/fixtures.ts';
import { prepareEntries } from './idempotency.ts';
import { parseNubankAccountCsv } from './nubank-account-csv.ts';
import { parseNubankAccountOfx } from './nubank-account-ofx.ts';
import { parseNubankCardCsv } from './nubank-card-csv.ts';
import {
  type ExistingImportedLine,
  type ImportPlan,
  type IncomingLine,
  planAccountImport,
  planInvoiceImport,
  planStatementImport,
} from './plan-invoice-import.ts';

type Row = ExistingImportedLine & { category?: string };

/** Banco em memória: aplica o plano como o serviço faria. */
function apply(store: Row[], plan: ImportPlan<Row, IncomingLine>): Row[] {
  let next = store.map((r) => ({ ...r }));
  const byId = (id: string) => next.find((r) => r.id === id) as Row;
  for (const m of [...plan.update, ...plan.restore]) {
    Object.assign(byId(m.existing.id), {
      date: m.incoming.date,
      description: m.incoming.description,
      installment: m.incoming.installment ?? null,
      deleted: false,
      deletedReason: null,
    });
  }
  for (const r of plan.remove)
    Object.assign(byId(r.id), { deleted: true, deletedReason: 'import_replaced' });
  next = next.concat(
    plan.insert.map((i, n) => ({
      id: `t${next.length + n}`,
      idempotencyKey: i.idempotencyKey,
      date: i.date,
      amountCents: i.amountCents,
      description: i.description,
      installment: i.installment ?? null,
      deleted: false,
      deletedReason: null,
    })),
  );
  return next;
}

const futura = prepareEntries(
  parseNubankCardCsv(nubankFixture('fatura-futura.csv'), { fileName: 'Nubank_2026-04-08.csv' }),
);
const reexportada = prepareEntries(
  parseNubankCardCsv(nubankFixture('fatura-futura-reexportada.csv'), {
    fileName: 'Nubank_2026-04-08.csv',
  }),
);

describe('planInvoiceImport', () => {
  it('primeira importação: tudo insert', () => {
    const plan = planInvoiceImport(futura, [] as Row[]);
    expect(plan.insert).toHaveLength(4);
    expect(
      [plan.update, plan.unchanged, plan.remove, plan.restore].every((x) => x.length === 0),
    ).toBe(true);
  });

  it('importar duas vezes = importar uma', () => {
    const s1 = apply([], planInvoiceImport(futura, [] as Row[]));
    const plan2 = planInvoiceImport(futura, s1);
    expect(plan2.unchanged).toHaveLength(4);
    expect(plan2.insert.length + plan2.update.length + plan2.remove.length).toBe(0);
  });

  it('reexportada: parcela redatada atualiza (categoria fica), sumida vai para soft delete, nova entra', () => {
    const s1 = apply([], planInvoiceImport(futura, [] as Row[])).map((r) => ({
      ...r,
      category: 'cat-x',
    }));
    const plan = planInvoiceImport(reexportada, s1);
    expect(plan.update.map((m) => [m.existing.description, m.changes])).toEqual([
      ['Loja Parcelada Exemplo - Parcela 4/10', ['date']],
      ['Pix no Crédito - Beltrano Exemplo - 2/2', ['date']],
    ]);
    expect(plan.unchanged.map((m) => m.existing.description)).toEqual(['Mercado Exemplo']);
    expect(plan.remove.map((r) => r.description)).toEqual(['Assinatura Exemplo']);
    expect(plan.insert.map((i) => i.description)).toEqual(['Farmacia Exemplo']);
    const s2 = apply(s1, plan);
    const loja = s2.find((r) => r.description.startsWith('Loja Parcelada'));
    expect(loja).toMatchObject({ date: '2026-03-01', category: 'cat-x', deleted: false });
  });

  it('linha que volta numa reexportação posterior é restaurada', () => {
    const s1 = apply([], planInvoiceImport(futura, [] as Row[]));
    const s2 = apply(s1, planInvoiceImport(reexportada, s1));
    const plan3 = planInvoiceImport(futura, s2);
    expect(plan3.restore.map((m) => m.existing.description)).toEqual(['Assinatura Exemplo']);
    expect(plan3.remove.map((r) => r.description)).toEqual(['Farmacia Exemplo']);
  });

  it('apagada pelo Yuri não volta; apagada por undo volta', () => {
    const s1 = apply([], planInvoiceImport(futura, [] as Row[]));
    const s1b = s1.map((r, i) =>
      i === 0
        ? { ...r, deleted: true, deletedReason: 'user' as const }
        : i === 1
          ? { ...r, deleted: true, deletedReason: 'undo' as const }
          : r,
    );
    const plan = planInvoiceImport(futura, s1b);
    expect(plan.skippedUserDeleted.map((m) => m.existing.id)).toEqual(['t0']);
    expect(plan.restore.map((m) => m.existing.id)).toEqual(['t1']);
  });

  it('apagada sem motivo conhecido conta como do usuário (não ressuscita)', () => {
    const s1 = apply([], planInvoiceImport(futura, [] as Row[])).map((r) => ({
      ...r,
      deleted: true,
      deletedReason: null,
    }));
    expect(planInvoiceImport(futura, s1).skippedUserDeleted).toHaveLength(4);
  });

  it('lançamento manual (sem chave) nunca é removido', () => {
    const manual: Row = {
      id: 'm1',
      idempotencyKey: null,
      date: futura[0]?.date as never,
      amountCents: -1 as never,
      description: 'manual',
      deleted: false,
      deletedReason: null,
    };
    expect(planInvoiceImport(futura, [manual]).remove).toEqual([]);
  });

  it('chave repetida no arquivo é erro de uso', () => {
    const a = futura[0] as IncomingLine;
    expect(() => planStatementImport([a, a], [] as Row[], { removeMissing: true })).toThrow(
      RangeError,
    );
  });

  it('propriedade: aplicar o mesmo arquivo de novo não muda nada', () => {
    fc.assert(
      fc.property(fc.subarray(futura), fc.subarray(reexportada), (first, second) => {
        const s1 = apply([], planInvoiceImport(first, [] as Row[]));
        const s2 = apply(s1, planInvoiceImport(second, s1));
        const again = planInvoiceImport(second, s2);
        expect(
          again.insert.length + again.update.length + again.remove.length + again.restore.length,
        ).toBe(0);
        expect(
          s2
            .filter((r) => !r.deleted)
            .map((r) => r.idempotencyKey)
            .sort(),
        ).toEqual(second.map((i) => i.idempotencyKey).sort());
      }),
    );
  });
});

describe('planAccountImport (aditivo)', () => {
  const csv = prepareEntries(parseNubankAccountCsv(nubankFixture('conta.csv')));
  const ofx = prepareEntries(parseNubankAccountOfx(nubankFixture('conta.ofx')));

  it('CSV depois OFX do mesmo mês → 0 novas', () => {
    const s1 = apply([], planAccountImport(csv, [] as Row[]));
    const plan = planAccountImport(ofx, s1);
    expect(plan.insert).toEqual([]);
    expect(plan.unchanged).toHaveLength(7);
  });

  it('linha ausente no arquivo não é removida', () => {
    const s1 = apply([], planAccountImport(csv, [] as Row[]));
    expect(planAccountImport(csv.slice(0, 2), s1).remove).toEqual([]);
  });
});
