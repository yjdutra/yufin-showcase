import { useQueryClient } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import {
  ApiError,
  AuthErrorCode,
  type SessionState,
  TooManyAttemptsDetailsSchema,
} from '@yufin/contracts';
import { type ChangeEvent, type FormEvent, useEffect, useId, useRef, useState } from 'react';
import { describeRequestError } from '../api-errors.ts';
import {
  type LoginReason,
  login,
  resetSessionExpiry,
  safeRedirect,
  sessionQueryKey,
} from '../auth.ts';
import { Brand } from '../components/brand.tsx';
import { ErrorIcon, EyeIcon, EyeOffIcon } from '../components/icons.tsx';
import { Notice } from '../components/notice.tsx';

// Tela de login: docs/ux/telas/login.md (textos exatos, estados, atributos e foco).
// Uma tela, um campo: só a senha.

const TEXT = {
  passwordRequired: 'Digite a senha.',
  invalid: 'Senha incorreta.',
  canRetry: 'Pode tentar de novo.',
  notConfigured: 'O acesso ainda não foi configurado neste servidor.',
  originRejected: 'Este endereço não é aceito pelo YuFin. Abra o app pelo endereço de sempre.',
} as const;

const REASON_TEXT: Record<LoginReason, string> = {
  expirada: 'Sua sessão terminou. Entre de novo para continuar.',
  saiu: 'Você saiu do YuFin.',
};

/** Sem `details.retryAfterSeconds` no 429, espera um minuto. */
const FALLBACK_WAIT_SECONDS = 60;

/** Um aviso por vez, entre a senha e o botão. */
type NoticeState =
  | { kind: 'reason'; text: string }
  | { kind: 'canRetry' }
  | { kind: 'error'; text: string; attempt: number }
  | { kind: 'blocked' };

// Espaço não separável (U+00A0): a contagem nunca quebra entre número e unidade ("32 / s").
const NBSP = ' ';

/** "4 min 32 s", "1 min 5 s", "4 min" ou "45 s" (o bloqueio tem teto de 15 min). */
function formatWait(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  const sec = `${seconds}${NBSP}s`;
  const min = `${minutes}${NBSP}min`;
  if (minutes === 0) return sec;
  return seconds === 0 ? min : `${min}${NBSP}${sec}`;
}

function blockSeconds(error: ApiError): number {
  const parsed = TooManyAttemptsDetailsSchema.safeParse(error.details);
  return parsed.success ? Math.max(1, parsed.data.retryAfterSeconds) : FALLBACK_WAIT_SECONDS;
}

function errorText(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === AuthErrorCode.INVALID_CREDENTIALS) return TEXT.invalid;
    if (error.code === AuthErrorCode.AUTH_NOT_CONFIGURED) return TEXT.notConfigured;
    if (error.code === AuthErrorCode.ORIGIN_REJECTED) return TEXT.originRejected;
  }
  return describeRequestError(error);
}

function FieldError({ id, children }: { id: string; children: string }) {
  return (
    <p id={id} className="flex items-start gap-1.5 text-sm text-danger">
      <ErrorIcon className="mt-px size-4" />
      {children}
    </p>
  );
}

export function LoginPage() {
  const search = useSearch({ from: '/login' });
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const titleId = useId();
  const passwordId = useId();
  const passwordErrorId = useId();

  const passwordRef = useRef<HTMLInputElement>(null);
  const attempt = useRef(0);

  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<NoticeState | null>(() =>
    search.motivo ? { kind: 'reason', text: REASON_TEXT[search.motivo] } : null,
  );
  const [blockedUntil, setBlockedUntil] = useState<number | null>(null);
  const [remaining, setRemaining] = useState(0);
  /** Região viva do bloqueio: só o início e o fim, nunca a contagem a cada segundo. */
  const [announcement, setAnnouncement] = useState('');

  const blocked = blockedUntil !== null;

  useEffect(() => {
    document.title = 'Entrar no YuFin';
    passwordRef.current?.focus();
  }, []);

  // Contagem do 429 pelo instante final (não atrasa com a aba em segundo plano).
  useEffect(() => {
    if (blockedUntil === null) return;
    const tick = () => {
      const left = Math.ceil((blockedUntil - Date.now()) / 1000);
      if (left > 0) return setRemaining(left);
      setBlockedUntil(null);
      setNotice({ kind: 'canRetry' });
      setAnnouncement(TEXT.canRetry);
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [blockedUntil]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting || blocked) return;

    if (password === '') {
      setPasswordError(TEXT.passwordRequired);
      passwordRef.current?.focus();
      return;
    }
    setPasswordError(null);

    setSubmitting(true);
    try {
      const session = await login({ password });
      // Antes de navegar: o guard do `_app` usa este dado sem nova ida à API nem splash.
      const state: SessionState = { authenticated: true, session };
      queryClient.setQueryData(sessionQueryKey, state);
      resetSessionExpiry();
      await navigate({ href: safeRedirect(search.redirect), replace: true });
      requestAnimationFrame(() => document.getElementById('conteudo')?.focus());
    } catch (error) {
      setSubmitting(false);
      attempt.current += 1;

      if (error instanceof ApiError && error.code === AuthErrorCode.TOO_MANY_ATTEMPTS) {
        const seconds = blockSeconds(error);
        setBlockedUntil(Date.now() + seconds * 1000);
        setRemaining(seconds);
        setNotice({ kind: 'blocked' });
        setAnnouncement(`Muitas tentativas. Tente de novo em ${formatWait(seconds)}.`);
        return;
      }

      setNotice({ kind: 'error', text: errorText(error), attempt: attempt.current });
      if (error instanceof ApiError && error.code === AuthErrorCode.INVALID_CREDENTIALS) {
        // Mantém a senha selecionada: redigitar substitui, uma seta permite corrigir só um trecho.
        passwordRef.current?.focus();
        passwordRef.current?.select();
      }
    }
  }

  function onPasswordChange(event: ChangeEvent<HTMLInputElement>) {
    setPassword(event.target.value);
    if (passwordError) setPasswordError(null);
  }

  return (
    <main
      id="conteudo"
      tabIndex={-1}
      className="mx-auto flex w-full flex-col px-4 pt-[calc(env(safe-area-inset-top)+1.5rem)] pb-8 md:w-[380px] md:px-0 md:pt-[18vh]"
    >
      <Brand />

      <h1 id={titleId} className="mt-8 text-2xl font-semibold tracking-tight">
        Entrar
      </h1>
      <p className="mt-1 text-md text-muted-foreground">Digite a sua senha do YuFin.</p>

      <form
        method="post"
        action="/api/auth/login"
        noValidate
        onSubmit={onSubmit}
        aria-labelledby={titleId}
        aria-busy={submitting}
        className="mt-6 flex flex-col gap-4"
      >
        {/* Só para o gerenciador de senhas associar a credencial: fora da tela e nunca enviado. */}
        <input
          name="username"
          type="text"
          autoComplete="username"
          value="yufin"
          readOnly
          tabIndex={-1}
          aria-hidden="true"
          className="absolute -left-[9999px] size-px opacity-0"
        />

        <div className="mb-2 flex flex-col gap-1.5">
          <label htmlFor={passwordId} className="text-sm font-medium">
            Senha
          </label>
          <div className="relative">
            <input
              ref={passwordRef}
              id={passwordId}
              name="password"
              type={showPassword ? 'text' : 'password'}
              autoComplete="current-password"
              enterKeyHint="go"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              value={password}
              onChange={onPasswordChange}
              readOnly={submitting}
              aria-invalid={passwordError ? true : undefined}
              aria-describedby={passwordError ? passwordErrorId : undefined}
              className="h-12 w-full rounded-md border border-input bg-card px-3.5 pr-12 text-base text-foreground aria-invalid:border-danger"
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              aria-label="Mostrar senha"
              aria-pressed={showPassword}
              aria-controls={passwordId}
              className="absolute top-0 right-0 inline-flex size-12 items-center justify-center rounded-md text-muted-foreground hover:text-foreground"
            >
              {showPassword ? <EyeOffIcon /> : <EyeIcon />}
            </button>
          </div>
          {passwordError ? <FieldError id={passwordErrorId}>{passwordError}</FieldError> : null}
        </div>

        {notice?.kind === 'reason' ? (
          <Notice variant="info" role="status">
            {notice.text}
          </Notice>
        ) : null}
        {notice?.kind === 'canRetry' ? <Notice variant="info">{TEXT.canRetry}</Notice> : null}
        {notice?.kind === 'error' ? (
          // `key` remonta o alerta para o leitor de tela anunciar o mesmo texto de novo.
          <Notice key={notice.attempt} variant="error" role="alert">
            {notice.text}
          </Notice>
        ) : null}
        {notice?.kind === 'blocked' ? (
          <Notice variant="warning">
            Muitas tentativas. Tente de novo em{' '}
            <span className="whitespace-nowrap tabular-nums">{formatWait(remaining)}</span>.
          </Notice>
        ) : null}

        <button
          type="submit"
          aria-disabled={blocked || undefined}
          aria-busy={submitting || undefined}
          className="inline-flex h-12 w-full items-center justify-center rounded-md bg-primary px-4 text-base font-medium text-primary-foreground hover:bg-primary/90 active:bg-primary/85 aria-disabled:cursor-not-allowed aria-disabled:opacity-55"
        >
          {submitting ? 'Entrando…' : 'Entrar'}
        </button>
      </form>

      <div className="sr-only" aria-live="assertive">
        {announcement}
      </div>
    </main>
  );
}
