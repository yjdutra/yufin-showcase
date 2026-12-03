import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { SyncStatus } from '@yufin/contracts';
import { RefreshCw } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { formatInstantRelative } from '../format.ts';
import { useSyncNow } from '../mutations.tsx';
import { ledgerKeys, syncStatusQuery } from '../queries.ts';
import { syncAlert } from '../sync-messages.tsx';
import { Notice } from './notice.tsx';

// Sincronização automática com o MeuPluggy na web (Etapa 05): linha "Atualizado automaticamente",
// botão "Atualizar agora" e faixa de erro. A web só dispara a sincronização; os dados seguem só
// leitura.

/**
 * Situação da sincronização + recarga do livro-razão quando uma execução termina (agendada ou
 * "Atualizar agora"): o `finishedAt` da última execução mudou → tudo de `['ledger']` (menos a
 * própria situação) recarrega. Usar uma vez por tela (cada uso tem a própria memória do
 * `finishedAt` visto).
 */
export function useSyncStatus() {
  const query = useQuery(syncStatusQuery);
  const queryClient = useQueryClient();
  const seen = useRef<string | null | undefined>(undefined);
  const finishedAt = query.data ? (query.data.lastRun?.finishedAt ?? null) : undefined;

  useEffect(() => {
    if (finishedAt === undefined) return;
    const before = seen.current;
    seen.current = finishedAt;
    if (before === undefined || before === finishedAt) return;
    void queryClient.invalidateQueries({
      queryKey: ledgerKeys.all,
      predicate: (q) => q.queryKey[1] !== 'sync',
    });
  }, [finishedAt, queryClient]);

  return query;
}

const BUTTON_STYLES = {
  // Link de texto com alvo de 44 px (linha de apoio da home): sem fundo no hover, porque o alvo
  // passa da linha de texto.
  link: 'px-2 text-sm text-primary underline-offset-4 hover:underline aria-disabled:no-underline',
  // Botão neutro de 44 px (padrão do Copiar, design-system §5.12): ação principal do vazio.
  neutral:
    'justify-center border border-input bg-card px-4 text-base text-foreground hover:bg-muted aria-disabled:hover:bg-card',
} as const;

/**
 * "Atualizar agora". `link` (padrão): discreto, na linha de apoio; `neutral`: botão do estado
 * vazio. Ocupado enquanto a API diz `running` ou o pedido está no ar; fica `aria-disabled` (não
 * `disabled`) para não perder o foco.
 */
export function SyncNowButton({
  running,
  variant = 'link',
  className = '',
}: {
  running: boolean;
  variant?: keyof typeof BUTTON_STYLES;
  className?: string;
}) {
  const sync = useSyncNow();
  const busy = running || sync.isPending;
  const neutral = variant === 'neutral';
  return (
    <button
      type="button"
      aria-disabled={busy || undefined}
      onClick={() => {
        if (!busy) sync.mutate();
      }}
      className={`inline-flex min-h-11 items-center rounded-md font-medium aria-disabled:cursor-default aria-disabled:text-muted-foreground ${BUTTON_STYLES[variant]} ${className}`}
    >
      {/* Ícone em linha com o texto (não item flex): a linha de base do botão é a do rótulo, e a
          linha de apoio da home alinha por ela. */}
      <span>
        <RefreshCw
          size={neutral ? 20 : 16}
          strokeWidth={1.75}
          aria-hidden="true"
          className={`inline-block ${neutral ? 'mr-2 align-[-4px]' : 'mr-1.5 align-[-3px]'} ${busy ? 'motion-safe:animate-spin' : ''}`}
        />
        {busy ? 'Atualizando…' : 'Atualizar agora'}
      </span>
    </button>
  );
}

/**
 * Linha de apoio da home com a sincronização ligada: "Atualizado automaticamente hoje às 13:02 ·
 * 412 lançamentos" + "Atualizar agora". Usa o fim da última execução COM SUCESSO: se a última
 * falhou, a faixa de erro conta o que houve e esta linha segue verdadeira.
 *
 * O "quando" e a contagem são itens próprios do `flex-wrap`: no celular a contagem desce junto com
 * o botão (duas linhas, nunca três) e o "·" só aparece a partir de 640 px, com os dois na mesma
 * linha. Alinhamento pela linha de base; o alvo de 44 px passa da linha só para baixo (`-mb-3`) e
 * há 4 px entre as linhas (`gap-y-1`), para o anel de foco não cobrir o texto de cima.
 */
export function SyncUpdatedLine({ status, countText }: { status: SyncStatus; countText: string }) {
  const label = status.lastSuccessAt
    ? `Atualizado automaticamente ${formatInstantRelative(status.lastSuccessAt)}`
    : 'Ainda sem atualização automática';
  return (
    <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-sm text-muted-foreground tabular-nums sm:gap-x-1">
      <span>{label}</span>
      <span className="flex items-baseline gap-x-4">
        <span className="whitespace-nowrap">
          <span aria-hidden="true" className="hidden sm:inline">
            ·{' '}
          </span>
          {countText}
        </span>
        <SyncNowButton running={status.running} className="-mb-3" />
      </span>
    </div>
  );
}

/** Faixa de aviso/erro da sincronização (some quando está tudo em ordem ou desligada). */
export function SyncAlert() {
  const status = useQuery(syncStatusQuery);
  const alert = status.data ? syncAlert(status.data) : null;
  if (!alert) return null;
  return (
    <section aria-label="Atualização automática">
      <Notice variant={alert.variant} role="status">
        {alert.content}
      </Notice>
    </section>
  );
}
