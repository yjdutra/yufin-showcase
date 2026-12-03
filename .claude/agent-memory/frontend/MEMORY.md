# Memória — frontend

<!-- Mantida exclusivamente pelo agente curador. Limite: ~150 linhas. Uma linha por fato, com data (AAAA-MM-DD) quando relevante. -->

## Preferências do Yuri

- Prefere TypeScript em toda a stack. Comunicação em português. (2026-09-30)
- Otimizar tempo e processamento: testes, revisão de segurança e curadoria só no fechamento de etapa. (2026-09-30)
- Desktop e smartphone são alvos de primeira classe (revisar em 1280×800 e 390×844); visual cuidado é requisito. (2026-09-30)
- Login só com senha, sem campo de código nem auto-envio (decisão de produto: login mínimo). (2026-09-30)
- Texto principal do lançamento é o apelido da entidade (descrição original em muted + `title`); "Lembrar para os parecidos" vem marcado (decisão de UX), desmarcado só sem entidade. (2026-10-01)

## Convenções descobertas

- Playwright MCP grava screenshot só dentro do repo (`.playwright-mcp/`, já no `.gitignore`): apagar depois. (2026-09-30)
- Zod 4 decide o JIT ao CONSTRUIR o `z.object`: `z.config({ jitless: true })` (`src/zod-config.ts`) tem de ser o 1º import de `main.tsx`, senão a CSP real registra violação `script-src eval`. (2026-10-01)
- `safeRedirect` checa o valor cru, o pathname normalizado e o decodificado (o router decodifica antes de navegar: `/%2F%2Fevil`). (2026-10-01)
- Logout navega para `/login?motivo=saiu` ANTES de `router.invalidate()` (invalidar antes roda o guard e engole o motivo). (2026-10-01)
- Tailwind 4: `focus:not-sr-only` zera padding/margem; repetir `focus:px-* focus:py-*`. (2026-10-01)
- Plex Sans já tem algarismos tabulares por padrão; `@fontsource-variable/ibm-plex-sans` só tem CSS por eixo (`wght.css`). (2026-10-01)
- TanStack `Link` põe `aria-current="page"` sozinho (com `exact:false` `/` fica ativo em tudo): na navegação usar `activeOptions: { exact: true }` e calcular o ativo por seção. (2026-10-01)
- Mutação otimista: `setQueriesData` no prefixo `['ledger','transactions']` + snapshot para reverter, `invalidateQueries(['ledger'])` no `onSettled`; query de detalhe com `keepPreviousData` para não desmontar (perde foco do ‹ ›); query nunca devolve `undefined` (use `null`). (2026-10-01)
- Contratos mudam durante a execução paralela: rodar `typecheck` antes de concluir. Recharts em chunk próprio (carga sob demanda). (2026-10-01)
- Recarga do livro-razão após sync centralizada em `useSyncStatus` (`finishedAt` novo invalida `['ledger']`), vale para agendada e manual. (2026-10-01)
- SVG com `<pattern>`/`clipPath` por instância: id de `useId` (React 19 gera `_r_6_`) saneado para `[A-Za-z0-9_-]` serve em `url(#…)`. (2026-10-01)
- Navegar para seção com `hash`: `useFocusTitleOnSectionChange` (shell) foca o h1 num rAF e roubava o foco; respeita hash existente. `scroll-mt-*` vai no elemento que recebe `scrollIntoView` (o h3), não no wrapper, por causa do header fixo no celular. (2026-10-01)
- Separador "·" em linha que quebra no celular vira `flex-wrap` com gap. Teto exato (`over` e restante 0) mostra "No teto" só na apresentação. (2026-10-01)

## Armadilhas conhecidas

- Dois popovers iguais no DOM (um `display:none`) quebram o modo estrito do Playwright: montar só um (`useDesktop()`/`matchMedia`). `sr-only` em `<table>` não esconde a largura: envolver num `<div class="sr-only">`. (2026-10-01)
- Recarregar páginas em sequência rápida estoura `AUTH_RATE_LIMIT` (30/min em `/api/auth/session`) e a SPA cai em "O YuFin não abriu": espaçar cargas ~2 s ou navegar dentro da SPA. (2026-10-01)

- Dev server do Vite na LAN: `server.fs.allow` padrão em monorepo pnpm é a raiz e o deny padrão só cobre `.env*`, certs, `.npmrc`, `.git`; arquivos ignorados pelo git (`.claude/settings.local.json` com token, `.data/`) vazaram (achado A1). Mexer em `server.*` exige reverificar com curl pela LAN. (2026-09-30)
- `server.fs.deny` explícito substitui o default: repetir `.env`, `.env.*`, certs, `.npmrc`, `.git`. Com `fs.allow` explícito incluir `<raiz>/node_modules/.pnpm`. (2026-09-30)
- `fs.allow` confere o caminho lexical, não o realpath: symlinks `node_modules/@yufin/*` expõem fontes (A5); por isso `**/node_modules/@yufin/**` está no deny. (2026-09-30)
- O proxy do Vite normaliza dot-segments antes de encaminhar, então `'/api'` não restringe o destino (`/api/../mcp` chegava ao MCP, A2). O proxy usa `^/api/` com `bypass` que devolve 404. (2026-09-30)
- A API serve o `WEB_DIST` só com os arquivos presentes no boot: depois de rebuild, reiniciar a API. O service worker do PWA segura o bundle antigo em teste manual (desregistrar). (2026-10-01)
- No e2e, "sem erro de console" precisa ignorar o log do navegador de 401/429 esperados e o `console.error` do TanStack Router quando `beforeLoad` falha. `page.goto` para a URL atual recarrega e substitui a entrada do histórico; Playwright trata `aria-disabled="true"` como desabilitado. (2026-10-01)

- Grade de página de coluna única no celular precisa de `grid-cols-[minmax(0,1fr)]` (ou `min-w-0` nos filhos): `truncate` em item de grade estoura 390 px. (2026-10-01)
- Biome `useValidAnchor` acusa `<a href="#id">` com `onClick`; para âncora que também move o foco, `biome-ignore` justificado. Link `<a href="#id">` nativo não passa pelo router: efeito dependente do hash não dispara. (2026-10-01)
- Ao mudar nº de abas/rótulos da navegação, e2e `shell`/`auth` quebram: avisar o QA na pendência. (2026-10-01)
- `inline-flex` com ícone SVG como 1º item deixa a linha de base na borda de baixo do ícone: pôr ícone e texto num único `<span>` (ícone `inline-block align-[-3px]`) para `items-baseline`. (2026-10-01)

## Decisões vigentes

- Plano e metas na web são só leitura; edição pelo chat (decisão de produto). (2026-10-01)

- Card é `rounded-lg` (16), não o `rounded-xl` do shadcn; despesa nunca em vermelho; tokens em `docs/ux/design-system.md` §6. (2026-10-01)
