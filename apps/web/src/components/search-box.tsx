import { Search, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

const SEARCH_DEBOUNCE_MS = 300;

/**
 * Busca com debounce de 300 ms (lancamentos.md). `onSearch` recebe o texto aparado (ou
 * `undefined`); quem chama decide como gravar na URL (em geral com `replace`).
 */
export function SearchBox({
  value,
  onSearch,
  placeholder,
  ariaLabel,
  className = '',
}: {
  value: string | undefined;
  onSearch: (q: string | undefined) => void;
  placeholder: string;
  ariaLabel: string;
  className?: string;
}) {
  const [text, setText] = useState(value ?? '');
  const inputRef = useRef<HTMLInputElement>(null);
  const onSearchRef = useRef(onSearch);
  onSearchRef.current = onSearch;

  // A URL mudou por fora (Limpar filtros, Voltar): o campo acompanha.
  useEffect(() => {
    setText((current) => ((current.trim() || undefined) === value ? current : (value ?? '')));
  }, [value]);

  useEffect(() => {
    const q = text.trim() || undefined;
    if (q === value) return;
    const timer = window.setTimeout(() => onSearchRef.current(q), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [text, value]);

  return (
    <div className={`relative ${className}`}>
      <Search
        size={16}
        strokeWidth={1.75}
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-muted-foreground"
      />
      <input
        ref={inputRef}
        type="search"
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={placeholder}
        aria-label={ariaLabel}
        enterKeyHint="search"
        className="search-input h-11 w-full rounded-md border border-input bg-card pr-11 pl-10 text-base text-foreground placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden"
      />
      {text ? (
        <button
          type="button"
          onClick={() => {
            setText('');
            onSearchRef.current(undefined);
            inputRef.current?.focus();
          }}
          aria-label="Limpar busca"
          className="absolute top-0 right-0 inline-flex size-11 items-center justify-center rounded-md text-muted-foreground hover:text-foreground"
        >
          <X size={16} strokeWidth={1.75} aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}
