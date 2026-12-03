import {
  CivilDateSchema,
  endpoints,
  IdSchema,
  InstantSchema,
  type SyncCounts,
  SyncCountsSchema,
  SyncErrorCode,
  type SyncLastRun,
  SyncRunStatusSchema,
  type SyncStatus,
  SyncTriggerSchema,
} from '@yufin/contracts';
import { z } from 'zod';
import { defineTool, hintForErrorCode, type ToolContext } from '../define-tool.ts';
import { sanitizeUntrustedText } from '../untrusted-text.ts';
import { OperationIdOut, UNTRUSTED_NOTE } from './ledger-shared.ts';

/** Avisos devolvidos por `sync_now`; o resto entra em `warningsOmitted`. */
const MAX_WARNINGS = 20;
/** Códigos (nossos ou do Pluggy) são curtos; corta o que vier fora do padrão. */
const CODE_MAX_CHARS = 60;

const sanitizeCode = (value: string) => sanitizeUntrustedText(value, CODE_MAX_CHARS);

/** Status do item no Pluggy que pedem ação do Yuri na conexão (consentimento/login). */
const CONSENT_ITEM_STATUSES = new Set(['LOGIN_ERROR', 'WAITING_USER_INPUT']);

const SyncHealthSchema = z
  .enum(['disabled', 'running', 'never_ran', 'ok', 'consent_required', 'error'])
  .describe(
    'Resumo do estado: disabled = desligada no servidor; running = rodando agora; never_ran = ' +
      'ligada mas nunca rodou; ok = última execução deu certo; consent_required = o Yuri precisa ' +
      'renovar a autorização em meu.pluggy.ai; error = última execução falhou (veja ' +
      'lastRun.errorCode).',
  );
type SyncHealth = z.infer<typeof SyncHealthSchema>;

/** Próximo passo por estado (texto fixo nosso; nunca dado do Pluggy). */
const HINT_BY_HEALTH: Record<SyncHealth, string> = {
  disabled:
    'Sincronização desligada: falta o Yuri rodar `pnpm prod:setup pluggy` uma vez. Até lá, ' +
    'atualize com arquivos (import_statements).',
  running: 'Há uma sincronização em andamento: espere ~1 minuto e consulte de novo.',
  never_ran: 'Ligada, mas nunca rodou: chame sync_now (dryRun:true para só prever).',
  ok: 'Tudo certo. Para buscar o que entrou desde lastSuccessAt, chame sync_now.',
  consent_required:
    'A conexão com o Nubank expirou ou pede ação: diga ao Yuri para renovar a autorização em ' +
    'meu.pluggy.ai e depois chame sync_now. Até lá, arquivos (import_statements) funcionam.',
  error:
    'A última execução falhou (nada foi gravado nela). Chame sync_now uma vez; se falhar de ' +
    'novo, siga a dica do erro e, se precisar, use arquivos (import_statements).',
};

function syncHealth(status: SyncStatus): SyncHealth {
  if (!status.enabled) return 'disabled';
  if (status.running) return 'running';
  const { lastRun } = status;
  if (lastRun === null) return 'never_ran';
  if (status.itemStatus !== null && CONSENT_ITEM_STATUSES.has(status.itemStatus)) {
    return 'consent_required';
  }
  if (lastRun.status === 'error') {
    return lastRun.errorCode === SyncErrorCode.PLUGGY_CONSENT_REQUIRED
      ? 'consent_required'
      : 'error';
  }
  return 'ok';
}

const CountsOutSchema = SyncCountsSchema.describe(
  'inserted = lançamentos novos; adopted = já importados por arquivo que passaram a apontar ' +
    'para o Pluggy (sem duplicar; mantêm data, descrição, entidade e categoria do arquivo); ' +
    'updated = do Pluggy que mudaram (valor, data ou descrição); restored = voltaram depois de ' +
    'um undo; unchanged = já existiam iguais; skippedUserDeleted = apagados pelo Yuri, não ' +
    'voltam; warnings = total de avisos.',
);

function countsOut(c: SyncCounts): SyncCounts {
  return {
    inserted: c.inserted,
    adopted: c.adopted,
    updated: c.updated,
    restored: c.restored,
    unchanged: c.unchanged,
    skippedUserDeleted: c.skippedUserDeleted,
    warnings: c.warnings,
  };
}

const LastRunOutSchema = z
  .object({
    startedAt: InstantSchema,
    finishedAt: InstantSchema,
    status: SyncRunStatusSchema.describe(
      'ok = gravou (ou não havia nada novo); error = nada gravado.',
    ),
    trigger: SyncTriggerSchema.describe(
      'schedule = horário fixo (07h, 13h, 19h); boot = recuperação após reinício; manual = ' +
        'pedido pela web ou pelo Claude.',
    ),
    errorCode: z
      .string()
      .nullable()
      .describe(
        'Só com status error: código estável (ex.: PLUGGY_CONSENT_REQUIRED, PLUGGY_UNAVAILABLE).',
      ),
    errorHint: z
      .string()
      .nullable()
      .describe('O que fazer para esse errorCode (texto fixo do YuFin); null sem erro.'),
    counts: CountsOutSchema,
    operationId: OperationIdOut.nullable().describe(
      'Desfaz a execução com undo_operation; null em erro ou quando nada mudou.',
    ),
  })
  .nullable()
  .describe('Última execução (com sucesso ou não); null se nunca rodou.');

function lastRunOut(run: SyncLastRun | null): z.infer<typeof LastRunOutSchema> {
  if (run === null) return null;
  const errorCode = run.errorCode === null ? null : sanitizeCode(run.errorCode);
  return {
    startedAt: run.startedAt,
    finishedAt: run.finishedAt,
    status: run.status,
    trigger: run.trigger,
    errorCode,
    errorHint: errorCode === null ? null : (hintForErrorCode(errorCode) ?? null),
    counts: countsOut(run.counts),
    operationId: run.operationId,
  };
}

const SyncStatusOutSchema = z.object({
  enabled: z.boolean().describe('Credenciais do Pluggy configuradas no servidor.'),
  running: z.boolean().describe('Há uma sincronização em andamento agora.'),
  health: SyncHealthSchema,
  hint: z.string().describe('Próximo passo recomendado para esse estado (texto fixo do YuFin).'),
  lastRun: LastRunOutSchema,
  lastSuccessAt: InstantSchema.nullable().describe(
    'Fim da última execução com sucesso (UTC; mostre em America/Sao_Paulo); null se nunca.',
  ),
  nextRunAt: InstantSchema.nullable().describe('Próxima execução agendada; null se desligada.'),
  consentExpiresAt: InstantSchema.nullable().describe(
    'Validade do consentimento Open Finance, quando o Pluggy informa. Perto do fim, avise o ' +
      'Yuri para renovar em meu.pluggy.ai.',
  ),
  itemStatus: z
    .string()
    .nullable()
    .describe(
      `Status da conexão no Pluggy (ex.: UPDATED, LOGIN_ERROR, OUTDATED). ${UNTRUSTED_NOTE}`,
    ),
  lastTransactionDate: CivilDateSchema.nullable().describe(
    'Data do lançamento mais recente vindo do Pluggy; null se nenhum.',
  ),
});

const SyncWarningOutSchema = z.object({
  code: z.string(),
  message: z.string().describe(`Pode citar texto do extrato. ${UNTRUSTED_NOTE}`),
});

const SyncRunOutSchema = z.object({
  dryRun: z.boolean().describe('true = só previu; nada foi gravado.'),
  startedAt: InstantSchema,
  finishedAt: InstantSchema,
  window: z
    .object({ from: CivilDateSchema, to: CivilDateSchema })
    .describe('Janela consultada no Pluggy (datas civis, inclusive).'),
  counts: CountsOutSchema,
  warnings: z
    .array(SyncWarningOutSchema)
    .describe(`Avisos não fatais (no máximo ${MAX_WARNINGS}; o total está em counts.warnings).`),
  warningsOmitted: z.int().nonnegative().describe('Avisos que não couberam na lista.'),
  batchId: IdSchema.nullable().describe(
    'Lote gravado (list_imports); null em dryRun ou sem mudanças.',
  ),
  operationId: OperationIdOut.nullable().describe(
    'Desfaz esta sincronização com undo_operation; null em dryRun ou sem mudanças.',
  ),
});

export function registerSyncTools(ctx: ToolContext): void {
  defineTool(
    ctx,
    'get_sync_status',
    {
      title: 'Status da sincronização (MeuPluggy)',
      description:
        'Use antes de atualizar as finanças ou quando o Yuri perguntar se os dados estão em dia. ' +
        'Diz se a sincronização automática com o Nubank (MeuPluggy, Open Finance; roda sozinha ' +
        'às 07h, 13h e 19h) está ligada, o resumo do estado (health) com o próximo passo (hint), ' +
        'a última execução (contagens, erro e operationId), o último sucesso, a próxima execução, ' +
        'a validade do consentimento e a data do lançamento mais recente. Não altera nada.',
      inputSchema: z.object({}),
      outputSchema: SyncStatusOutSchema,
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    },
    async (_args, api) => {
      const status = await api.call(endpoints.syncStatus, {});
      const health = syncHealth(status);
      return {
        enabled: status.enabled,
        running: status.running,
        health,
        hint: HINT_BY_HEALTH[health],
        lastRun: lastRunOut(status.lastRun),
        lastSuccessAt: status.lastSuccessAt,
        nextRunAt: status.nextRunAt,
        consentExpiresAt: status.consentExpiresAt,
        itemStatus: status.itemStatus === null ? null : sanitizeCode(status.itemStatus),
        lastTransactionDate: status.lastTransactionDate,
      };
    },
  );

  defineTool(
    ctx,
    'sync_now',
    {
      title: 'Sincronizar agora (MeuPluggy)',
      description:
        'Use quando o Yuri disser "atualiza" e get_sync_status mostrar enabled:true. Busca no ' +
        'Pluggy os lançamentos novos da conta e do cartão Nubank, grava sem duplicar o que já ' +
        'veio por arquivo (adota), aplica entidades e categorias pelas regras e atualiza saldos ' +
        'e limite. Devolve contagens (inserted, adopted, updated, unchanged), avisos e um ' +
        'operationId que undo_operation desfaz (com o agendador ligado, a próxima execução traz ' +
        'de volta o desfeito; para tirar de vez, delete_transaction). Sempre aditiva: nunca apaga. ' +
        'dryRun:true só prevê as contagens. Se a sincronização estiver desligada, o erro diz que ' +
        'falta o Yuri rodar `pnpm prod:setup pluggy`; use arquivos (import_statements) até lá. ' +
        'Depois, organize as entidades novas (list_merchants com uncategorized:true).',
      inputSchema: z.object({
        dryRun: z
          .boolean()
          .default(false)
          .describe('true = consulta o Pluggy e devolve as contagens sem gravar nada.'),
      }),
      outputSchema: SyncRunOutSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async ({ dryRun }, api) => {
      const res = await api.call(endpoints.syncRun, { body: { dryRun } });
      const warnings = res.warnings.slice(0, MAX_WARNINGS).map((w) => ({
        code: sanitizeCode(w.code),
        message: sanitizeUntrustedText(w.message),
      }));
      return {
        dryRun: res.dryRun,
        startedAt: res.startedAt,
        finishedAt: res.finishedAt,
        window: { from: res.window.from, to: res.window.to },
        counts: countsOut(res.counts),
        warnings,
        warningsOmitted: Math.max(res.counts.warnings, res.warnings.length) - warnings.length,
        batchId: res.batchId,
        operationId: res.operationId,
      };
    },
  );
}
