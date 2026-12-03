import { desc, type SQL, sql } from 'drizzle-orm';
import { type BALANCE_SOURCES, balanceSnapshots } from '../db/schema/index.ts';

/**
 * Qual snapshot de saldo vale (regras-de-negocio §5a, "Âncora de saldo"). Regra única, usada por
 * `listAccounts` (saldo das contas, inclusive Caixinha) e por `savings` (progresso da Caixinha):
 *
 * 1. a data (`as_of`) mais recente vence;
 * 2. na mesma data, a origem: `pluggy` (saldo lido do banco) > `ofx_ledgerbal` (arquivo do banco)
 *    > `manual` (informado pelo Yuri ou pelo Claude);
 * 3. mesma data e origem não coexistem (único por conta, data e origem); por segurança, a escrita
 *    mais recente (`updated_at`) e depois o maior `id`.
 *
 * `BALANCE_SOURCE_RANK`: posição de cada origem no desempate da mesma data (menor vence).
 */
export const BALANCE_SOURCE_RANK: Record<(typeof BALANCE_SOURCES)[number], number> = {
  pluggy: 0,
  ofx_ledgerbal: 1,
  manual: 2,
};

const sourceRank = sql.join(
  [
    sql`case ${balanceSnapshots.source}`,
    ...Object.entries(BALANCE_SOURCE_RANK).map(
      ([source, rank]) => sql`when ${source} then ${sql.raw(String(rank))}`,
    ),
    sql`else ${sql.raw(String(Object.keys(BALANCE_SOURCE_RANK).length))} end`,
  ],
  sql` `,
);

/** `ORDER BY` que põe primeiro o snapshot vigente (use com `.orderBy(...)`). */
export function snapshotPrecedence(): SQL[] {
  return [
    desc(balanceSnapshots.asOf),
    sql`${sourceRank} asc`,
    desc(balanceSnapshots.updatedAt),
    desc(balanceSnapshots.id),
  ];
}
