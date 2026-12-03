import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useRouter, useRouterState } from '@tanstack/react-router';
import { ChevronUp, Store } from 'lucide-react';
import { type ToggleEvent, useId, useRef, useState } from 'react';
import { formatSessionEnd, logout, sessionEndsAt, sessionQuery } from '../auth.ts';
import { LogOutIcon, UserIcon } from './icons.tsx';
import { Notice } from './notice.tsx';

const LOGOUT_FAILED = 'Não deu para sair. Confira a conexão e tente de novo.';

/**
 * Botão de conta + popover nativo com "Sessão até…" e "Sair" (docs/ux/telas/shell.md).
 * Padrão disclosure: sem `role=menu` nem `aria-haspopup` (não há navegação por setas).
 * Esc, toque fora ou o próprio botão fecham; o foco volta ao botão.
 *
 * `header` (< 1024 px): botão redondo 44×44 ("Menu"), popover abaixo e à direita. Desde a Etapa 04
 * o popover leva também a Entidades (fora da barra inferior; shell.md, "Navegação na Etapa 04").
 * `sidebar` (≥ 1024 px): botão "Conta" de largura total no pé da sidebar, popover para cima.
 * Os dois existem no DOM; o CSS esconde o do arranjo que não está em uso.
 */
export function AccountMenu({ variant }: { variant: 'header' | 'sidebar' }) {
  const popoverId = useId();
  const popoverRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const logoutRef = useRef<HTMLButtonElement>(null);
  const merchantsRef = useRef<HTMLAnchorElement>(null);
  /** Fechando por navegação: o foco vai para o h1 da nova tela, não volta ao botão. */
  const navigatingRef = useRef(false);
  const [open, setOpen] = useState(false);
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const onMerchants = pathname === '/entidades' || pathname.startsWith('/entidades/');

  const session = useQuery(sessionQuery);
  const queryClient = useQueryClient();
  const router = useRouter();

  const signOut = useMutation({
    mutationFn: logout,
    // O logout trata o próprio 401 como sucesso; nunca vira "sessão expirada".
    meta: { authRedirect: false },
    onSuccess: async () => {
      queryClient.clear();
      // Navega antes de invalidar: invalidar primeiro roda o guard do `_app` (cache vazio) e
      // redireciona para `/login?redirect=…`, engolindo o `motivo=saiu`.
      await router.navigate({ to: '/login', search: { motivo: 'saiu' }, replace: true });
      await router.invalidate();
    },
  });

  const endsAt =
    session.data?.authenticated === true
      ? formatSessionEnd(sessionEndsAt(session.data.session))
      : null;

  function onToggle(event: ToggleEvent<HTMLDivElement>) {
    const isOpen = event.newState === 'open';
    setOpen(isOpen);
    if (isOpen) {
      if (!signOut.isPending) signOut.reset();
      (merchantsRef.current ?? logoutRef.current)?.focus();
      return;
    }
    if (navigatingRef.current) {
      navigatingRef.current = false;
      return;
    }
    const active = document.activeElement;
    if (!active || active === document.body || popoverRef.current?.contains(active)) {
      triggerRef.current?.focus();
    }
  }

  function onSignOut() {
    if (!signOut.isPending) signOut.mutate();
  }

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        popoverTarget={popoverId}
        aria-label={variant === 'header' ? 'Menu' : 'Menu da conta'}
        aria-expanded={open}
        aria-controls={popoverId}
        className={
          variant === 'header'
            ? 'account-trigger-header inline-flex size-11 items-center justify-center rounded-full text-foreground hover:bg-muted'
            : 'account-trigger-sidebar flex min-h-12 w-full items-center gap-3 rounded-md px-3 text-md font-medium text-foreground hover:bg-muted'
        }
      >
        <UserIcon />
        {variant === 'sidebar' ? (
          <>
            <span className="flex-1 text-left">Conta</span>
            <ChevronUp
              size={16}
              strokeWidth={1.75}
              aria-hidden="true"
              className="text-muted-foreground"
            />
          </>
        ) : null}
      </button>
      <div
        ref={popoverRef}
        id={popoverId}
        popover="auto"
        onToggle={onToggle}
        className={`account-popover account-popover-${variant} w-60 max-w-[calc(100vw-2rem)] rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-popover`}
      >
        {variant === 'header' ? (
          <div className="border-b border-border pb-1">
            <Link
              ref={merchantsRef}
              to="/entidades"
              aria-current={onMerchants ? 'page' : undefined}
              onClick={() => {
                // Já em Entidades não há troca de seção (nem foco no h1): o foco volta ao botão.
                navigatingRef.current = !onMerchants;
                popoverRef.current?.hidePopover();
              }}
              className="flex min-h-12 w-full items-center gap-3 rounded-md px-3 text-base font-medium hover:bg-muted aria-[current=page]:bg-muted"
            >
              <Store size={20} strokeWidth={1.75} aria-hidden="true" className="shrink-0" />
              Entidades
            </Link>
          </div>
        ) : null}
        {endsAt ? (
          <p className="flex min-h-11 items-center border-b border-border px-3 text-sm text-muted-foreground">
            <span>
              Sessão até <span className="tabular-nums">{endsAt}</span>
            </span>
          </p>
        ) : null}
        {signOut.isError ? (
          <div className="px-1 pt-1">
            <Notice variant="error" role="alert">
              {LOGOUT_FAILED}
            </Notice>
          </div>
        ) : null}
        <button
          ref={logoutRef}
          type="button"
          onClick={onSignOut}
          aria-busy={signOut.isPending || undefined}
          className="mt-1 flex min-h-12 w-full items-center gap-3 rounded-md px-3 text-left text-base font-medium hover:bg-muted"
        >
          <LogOutIcon />
          {signOut.isPending ? 'Saindo…' : 'Sair'}
        </button>
      </div>
    </>
  );
}
