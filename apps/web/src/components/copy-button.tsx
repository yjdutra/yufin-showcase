import { Check, Copy } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';

/**
 * Botão Copiar (design-system §5.12). Sucesso: "Copiado" por 2 s, anunciado por região sr-only.
 * Falha (permissão, contexto inseguro): mostra o texto num campo somente leitura já selecionado.
 * A largura não muda: os dois rótulos ocupam a mesma célula de grade.
 */
export function CopyButton({
  text,
  label = 'Copiar',
  announce = 'Copiado',
  ariaLabel,
}: {
  text: string;
  label?: string;
  announce?: string;
  ariaLabel?: string;
}) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [message, setMessage] = useState('');
  const fallbackRef = useRef<HTMLInputElement>(null);
  const helpId = useId();

  useEffect(() => {
    if (state !== 'copied') return;
    const timer = window.setTimeout(() => {
      setState('idle');
      setMessage('');
    }, 2000);
    return () => window.clearTimeout(timer);
  }, [state]);

  useEffect(() => {
    if (state === 'failed') fallbackRef.current?.select();
  }, [state]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setState('copied');
      setMessage(announce);
    } catch {
      setState('failed');
      setMessage('');
    }
  }

  return (
    <div className="flex flex-col gap-1.5">
      <button
        type="button"
        onClick={copy}
        aria-label={ariaLabel}
        className="inline-flex min-h-11 items-center justify-center gap-2 rounded-md border border-input bg-card px-4 text-base font-medium text-foreground hover:bg-muted"
      >
        <span className="grid">
          <span
            className={`col-start-1 row-start-1 inline-flex items-center gap-2 ${state === 'copied' ? 'invisible' : ''}`}
          >
            <Copy size={20} strokeWidth={1.75} aria-hidden="true" />
            {label}
          </span>
          <span
            className={`col-start-1 row-start-1 inline-flex items-center gap-2 ${state === 'copied' ? '' : 'invisible'}`}
            aria-hidden="true"
          >
            <Check size={20} strokeWidth={1.75} aria-hidden="true" />
            Copiado
          </span>
        </span>
      </button>
      {state === 'failed' ? (
        <>
          <input
            ref={fallbackRef}
            readOnly
            value={text}
            aria-label="Texto para copiar"
            aria-describedby={helpId}
            className="h-11 w-full rounded-md border border-input bg-card px-3.5 text-base text-foreground"
          />
          <p id={helpId} className="text-xs text-muted-foreground">
            Copie com Ctrl+C.
          </p>
        </>
      ) : null}
      <span role="status" className="sr-only">
        {message}
      </span>
    </div>
  );
}
