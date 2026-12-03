# Memória — ui-ux

<!-- Mantida exclusivamente pelo agente curador. Limite: ~150 linhas. Uma linha por fato, com data (AAAA-MM-DD) quando relevante. -->

## Preferências do Yuri

- Prefere TypeScript em toda a stack. Comunicação em português. (2026-09-30)
- Otimizar tempo e processamento: testes, revisão de segurança e curadoria só no fechamento de etapa. (2026-09-30)
- Desktop (uso intenso) e smartphone de primeira classe: revisar em 1280×800 e 390×844, claro e escuro; visual cuidado é requisito. (2026-09-30)
- Login só com senha (sem código): a tela deve ser mínima, base do Entrar ≤ y=330 em 390×844. (2026-09-30)

## Convenções descobertas

- Tokens de cor e escala tipográfica vivem em `docs/ux/design-system.md` §6 (nomes shadcn + `income/expense/warning/danger/interest`); despesa nunca em vermelho; card é `rounded-lg` (16). (2026-10-01)
- Foco programático sem anel só em `:where(main, h1, h2)[tabindex="-1"]:focus`. (2026-10-01)
- Revisão visual: contraste por `getComputedStyle`, build da web + API em porta própria com PGlite em memória; Playwright MCP só grava screenshot dentro do repo (`.playwright-mcp/`). (2026-10-01)
- Tokens `cat-1…6`, `cat-neutral`, `chart-*` validados (skill dataviz) em `design-system.md` §2.4; paleta sem vermelho/magenta (reservados a `danger`/`interest`); "Gasto por categoria" é lista HTML+SVG em cor única, não pizza. (2026-10-01)
- Revisão com dados reais: Playwright em script próprio (`apps/web/node_modules/@playwright/test/index.mjs`) grava screenshot no scratchpad, fora do repo; simular "Claude organizou" com `merchants/bulk-update` (um undo desfaz tudo). (2026-10-01)
- Specs de tela vivem em `docs/ux/telas/` (shell, visao-geral, lancamentos, faturas, entidades); acertar a spec junto quando a revisão muda o desenho. (2026-10-01)
- Simular a sync na revisão: `page.route('**/api/sync/*')` com `serviceWorkers: 'block'` e status montado a partir do schema do contrato; spec em `docs/ux/telas/visao-geral.md` § Atualização automática. (2026-10-01)
- Escala de cinza na revisão: CDP `Emulation.setEmulatedVisionDeficiency {type:'achromatopsia'}`; screenshot de página inteira no celular pinta header/barra fixos no meio (artefato). (2026-10-01)
- Conta de dobra com alturas medidas (linha `home` do card de limites ≈ 68 px), não estimadas; a estimativa errou ~75 px na etapa 06. (2026-10-01)

## Armadilhas conhecidas

- Encerrar o servidor da revisão só pelo PID guardado (`$!`): `grep main.ts` pega os `webServer` do e2e de outros agentes (já aconteceu). Cargas de página em sequência rápida estouram `AUTH_RATE_LIMIT` (30/min). (2026-10-01)
- Dados reais colidem nomes: o grupo de taxonomia "Outros" e um agregado "Outros" ficam duplicados; parcela de fatura futura tem data futura e entra no mês corrente de Lançamentos. (2026-10-01)

- Tailwind 4 `focus:not-sr-only` zera padding (link "Pular para o conteúdo" encolhia): especificar padding com `focus:`. (2026-10-01)
- Texto com número+unidade quebra no meio ("32 / s."): usar espaço não separável ou `whitespace-nowrap`. (2026-10-01)
- Manual no aparelho segue pendente: gerenciador de senha e fallback do popover em Safari sem anchor positioning. (2026-10-01)

- Antes de fixar nº de abas ou largura de rótulo, medir com Playwright + woff2 da Plex; tokens de texto de estado não servem de preenchimento lado a lado (rodar o validador `--pairs all`; por isso `meter-*`). (2026-10-01)
- Revisão que depende de "hoje": API própria via `buildApp({ clock })` em script do scratchpad (relógio não é injetável por env) + `page.clock.setFixedTime` no navegador. (2026-10-01)
- Spec da tela Plano: `docs/ux/telas/plano.md`; barra inferior fica com 4 abas e Entidades vai ao popover "Menu" do header (< 1024). (2026-10-01)

## Decisões vigentes
