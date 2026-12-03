import {
  ApiError,
  SyncErrorCode,
  type SyncLastRun,
  type SyncRunResult,
  type SyncStatus,
  type SyncTrigger,
} from '@yufin/contracts';
import { addDays, civilDateAt, SAO_PAULO } from '@yufin/domain';
import type { Caller } from '../caller.ts';
import type { PluggyConfig } from '../config.ts';
import type { Db } from '../db/client.ts';
import { createPluggyClient, type PluggyClient } from '../integrations/pluggy/client.ts';
import { type CategoryDomain, categoryDomain } from './category-domain.ts';
import { type ImportDomain, importDomain } from './import-domain.ts';
import {
  lastPluggyTransactionDate,
  readSyncState,
  recordSyncState,
  runPluggySync,
  type StoredSyncState,
  SYNC_ACTOR,
  type SyncObservation,
  syncErrorOf,
} from './sync.ts';
import { pluggySyncDomain, type SyncDomain } from './sync-domain.ts';
import { zonedInstant } from './zoned-time.ts';

/**
 * Execução e agendamento da sincronização com o MeuPluggy (ADR 0017), num único processo:
 * - `run` serializa por um mutex em memória (a trava do banco cobre a sobreposição de containers),
 *   grava o estado (`sync.status`) em sucesso e em erro e devolve erros com código estável;
 * - o agendador roda às 07:00, 13:00 e 19:00 de São Paulo e uma vez 2 min após o boot se a última
 *   sincronização bem-sucedida tiver mais de 8 h. Timer com `unref`, parado em `stop()`; erro
 *   nunca derruba o processo (fica no estado).
 */

/** Horários fixos (hora cheia, America/Sao_Paulo). */
export const SYNC_HOURS = [7, 13, 19] as const;
export const BOOT_DELAY_MS = 2 * 60 * 1000;
export const BOOT_STALE_MS = 8 * 60 * 60 * 1000;

/** Caller das execuções automáticas (ADR 0008: canal derivado da credencial, aqui o processo). */
export const SYNC_SYSTEM_CALLER: Caller = { channel: 'system', actor: SYNC_ACTOR };

export interface SyncTimers {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

const NODE_TIMERS: SyncTimers = {
  setTimeout(fn, ms) {
    const t = setTimeout(fn, ms);
    t.unref();
    return t;
  },
  clearTimeout(handle) {
    clearTimeout(handle as ReturnType<typeof setTimeout>);
  },
};

export interface SyncLogger {
  info(obj: object, msg: string): void;
  error(obj: object, msg: string): void;
}

export interface SyncRuntimeDeps {
  db: Db;
  /** `null` = sincronização desligada. */
  pluggy: PluggyConfig | null;
  clock: () => Date;
  /** Client do Pluggy (testes: fetch falso). Padrão: criado da config. */
  client?: PluggyClient;
  domain?: SyncDomain;
  importDomain?: ImportDomain;
  catDomain?: CategoryDomain;
  timers?: SyncTimers;
  log?: SyncLogger;
}

export interface SyncRuntime {
  readonly enabled: boolean;
  isRunning(): boolean;
  /** Executa agora. Erro → `ApiError` com código estável (`SYNC_*`/`PLUGGY_*`). */
  run(caller: Caller, trigger: SyncTrigger, dryRun: boolean): Promise<SyncRunResult>;
  status(): Promise<SyncStatus>;
  /** Liga o agendador (idempotente; sem efeito com a sincronização desligada). */
  startScheduler(): Promise<void>;
  /** Para o agendador (não interrompe uma execução em andamento). */
  stop(): void;
}

export function createSyncRuntime(deps: SyncRuntimeDeps): SyncRuntime {
  const { db, pluggy, clock } = deps;
  const timers = deps.timers ?? NODE_TIMERS;
  const domain = deps.domain ?? pluggySyncDomain;
  const impDomain = deps.importDomain ?? importDomain;
  const catDom = deps.catDomain ?? categoryDomain;
  const client =
    pluggy === null
      ? null
      : (deps.client ??
        createPluggyClient({ clientId: pluggy.clientId, clientSecret: pluggy.clientSecret }));

  let running = false;
  let timer: unknown = null;
  let scheduledAt: Date | null = null;
  let stopped = false;

  async function run(caller: Caller, trigger: SyncTrigger, dryRun: boolean) {
    if (pluggy === null || client === null) {
      throw new ApiError(
        503,
        SyncErrorCode.SYNC_DISABLED,
        'Sincronização com o MeuPluggy desligada: o servidor não tem as credenciais PLUGGY_*.',
      );
    }
    if (running) {
      throw new ApiError(
        409,
        SyncErrorCode.SYNC_RUNNING,
        'Já há uma sincronização em andamento; tente de novo em instantes.',
      );
    }
    running = true;
    const started = clock();
    const observe: SyncObservation = {};
    let state: StoredSyncState | null = null;
    try {
      state = await readSyncState(db);
      const out = await runPluggySync(db, {
        client,
        itemId: pluggy.itemId,
        domain,
        importDomain: impDomain,
        catDomain: catDom,
        caller,
        now: started,
        dryRun,
        state,
        observe,
      });
      if (!dryRun) {
        const finishedAt = clock().toISOString();
        const lastRun: SyncLastRun = {
          startedAt: started.toISOString(),
          finishedAt,
          status: 'ok',
          trigger,
          errorCode: null,
          counts: out.result.counts,
          operationId: out.result.operationId,
        };
        await safeRecord(caller, {
          ...state,
          lastRun,
          lastSuccessAt: finishedAt,
          lastSuccessDate: out.result.window.to,
          itemStatus: observe.itemStatus ?? state.itemStatus,
          // Observado (inclusive `null`: o Pluggy não informa ou veio inválido) substitui o anterior.
          consentExpiresAt:
            observe.consentExpiresAt !== undefined
              ? observe.consentExpiresAt
              : state.consentExpiresAt,
          accountMap: out.accountMap.length > 0 ? out.accountMap : state.accountMap,
        });
        return { ...out.result, finishedAt };
      }
      return { ...out.result, finishedAt: clock().toISOString() };
    } catch (err) {
      const apiErr = syncErrorOf(err);
      // Erro de código desconhecido: detalhe só no log do servidor (sem segredo: o client não
      // carrega chave, headers nem corpo do Pluggy).
      if (apiErr.code === SyncErrorCode.SYNC_FAILED) {
        deps.log?.error({ err }, 'sincronização com o Pluggy falhou');
      }
      // Trava ocupada no banco = outra instância rodando: não é falha desta execução.
      if (!dryRun && apiErr.code !== SyncErrorCode.SYNC_RUNNING) {
        const base = state ?? (await readSyncState(db).catch(() => null));
        if (base !== null) {
          await safeRecord(caller, {
            ...base,
            lastRun: {
              startedAt: started.toISOString(),
              finishedAt: clock().toISOString(),
              status: 'error',
              trigger,
              errorCode: apiErr.code,
              counts: {
                inserted: 0,
                adopted: 0,
                updated: 0,
                restored: 0,
                unchanged: 0,
                skippedUserDeleted: 0,
                warnings: 0,
              },
              operationId: null,
            },
            itemStatus: observe.itemStatus ?? base.itemStatus,
            // Observado (inclusive `null`: o Pluggy não informa ou veio inválido) substitui o anterior.
            consentExpiresAt:
              observe.consentExpiresAt !== undefined
                ? observe.consentExpiresAt
                : base.consentExpiresAt,
          });
        }
      }
      throw apiErr;
    } finally {
      running = false;
    }
  }

  async function safeRecord(caller: Caller, state: StoredSyncState): Promise<void> {
    try {
      await recordSyncState(db, caller, state);
    } catch (err) {
      deps.log?.error({ err }, 'falha ao gravar o estado da sincronização');
    }
  }

  function schedule(at: Date, trigger: SyncTrigger): void {
    if (stopped) return;
    if (timer !== null) timers.clearTimeout(timer);
    scheduledAt = at;
    const delay = Math.max(0, at.getTime() - clock().getTime());
    timer = timers.setTimeout(() => {
      timer = null;
      void fire(trigger);
    }, delay);
  }

  async function fire(trigger: SyncTrigger): Promise<void> {
    try {
      const result = await run(SYNC_SYSTEM_CALLER, trigger, false);
      deps.log?.info({ counts: result.counts, trigger }, 'sincronização com o Pluggy concluída');
    } catch (err) {
      const code = err instanceof ApiError ? err.code : SyncErrorCode.SYNC_FAILED;
      deps.log?.error({ code, trigger }, 'sincronização automática não concluída');
    }
    schedule(nextSyncSlot(clock()), 'schedule');
  }

  return {
    enabled: pluggy !== null,
    isRunning: () => running,
    run,

    async status() {
      const state = await readSyncState(db);
      return {
        enabled: pluggy !== null,
        running,
        lastRun: state.lastRun,
        lastSuccessAt: state.lastSuccessAt,
        nextRunAt: pluggy === null ? null : (scheduledAt ?? nextSyncSlot(clock())).toISOString(),
        consentExpiresAt: state.consentExpiresAt,
        itemStatus: state.itemStatus,
        lastTransactionDate: await lastPluggyTransactionDate(db),
      };
    },

    async startScheduler() {
      if (pluggy === null || stopped || timer !== null) return;
      const now = clock();
      let lastSuccess = Number.NaN;
      try {
        const state = await readSyncState(db);
        lastSuccess = state.lastSuccessAt ? Date.parse(state.lastSuccessAt) : Number.NaN;
      } catch (err) {
        deps.log?.error({ err }, 'estado da sincronização ilegível no boot');
      }
      const stale = !Number.isFinite(lastSuccess) || now.getTime() - lastSuccess > BOOT_STALE_MS;
      const slot = nextSyncSlot(now);
      const boot = new Date(now.getTime() + BOOT_DELAY_MS);
      if (stale && boot < slot) schedule(boot, 'boot');
      else schedule(slot, 'schedule');
    },

    stop() {
      stopped = true;
      if (timer !== null) timers.clearTimeout(timer);
      timer = null;
      scheduledAt = null;
    },
  };
}

/** Próximo horário fixo (07:00, 13:00 ou 19:00 de São Paulo) estritamente depois de `now`. */
export function nextSyncSlot(now: Date): Date {
  const today = civilDateAt(now, SAO_PAULO);
  for (let dayOffset = 0; dayOffset <= 2; dayOffset++) {
    const date = addDays(today, dayOffset);
    for (const hour of SYNC_HOURS) {
      const at = zonedInstant(date, hour);
      if (at.getTime() > now.getTime()) return at;
    }
  }
  // Inalcançável (sempre há um horário nas próximas 48 h); fallback defensivo.
  return new Date(now.getTime() + 6 * 60 * 60 * 1000);
}
