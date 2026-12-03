import { useQueryClient } from '@tanstack/react-query';
import { ApiError, endpoints } from '@yufin/contracts';
import { CircleAlert, Undo2 } from 'lucide-react';
import {
  createContext,
  type KeyboardEvent,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { api } from '../api.ts';
import { ledgerKeys } from '../queries.ts';

// Toast próprio com "Desfazer" (design-system §5.10). O sonner injeta <style> e a CSP bloqueia.
// Um toast por vez (o novo substitui o anterior); a região viva existe desde o boot e só o
// conteúdo muda. Some em 8 s, pausa com hover ou foco dentro; Esc fecha com o foco nele.

export interface ToastInput {
  message: ReactNode;
  /** Operação da mutação: com ela aparece "Desfazer" (`operations.undo`). */
  operationId?: string | null;
  variant?: 'default' | 'error';
  /** Ação própria (ex.: "Tentar de novo" de uma mutação que falhou). */
  action?: { label: string; onClick: () => void };
  /** Padrão 8 s. `null` = só fecha por ação. */
  durationMs?: number | null;
}

interface ToastState extends ToastInput {
  key: number;
}

interface ToastApi {
  show: (toast: ToastInput) => void;
  dismiss: () => void;
}

const ToastContext = createContext<ToastApi | null>(null);

export function useToast(): ToastApi {
  const value = useContext(ToastContext);
  if (!value) throw new Error('useToast fora do ToastProvider');
  return value;
}

const DEFAULT_DURATION = 8000;
const UNDONE_DURATION = 3000;

export const UNDO_CONFLICT_MESSAGE = 'Não deu para desfazer: houve outra alteração depois.';
export const UNDO_FAILED_MESSAGE = 'Não deu para desfazer. Tente de novo.';

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<ToastState | null>(null);
  const counter = useRef(0);
  const queryClient = useQueryClient();

  const show = useCallback((input: ToastInput) => {
    counter.current += 1;
    setToast({ ...input, key: counter.current });
  }, []);
  const dismiss = useCallback(() => setToast(null), []);

  const undo = useCallback(
    async (operationId: string) => {
      show({ message: 'Desfazendo…', durationMs: null });
      try {
        await api.call(endpoints.operationsUndo, { params: { id: operationId }, body: {} });
        show({ message: 'Desfeito.', durationMs: UNDONE_DURATION });
      } catch (error) {
        if (error instanceof ApiError && error.status === 409) {
          show({ message: UNDO_CONFLICT_MESSAGE, variant: 'error' });
        } else {
          show({
            message: UNDO_FAILED_MESSAGE,
            variant: 'error',
            action: { label: 'Tentar de novo', onClick: () => void undo(operationId) },
          });
        }
      } finally {
        // Desfeito ou não, a verdade está na API: tudo do livro-razão recarrega.
        await queryClient.invalidateQueries({ queryKey: ledgerKeys.all });
      }
    },
    [queryClient, show],
  );

  const value = useMemo(() => ({ show, dismiss }), [show, dismiss]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div role="status" aria-live="polite" className="toast-region">
        {toast ? <Toast key={toast.key} toast={toast} onClose={dismiss} onUndo={undo} /> : null}
      </div>
    </ToastContext.Provider>
  );
}

function Toast({
  toast,
  onClose,
  onUndo,
}: {
  toast: ToastState;
  onClose: () => void;
  onUndo: (operationId: string) => void;
}) {
  const [paused, setPaused] = useState(false);
  const duration = toast.durationMs === undefined ? DEFAULT_DURATION : toast.durationMs;

  useEffect(() => {
    if (duration === null || paused) return;
    const timer = window.setTimeout(onClose, duration);
    return () => window.clearTimeout(timer);
  }, [duration, paused, onClose]);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      event.stopPropagation();
      onClose();
    }
  }

  const isError = toast.variant === 'error';
  const button =
    'inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-md px-3 text-sm font-medium text-primary hover:bg-muted';

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: hover/foco só pausam o tempo; Esc fecha.
    <div
      className="toast flex items-center gap-3 rounded-md border border-border bg-card py-1.5 pr-1.5 pl-4 text-sm text-foreground shadow-popover"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      onKeyDown={onKeyDown}
    >
      {isError ? (
        <CircleAlert
          size={18}
          strokeWidth={1.75}
          aria-hidden="true"
          className="shrink-0 text-danger"
        />
      ) : null}
      <p className="min-w-0 flex-1 py-2">{toast.message}</p>
      {toast.operationId ? (
        <button
          type="button"
          className={button}
          onClick={() => toast.operationId && onUndo(toast.operationId)}
        >
          <Undo2 size={16} strokeWidth={1.75} aria-hidden="true" />
          Desfazer
        </button>
      ) : null}
      {toast.action ? (
        <button
          type="button"
          className={button}
          onClick={() => {
            toast.action?.onClick();
          }}
        >
          {toast.action.label}
        </button>
      ) : null}
    </div>
  );
}
