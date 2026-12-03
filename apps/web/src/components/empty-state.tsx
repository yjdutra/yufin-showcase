import { SyncErrorCode, type SyncStatus } from '@yufin/contracts';
import { RefreshCw } from 'lucide-react';
import { type ReactNode, useEffect, useRef } from 'react';
import { nextRunText, syncAlert } from '../sync-messages.tsx';
import { CopyButton } from './copy-button.tsx';
import { SyncAlert, SyncNowButton, useSyncStatus } from './sync.tsx';
import { CARD_PADDED } from './ui.tsx';

/** Pedido que o Yuri cola no chat do Claude Code. */
export const IMPORT_REQUEST = 'atualiza o YuFin com estes arquivos';

/**
 * Bloco "frase para o Claude Code" + Copiar. `stacked`: Copiar sempre abaixo da frase (colunas
 * estreitas, como a lateral do Plano).
 */
export function ClaudeRequest({ text, stacked = false }: { text: string; stacked?: boolean }) {
  return (
    <div
      className={
        stacked
          ? 'flex flex-col items-start gap-2'
          : 'flex flex-col gap-2 sm:flex-row sm:items-start'
      }
    >
      <p className="flex min-h-11 flex-1 items-center self-stretch rounded-md bg-muted px-3.5 py-2.5 text-base font-medium">
        {text}
      </p>
      <CopyButton text={text} announce="Pedido copiado" />
    </div>
  );
}

type EmptyKind = 'first-running' | 'first-soon' | 'first-failed' | 'nothing';

/**
 * Qual vazio mostrar. Com a sincronização ligada e nenhuma execução com sucesso: rodando → "em
 * andamento"; nunca rodou → "em breve"; última falhou → "não deu certo". Senão (desligada, ou deu
 * certo e veio vazio) "Nada importado ainda".
 */
function emptyKind(status: SyncStatus | undefined): EmptyKind {
  if (!status?.enabled) return 'nothing';
  if (status.running) return 'first-running';
  if (status.lastRun === null) return 'first-soon';
  if (status.lastSuccessAt === null && status.lastRun.status === 'error') return 'first-failed';
  return 'nothing';
}

/**
 * Leva o foco ao h1 da tela quando o card do vazio troca (ou some porque os dados chegaram) e o foco
 * estava nele: o botão some com o card e o foco cairia no `body`.
 */
function useKeepFocusOnSwap(kind: EmptyKind | null) {
  const ref = useRef<HTMLDivElement>(null);
  const focusInside = useRef(false);
  const previous = useRef(kind);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const onIn = () => {
      focusInside.current = true;
    };
    const onOut = (e: FocusEvent) => {
      // Sem `relatedTarget` (elemento removido, clique fora): decide-se na troca, pelo `body`.
      if (e.relatedTarget instanceof Node && !node.contains(e.relatedTarget)) {
        focusInside.current = false;
      }
    };
    node.addEventListener('focusin', onIn);
    node.addEventListener('focusout', onOut);
    return () => {
      node.removeEventListener('focusin', onIn);
      node.removeEventListener('focusout', onOut);
    };
  }, []);

  useEffect(() => {
    if (previous.current === kind) return;
    previous.current = kind;
    if (focusInside.current && focusTitleIfLost()) focusInside.current = false;
  }, [kind]);

  // Desmontou (os dados chegaram): o h1 novo só existe depois do commit.
  useEffect(
    () => () => {
      if (focusInside.current) requestAnimationFrame(focusTitleIfLost);
    },
    [],
  );

  return ref;
}

/** Foco no h1 da tela se ele caiu no `body`; diz se moveu. */
function focusTitleIfLost(): boolean {
  const active = document.activeElement;
  if (active !== null && active !== document.body) return false;
  const title = document.querySelector<HTMLElement>('#conteudo h1');
  title?.focus();
  return title !== null;
}

/**
 * Estado vazio (design-system §5.11). Com dados ausentes, KPIs, filtros e listas ficam ocultos,
 * nunca zerados. Com a sincronização automática ligada e nenhuma execução com sucesso, os cards de
 * primeira atualização (em breve / em andamento / não deu certo); senão "Nada importado ainda" com
 * a instrução para o Claude Code. Quando a primeira sincronização termina, `useSyncStatus` recarrega
 * as contas e a tela troca sozinha.
 *
 * `withAlert` (Visão geral): mostra a faixa da sincronização acima do card, menos quando o card de
 * falha ou de "em andamento" já conta o que houve (uma mensagem só).
 */
export function NothingImported({ withAlert = false }: { withAlert?: boolean }) {
  const sync = useSyncStatus();
  // Situação ainda chegando: nada (evita mostrar um vazio e trocar pelo outro).
  const kind = sync.isPending ? null : emptyKind(sync.data);
  const ref = useKeepFocusOnSwap(kind);
  const status = sync.data;

  let card: ReactNode = null;
  if (kind === 'nothing') card = <NothingImportedCard />;
  else if (kind === 'first-failed' && status) card = <FirstSyncFailed status={status} />;
  else if (kind !== null && status) card = <FirstSync status={status} />;

  return (
    <div ref={ref} className="contents">
      {withAlert && (kind === 'first-soon' || kind === 'nothing') ? <SyncAlert /> : null}
      {card}
    </div>
  );
}

const CARD = `${CARD_PADDED} flex max-w-[560px] flex-col gap-4`;
const FALLBACK = 'Se preferir, mande os extratos para o Claude Code.';

function FirstSync({ status }: { status: SyncStatus }) {
  const when = status.nextRunAt ? ` ${nextRunText(status.nextRunAt)}` : '';
  return (
    <section
      aria-labelledby="vazio-titulo"
      aria-busy={status.running || undefined}
      className={CARD}
    >
      <h2 id="vazio-titulo" className="flex items-start gap-2.5 text-xl font-semibold">
        {status.running ? (
          <>
            <RefreshCw
              size={20}
              strokeWidth={1.75}
              aria-hidden="true"
              className="mt-1 shrink-0 text-muted-foreground motion-safe:animate-spin"
            />
            Primeira atualização em andamento…
          </>
        ) : (
          'Primeira atualização em breve'
        )}
      </h2>
      <p className="text-base">
        {status.running
          ? 'Estou buscando seus lançamentos do Nubank no MeuPluggy. A tela se atualiza sozinha quando terminar.'
          : `Vou buscar seus lançamentos do Nubank no MeuPluggy${when}. Se não quiser esperar, atualize agora.`}
      </p>
      {status.running ? null : (
        <SyncNowButton running={false} variant="neutral" className="self-start" />
      )}
      <p className="text-sm text-muted-foreground">{FALLBACK}</p>
    </section>
  );
}

/** Primeira execução falhou: o texto da faixa para aquele erro + "Atualizar agora". */
function FirstSyncFailed({ status }: { status: SyncStatus }) {
  const alert = syncAlert(status);
  // Credenciais recusadas só se resolvem no terminal: o botão falharia de novo.
  const canRetry = status.lastRun?.errorCode !== SyncErrorCode.PLUGGY_AUTH_FAILED;
  return (
    <section aria-labelledby="vazio-titulo" className={CARD}>
      <h2 id="vazio-titulo" className="text-xl font-semibold">
        A primeira atualização não deu certo
      </h2>
      {alert ? <p className="text-base">{alert.content}</p> : null}
      {canRetry ? <SyncNowButton running={false} variant="neutral" className="self-start" /> : null}
      <p className="text-sm text-muted-foreground">{FALLBACK}</p>
    </section>
  );
}

function NothingImportedCard() {
  return (
    <section aria-labelledby="vazio-titulo" className={CARD}>
      <h2 id="vazio-titulo" className="text-xl font-semibold">
        Nada importado ainda
      </h2>
      <div className="flex flex-col gap-2">
        <p className="text-base">Mande seus extratos para o Claude Code:</p>
        <ClaudeRequest text={IMPORT_REQUEST} />
      </div>
      <p className="text-sm text-muted-foreground">
        No app do Nubank, exporte a fatura do cartão (CSV) e o extrato da conta (OFX ou CSV) e
        arraste os arquivos para o chat.
      </p>
    </section>
  );
}
