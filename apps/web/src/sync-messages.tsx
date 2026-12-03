import {
  ApiError,
  type SyncCounts,
  SyncErrorCode,
  type SyncLastRun,
  type SyncStatus,
} from '@yufin/contracts';
import type { ReactNode } from 'react';
import { NETWORK_ERROR_MESSAGE } from './api-errors.ts';
import {
  civilDateOfInstant,
  daysBetween,
  formatDayMonth,
  formatInstantRelative,
  formatInstantTime,
  plural,
  todayCivil,
} from './format.ts';

// Textos da sincronização automática com o MeuPluggy (Etapa 05, docs/operacao/sync.md). A tela
// nunca mostra texto cru de erro: só o `errorCode` estável vira frase. Padrão do aviso (§5.3): a
// primeira frase diz o que aconteceu, a segunda o que fazer.

/** Consentimento a vencer em até 7 dias vira aviso. */
export const CONSENT_WARN_DAYS = 7;

const PLUGGY_URL = 'https://meu.pluggy.ai';

/** Link externo para renovar a autorização (nova aba). */
export function PluggyLink() {
  return (
    <a
      href={PLUGGY_URL}
      target="_blank"
      rel="noopener noreferrer"
      className="font-medium text-primary underline underline-offset-4"
    >
      meu.pluggy.ai<span className="sr-only"> (abre em nova aba)</span>
    </a>
  );
}

/** Comando de terminal no meio do texto: sem quebrar, fundo `muted`, um pouco menor. */
function Command({ children }: { children: string }) {
  return (
    <code className="whitespace-nowrap rounded-sm bg-muted px-1 text-[0.9em]">{children}</code>
  );
}

const CONSENT_EXPIRED = (
  <>
    A conexão com o Nubank expirou. Renove a autorização em <PluggyLink /> e depois use Atualizar
    agora.
  </>
);

const AUTH_FAILED = (
  <>
    O Pluggy recusou as credenciais do YuFin. Rode <Command>pnpm pluggy:setup</Command> e depois{' '}
    <Command>pnpm prod:setup pluggy</Command>.
  </>
);

// ---------------------------------------------------------------------------------------------
// Toast do "Atualizar agora"

/** "3 lançamentos novos." / "Nenhum lançamento novo. Já estava tudo em dia." */
export function syncResultMessage(counts: SyncCounts): string {
  // Os que voltaram do "Desfazer" (`restored`) reaparecem na tela: contam como novos.
  const inserted = counts.inserted + counts.restored;
  const { updated } = counts;
  const fresh = plural(inserted, 'lançamento novo', 'lançamentos novos');
  if (inserted > 0 && updated > 0) {
    return `${fresh}, ${plural(updated, 'atualizado', 'atualizados')}.`;
  }
  if (inserted > 0) return `${fresh}.`;
  if (updated > 0) {
    return `Nenhum lançamento novo; ${plural(updated, 'lançamento atualizado', 'lançamentos atualizados')}.`;
  }
  return 'Nenhum lançamento novo. Já estava tudo em dia.';
}

export interface SyncErrorToast {
  message: ReactNode;
  /** `false`: não é falha de verdade (ex.: já estava rodando). */
  isError: boolean;
  /** Vale oferecer "Tentar de novo" (falha passageira). */
  canRetry: boolean;
}

/** Falha do `sync.run` em frase curta, pelo código estável da API. */
export function syncErrorToast(error: unknown): SyncErrorToast {
  if (error instanceof TypeError) {
    return { message: NETWORK_ERROR_MESSAGE, isError: true, canRetry: true };
  }
  const code = error instanceof ApiError ? error.code : null;
  switch (code) {
    case SyncErrorCode.SYNC_RUNNING:
      return {
        message: 'Já estou atualizando. Os lançamentos novos aparecem aqui ao terminar.',
        isError: false,
        canRetry: false,
      };
    case SyncErrorCode.PLUGGY_CONSENT_REQUIRED:
      return { message: CONSENT_EXPIRED, isError: true, canRetry: false };
    case SyncErrorCode.PLUGGY_AUTH_FAILED:
      return { message: AUTH_FAILED, isError: true, canRetry: false };
    case SyncErrorCode.SYNC_DISABLED:
      return {
        message: 'A atualização automática está desligada no servidor.',
        isError: true,
        canRetry: false,
      };
    case SyncErrorCode.PLUGGY_UNAVAILABLE:
      return {
        message: 'O Pluggy não respondeu. Tente de novo em instantes.',
        isError: true,
        canRetry: true,
      };
    default:
      return {
        message: 'Não consegui atualizar agora. Tente de novo.',
        isError: true,
        canRetry: true,
      };
  }
}

// ---------------------------------------------------------------------------------------------
// Faixa da home (última execução com erro ou consentimento vencido/vencendo)

export interface SyncAlertContent {
  variant: 'warning' | 'error';
  content: ReactNode;
}

/** Próxima execução: "às 19:00" (hoje) ou "amanhã às 07:00" / "em 03/10 às 07:00". */
export function nextRunText(nextRunAt: string, today = todayCivil()): string {
  const relative = formatInstantRelative(nextRunAt, today);
  return relative.startsWith('hoje ') ? `às ${formatInstantTime(nextRunAt)}` : relative;
}

function failedRunAlert(status: SyncStatus, lastRun: SyncLastRun, today: string): SyncAlertContent {
  if (lastRun.errorCode === SyncErrorCode.PLUGGY_CONSENT_REQUIRED) {
    return { variant: 'error', content: CONSENT_EXPIRED };
  }
  if (lastRun.errorCode === SyncErrorCode.PLUGGY_AUTH_FAILED) {
    return { variant: 'error', content: AUTH_FAILED };
  }
  const when = formatInstantRelative(lastRun.startedAt, today);
  const reason =
    lastRun.errorCode === SyncErrorCode.PLUGGY_UNAVAILABLE ? ': o Pluggy não respondeu' : '';
  let next: string;
  if (status.running) next = 'Tentando de novo agora…';
  else if (status.nextRunAt) next = `Tento de novo ${nextRunText(status.nextRunAt, today)}.`;
  else next = 'Use Atualizar agora para tentar de novo.';
  return { variant: 'warning', content: `Não consegui atualizar ${when}${reason}. ${next}` };
}

function consentAlert(
  consentExpiresAt: string,
  now: number,
  today: string,
): SyncAlertContent | null {
  const day = civilDateOfInstant(consentExpiresAt);
  if (Date.parse(consentExpiresAt) <= now) {
    return {
      variant: 'error',
      content: (
        <>
          A autorização do Nubank no MeuPluggy venceu em {formatDayMonth(day)}. Renove em{' '}
          <PluggyLink /> para voltar a atualizar.
        </>
      ),
    };
  }
  const days = daysBetween(today, day);
  if (days > CONSENT_WARN_DAYS) return null;
  let when: string;
  if (days <= 0) when = 'hoje';
  else if (days === 1) when = 'amanhã';
  else when = `em ${days} dias (${formatDayMonth(day)})`;
  return {
    variant: 'warning',
    content: (
      <>
        A autorização do Nubank no MeuPluggy vence {when}. Renove em <PluggyLink /> para não parar
        de atualizar.
      </>
    ),
  };
}

/** Faixa a mostrar, ou `null` (sync desligada ou tudo em ordem). Erro da última execução primeiro. */
export function syncAlert(
  status: SyncStatus,
  now = Date.now(),
  today = todayCivil(),
): SyncAlertContent | null {
  if (!status.enabled) return null;
  const lastRun = status.lastRun;
  if (lastRun?.status === 'error') return failedRunAlert(status, lastRun, today);
  if (status.consentExpiresAt) return consentAlert(status.consentExpiresAt, now, today);
  return null;
}
