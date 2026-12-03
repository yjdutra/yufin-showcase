/** Marca [Y] (design-system §5.4): quadrado `primary` com o "Y" do ícone do app. Decorativa. */
export function BrandMark({ className = 'size-7' }: { className?: string }) {
  return (
    <svg viewBox="0 0 512 512" aria-hidden="true" focusable="false" className={className}>
      {/* rx 146/512 ≈ 8 px em 28 px. */}
      <rect width="512" height="512" rx="146" className="fill-primary" />
      <path
        d="M152 136l104 128 104-128M256 264v120"
        fill="none"
        className="stroke-primary-foreground"
        strokeWidth="48"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** Marca + nome "YuFin" (header, login, erro de boot). */
export function Brand() {
  return (
    <span className="inline-flex items-center gap-2.5">
      <BrandMark />
      <span className="text-lg font-semibold">YuFin</span>
    </span>
  );
}
