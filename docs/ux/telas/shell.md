# Shell autenticado, navegação, guard e sessão

Etapas 02, 03 e 04 · Tokens e componentes: [design-system](../design-system.md) · Login: [login](login.md) · Telas: [visão geral](visao-geral.md) · [lançamentos](lancamentos.md) · [faturas](faturas.md) · [entidades](entidades.md) · [plano](plano.md) · Fonte técnica: `docs/etapas/etapa-02.md` (Anexos A.1 e A.4) e `docs/etapas/etapa-03.md` (Telas).

## Objetivo

Moldura comum a todas as telas protegidas. Ela garante quatro coisas:

1. **Nada protegido aparece sem sessão**, nem por um quadro.
2. **As telas de consulta estão a um clique/toque** de qualquer lugar: Visão geral, Lançamentos, Faturas e Plano. Entidades está a um clique no desktop e a dois toques no celular (ver [Navegação na Etapa 04](#navegação-na-etapa-04)).
3. **O Yuri sabe que está dentro e consegue sair**, vendo até quando a sessão vale.
4. **Quando a sessão cai ou a API some, a tela diz isso com clareza**, sem tela branca nem redirect em loop.

**Pergunta que o shell responde:** "Onde estou e para onde vou?". O conteúdo de cada tela responde o resto.

## Árvore de rotas

```
__root  (createRootRouteWithContext<{ queryClient }>, notFoundComponent)
├── /login                     pública; beforeLoad inverso (logado → sai)
└── _app                       layout sem caminho: navegação + <main> + <Outlet>; beforeLoad = guard
    ├── /                      Visão geral          search: { mes? }
    ├── /lancamentos           Lançamentos          search: { mes?, q?, conta?, tipo?, cat? }
    ├── /faturas               Faturas (escolhe a fatura padrão; ver faturas.md)
    ├── /faturas/$invoiceId    Faturas com uma fatura aberta no detalhe
    ├── /entidades             Entidades            search: { mes?, … } (ver entidades.md)
    └── /plano                 Plano (Etapa 04)     search: { mes? }
```

Rotas novas entram como filhas de `_app`, a menos que sejam deliberadamente públicas. **Não há rota de importação**: a importação é feita pelo Claude Code (MCP).

Título da aba: `Visão geral · YuFin`, `Lançamentos · YuFin`, `Faturas · YuFin` (e `Fatura de outubro · YuFin` no detalhe), `Entidades · YuFin`, `Plano · YuFin`.

## Layout

Dois arranjos, trocados em **1024 px** (`lg`). O conteúdo é o mesmo.

| Largura | Navegação | Conta | Margem do conteúdo |
|---|---|---|---|
| ≥ 1024 px | **Sidebar** fixa à esquerda, 232 px | No pé da sidebar | 32 px; conteúdo até 1120 px |
| 768–1023 px | Header no topo (56 px) + **barra inferior** | No header | 24 px |
| < 768 px | Header no topo (56 px) + **barra inferior** | No header | 16 px |

### Desktop (≥ 1024 px), 1280×800

```
┌────────────────────────┬─────────────────────────────────────────────────────────────────┐
│                        │                                                                 │
│  ▣ YuFin               │   <main id="conteudo">   32 px de margem                        │
│                        │                                                                 │
│  ┌──────────────────┐  │   Visão geral                          ‹ Setembro de 2026 ›     │
│  │ ▦  Visão geral   │  │   Atualizado em 30/09 · 412 lançamentos                         │
│  └──────────────────┘  │                                                                 │
│     ☰  Lançamentos     │   …                                                             │
│     ▭  Faturas         │                                                                 │
│                        │                                                                 │
│                        │                                                                 │
│                        │                                                                 │
│                        │                                                                 │
│                        │                                                                 │
│  ──────────────────    │                                                                 │
│  ◯  Conta           ⌃  │                                                                 │
└────────────────────────┴─────────────────────────────────────────────────────────────────┘
 ← 232 px →              ← 1048 px (984 úteis) →
```

| Elemento | Especificação |
|---|---|
| Sidebar | `position: fixed; inset: 0 auto 0 0; width: 232px`, fundo `card`, borda direita 1 px `border`, padding 20 × 12 (+ safe area à esquerda). `<nav aria-label="Principal">` com `<ul>` |
| Marca | Como na 02 (`<a href="/">`, 28 px + "YuFin" `text-lg`/600, alvo 44), padding-left 8, 24 px até o primeiro item |
| Item de navegação | `<Link>` 44 alto, padding 0 × 12, gap 12, `rounded-md`, ícone 20 (`LayoutDashboard`, `Rows3`, `CreditCard`) + rótulo `text-md`/500 `muted-foreground`. Hover: `bg-muted`, texto `foreground`. 4 px entre itens |
| Item ativo | `aria-current="page"`, `bg-muted`, rótulo `foreground`/600, ícone `primary`. Ativo também em sub-rotas (`/faturas/$id` ativa "Faturas") |
| Pé | Separador 1 px `border`, depois o **botão de conta** em largura total: 48 alto, `rounded-md`, fantasma, ícone pessoa 20 + "Conta" `text-md`/500 + chevron `ChevronUp` 16 à direita. Abre o mesmo menu da 02 (abaixo), **para cima** |
| `<main>` | `margin-left: 232px`; container `max-w-[1120px]`, padding 32 px nas laterais, 28 px no topo, 48 px embaixo |

Não há header no desktop: o título da tela (h1) abre o `<main>`.

### Celular e tablet (< 1024 px), 390×844

```
┌────────────────────────────────────────────┐
│ ▣ YuFin                              ( ◯ ) │  header 56 + safe area (como na 02)
├────────────────────────────────────────────┤
│                                            │
│  <main id="conteudo">                      │
│  …                                         │
│                                            │
│                                            │
├────────────────────────────────────────────┤  borda 1 px border
│    ▦            ☰              ▭           │  barra inferior 64 + safe area
│ Visão geral  Lançamentos     Faturas       │
└────────────────────────────────────────────┘
```

| Elemento | Especificação |
|---|---|
| Header | Igual ao da Etapa 02 (56 px, sticky, marca + botão de conta 44×44), largura total com margens 16/24 |
| Barra inferior | `<nav aria-label="Principal">`, `position: fixed; bottom: 0`, altura 64 + `env(safe-area-inset-bottom)`, fundo `card`, borda superior 1 px `border`. 4 colunas iguais desde a Etapa 04 (ver [Navegação na Etapa 04](#navegação-na-etapa-04)) |
| Aba | `<Link>` em coluna: ícone 24 + rótulo `text-xs`/500, gap 4, `muted-foreground`. Alvo = coluna inteira × 64 |
| Aba ativa | `aria-current="page"`, rótulo `foreground`/600, ícone `primary` dentro de uma pílula 56×28 `bg-muted` `rounded-full` |
| `<main>` | `padding-bottom: calc(64px + env(safe-area-inset-bottom) + 24px)` para o fim da página não ficar sob a barra |

- A barra inferior não some ao rolar (sem "hide on scroll"): estabilidade vale mais que 64 px.
- Teclado virtual: com `interactive-widget=resizes-content` a barra sobe junto com o teclado e cobre campos. Esconda a barra (`hidden`) enquanto um `input`/`textarea` do `<main>` estiver com foco (`:has(main :is(input, textarea):focus)` no CSS do shell).
- Com o popover de categoria aberto como folha inferior, ele fica **acima** da barra (`z-index` maior).

### Cabeçalho de página (padrão das três telas)

```
1280:  Visão geral                                          ‹ Setembro de 2026 ›
       Atualizado em 30/09 · 412 lançamentos

390:   Visão geral                                                  (h1 text-2xl/600)
       ‹  Set 2026  ›                       (linha própria, alinhado à esquerda)
       Atualizado em 30/09 · 412 lançamentos
```

- h1 `text-2xl`/600 `tracking-tight`, `tabIndex=-1` (alvo de foco depois de navegar entre telas). Linha de apoio `text-sm` `muted-foreground`.
- Ações da página (seletor de mês) à direita do h1 no desktop; abaixo dele no celular.
- Ao trocar de tela pela navegação principal, o foco vai para o h1 (anúncio do novo título). Ao trocar só o `?mes`, o foco fica no botão do seletor.

## Mês na URL

- `?mes=AAAA-MM` vale para Visão geral, Lançamentos e Plano (no Plano, só o card de metas usa o mês; o limite superior inclui meses futuros com meta, ver [plano](plano.md#metas-do-mês)). Validação no `validateSearch` da rota: `/^\d{4}-(0[1-9]|1[0-2])$/`; valor inválido é **ignorado** (cai no padrão), sem erro.
- **Padrão sem `?mes`:** o mês corrente em `America/Sao_Paulo`, **a menos que** ele não tenha nenhum lançamento; nesse caso, o mês do lançamento mais recente com data ≤ hoje (`max(accounts[].lastTransactionDate)` limitado a hoje). Assim, no dia 1º o Yuri não abre num mês vazio. A URL não é reescrita: o seletor mostra o mês efetivo.
- A navegação principal **preserva o `mes`** entre Visão geral, Lançamentos e Plano (o `<Link>` repassa `search: (s) => ({ mes: s.mes })`). Faturas e Entidades não recebem o `mes` pela navegação.
- Links internos que levam para Lançamentos (clique numa categoria, "Ver" do aviso sem categoria, "Ver em Lançamentos" da fatura) montam o `search` completo, por exemplo `/lancamentos?mes=2026-09&cat=<id>`.
- Trocar de mês usa `replace: false` (o Voltar do navegador volta ao mês anterior).

## Navegação na Etapa 04

A Etapa 03 terminou com quatro itens (Visão geral, Lançamentos, Faturas e Entidades). A Etapa 04 traz o **Plano**.

| Onde | Itens, nesta ordem |
|---|---|
| Sidebar (≥ 1024) | Visão geral (`LayoutDashboard`) · Lançamentos (`Rows3`) · Faturas (`CreditCard`) · **Plano** (`Target`) · Entidades (`Store`) |
| Barra inferior (< 1024) | Visão geral · Lançamentos · Faturas · **Plano**. **4 abas**, `grid-cols-4` |
| Menu do header (< 1024) | **Entidades** entra no popover do botão de conta, acima de "Sessão até" |

**Por que a barra fica em 4 e Entidades sai dela.** Medido com a IBM Plex Sans a 13 px (2026-10-01): "Lançamentos" ocupa 80 px em peso 500 e 81 px em peso 600. Com 5 abas em 390 px, cada coluna tem 78 px (64 em 320 px): o rótulo não cabe sem abreviar ("Lançam."), e abreviar a navegação principal é pior do que mover um item. Entre os cinco, Entidades é o que o Yuri menos usa no celular, porque quem organiza entidades é o Claude, e ela já é alcançável pelo "Todas as entidades →" da Visão geral. O Plano responde "estou no ritmo?", que é consulta rápida típica de celular. Por isso ele fica com a quarta aba, a mais perto do polegar.

- O **Plano** fica antes de Entidades na sidebar, para a ordem ser a mesma nos dois arranjos (as 4 primeiras posições coincidem).
- `sectionOf` ganha `/plano` → `plan`; a aba fica ativa também com `?mes`.
- O link do Plano repassa o `mes` (acima).

**Entidades no menu do header (< 1024).** O popover do botão de conta ganha, no topo, um link "Entidades" (ícone `Store` 20 + rótulo `text-base`/500, 48 de altura, fantasma, `aria-current="page"` quando em `/entidades`), seguido de um divisor `border` e do conteúdo de sempre ("Sessão até", "Sair"). O `aria-label` do botão passa de "Menu da conta" para **"Menu"**, porque agora ele leva também a uma tela. Na sidebar (≥ 1024), o popover não muda: Entidades já está na lista. Ao abrir, o foco continua indo para o primeiro item focável (agora "Entidades"). O resto (Esc, toque fora, retorno do foco) segue igual.

```
┌──────────────────────────────┐
│ ▢  Entidades                 │  48 alto, link
├──────────────────────────────┤
│ Sessão até 07/10             │
├──────────────────────────────┤
│ ⇥  Sair                      │
└──────────────────────────────┘
```

## Menu da conta

Mesmo componente da Etapa 02: **popover nativo** (`<div id="menu-conta" popover="auto">`), padrão *disclosure*, sem `role="menu"`.

```
┌──────────────────────────────┐
│ Sessão até 07/10             │  text-sm, muted-foreground, 44 alto
├──────────────────────────────┤  borda 1 px
│ ⇥  Sair                      │  48 alto, text-base/500, fantasma
└──────────────────────────────┘
  largura 240 · rounded-lg · bg popover · shadow-popover · padding 4
```

**Posição.** O mesmo popover, ancorado em botões diferentes conforme o layout (só um dos dois botões existe no DOM por vez, ou ambos com o mesmo `anchor-name` mas um `display: none`):

| Layout | Âncora | Posição | Fallback sem anchor positioning |
|---|---|---|---|
| < 1024 (header) | botão 44×44 do header | abaixo, alinhado à direita, 4 px: `top: anchor(bottom); right: anchor(right)` | `position: fixed; top: calc(env(safe-area-inset-top) + 60px); right: 16px` (24 em `md`) |
| ≥ 1024 (sidebar) | botão "Conta" do pé da sidebar | **acima**, alinhado à esquerda, 4 px: `bottom: anchor(top); left: anchor(left)` | `position: fixed; bottom: 76px; left: 12px` |

O popover nunca aparece no centro da tela (o padrão do navegador). Abertura, foco, fechamento, "Sessão até" e "Sair" seguem exatamente a Etapa 02:

**Abrir:** o foco vai para "Sair" (no evento `toggle` com `newState === 'open'`). `aria-expanded` acompanha o mesmo evento. Animação: só opacidade, 120 ms, e zero com `reduced-motion`.

**Fechar:** Esc, toque fora ou o próprio botão. O foco volta ao botão de conta, comportamento nativo do popover que precisa ser conferido. Se não voltar, devolva-o manualmente no `toggle` `closed` quando o foco estava dentro do popover.

**Semântica:** padrão *disclosure* (botão + região). **Não** use `role="menu"` nem `aria-haspopup`. O conteúdo tem uma linha informativa e um único botão, e `aria-haspopup` faria o leitor de tela anunciar um menu com navegação por setas que não existe. Isso diverge do Anexo A.4 de propósito.

### "Sessão até"

- **Vencimento efetivo** = `min(session.expiresAt, session.idleExpiresAt)`, vindos do cache da query de sessão. É o que vence primeiro: 30 dias absolutos ou 7 dias sem uso.
- Formatação no fuso `America/Sao_Paulo` (`Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', … })`):
  - outro dia → **`Sessão até 07/10`** (`day: '2-digit', month: '2-digit'`);
  - mesmo dia civil de hoje → **`Sessão até hoje, 18:40`** (`hour: '2-digit', minute: '2-digit'`), para que "até 30/09" não engane no próprio dia 30.
- Como `idleExpiresAt` avança com o uso, a data muda conforme o Yuri usa o app. É o comportamento esperado.
- Algarismos com `tabular-nums`.

### "Sair"

| Estado | Visual / texto | Comportamento |
|---|---|---|
| Normal | ícone sair + **Sair** | Sem confirmação: sair é barato e reversível, basta entrar de novo |
| Saindo | **Saindo…**, `aria-busy`, cliques ignorados | `POST /api/auth/logout` |
| Sucesso (204) ou 401 | — | Já está fora. Segue o fluxo de logout abaixo |
| Rede / 5xx | Aviso de erro **dentro do popover**, acima de "Sair": **Não deu para sair. Confira a conexão e tente de novo.** (`role=alert`). O botão volta a "Sair" | O cookie é HttpOnly e não pode ser apagado pelo cliente, então não finja que saiu |

## Splash / pending

Aparece enquanto o `beforeLoad` espera a sessão, no primeiro carregamento ou quando o cache foi limpo.

```
┌────────────────────────────────────────────┐
│                                            │
│                                            │
│                   ▣                        │  marca 48 px, centro, ~38% da altura
│                                            │
│                                            │
└────────────────────────────────────────────┘
```

- Só a marca, sem texto visível, spinner nem animação. Inclui `<p role="status" class="sr-only">Carregando…</p>`.
- `pendingMs: 300`, `pendingMinMs: 300`: abaixo de 300 ms não aparece nada (não pisca). Se aparecer, fica pelo menos 300 ms.
- O fundo é `background` desde o primeiro byte (vem de `styles.css`), então não há flash branco no tema escuro.
- **Nunca** renderize o header nem o conteúdo de `_app` antes do guard resolver. O splash é do `pendingComponent` da rota, não um estado dentro do layout.

## Guard e redirects

### Query de sessão

```ts
export const sessionQuery = queryOptions({
  queryKey: ['auth', 'session'],
  queryFn: () => api.call(endpoints.authSession, {}),
  staleTime: 5 * 60_000,
  refetchOnWindowFocus: true,
  retry: 1,
});
```

### `_app.beforeLoad`

```ts
beforeLoad: async ({ context, location }) => {
  const state = await context.queryClient.ensureQueryData(sessionQuery); // erro de rede/5xx sobe → errorComponent
  if (!state.authenticated) {
    throw redirect({ to: '/login', search: { redirect: location.href }, replace: true });
  }
  return { session: state.session };
}
```

### `/login.beforeLoad` (inverso)

```ts
beforeLoad: async ({ context, search }) => {
  const state = await context.queryClient.ensureQueryData(sessionQuery);
  if (state.authenticated) throw redirect({ href: safeRedirect(search.redirect), replace: true });
}
```

Se a sessão falhar com erro de rede no `/login`, **mostre o formulário mesmo assim**. O próprio login vai dizer "Sem conexão…" ao enviar. Erro no `/login.beforeLoad` não deve levar à tela de erro do boot.

### Sanitização do `redirect`

Uma função pura, `safeRedirect(value: unknown): string`, que devolve `/` em qualquer dúvida:

1. não é string, é vazio ou tem mais de 512 caracteres → `/`;
2. tem caractere de controle ou `\` em qualquer posição → `/`;
3. não começa com `/`, ou começa com `//` → `/`;
4. `new URL(value, 'https://yufin.invalid')` tem `origin` diferente de `https://yufin.invalid` → `/` (pega `/\evil`, `/%5Cevil` normalizado e similares);
5. o `pathname` resultante é `/login` (ou começa com `/login/`), ou começa com `/api/` ou `/mcp` → `/`;
6. caso contrário, devolve `pathname + search + hash` da URL parseada.

| Entrada | Saída |
|---|---|
| `/` | `/` |
| `/fatura?mes=2026-09#total` | `/fatura?mes=2026-09#total` |
| `//evil.example` | `/` |
| `/\evil.example` | `/` |
| `https://evil.example/` | `/` |
| `javascript:alert(1)` | `/` |
| `/login?redirect=/x` | `/` |
| `/api/status` | `/` |
| `undefined`, `''`, `123` | `/` |

A navegação final usa `router.navigate({ href, replace: true })`. O login nunca fica no histórico depois do sucesso.

## Sessão expirada (401)

Qualquer query ou mutação que receba `ApiError` com **`code === 'UNAUTHENTICATED'`** (nunca "qualquer 401", porque o login devolve `INVALID_CREDENTIALS` com 401):

1. se já houver um tratamento em curso (flag de módulo) ou se a rota atual for `/login`, ignore. Isso evita cinco queries gerando cinco navegações;
2. `queryClient.clear()`;
3. `router.navigate({ to: '/login', search: { motivo: 'expirada', redirect: <href atual> }, replace: true })`;
4. a flag é zerada quando o login tem sucesso.

O lugar é o `onError` do `QueryCache` e do `MutationCache`. Mutações que tratam o próprio 401 (o logout) marcam `meta: { authRedirect: false }`, e o handler global respeita essa marca.

O Yuri volta para onde estava depois de entrar de novo, e a tela de login explica o motivo com "Sua sessão terminou. Entre de novo para continuar.".

## Logout

1. `POST /api/auth/logout` (corpo vazio; o navegador envia `Origin`);
2. 204 ou 401 → `queryClient.clear()` → `router.navigate({ to: '/login', search: { motivo: 'saiu' }, replace: true })` → `router.invalidate()`. **A navegação vem antes da invalidação** (aprovado na revisão visual da Etapa 02): invalidar com o cache vazio ainda no `_app` roda o guard, que redireciona para `/login?redirect=…` e engole o `motivo=saiu`. Saindo primeiro, o `/login` resolve a sessão (`authenticated: false`) e o `invalidate` seguinte só reavalia a rota pública. O `/login` remonta por `key={motivo}`, para que o aviso apareça mesmo se o Yuri já estiver na tela de login;
3. falha de rede/5xx → aviso no popover (tabela acima) e nada é limpo.

**Voltar depois de sair:** o histórico anterior aponta para rotas protegidas. Como o cache foi limpo, o guard busca a sessão, recebe `authenticated: false` e manda para o login. Para o bfcache, adicione `window.addEventListener('pageshow', e => { if (e.persisted) router.invalidate() })`, invalidando também a query de sessão. O service worker **nunca** guarda `/api/*` em cache (confira `navigateFallbackDenylist` e a ausência de `runtimeCaching` para `/api`).

## Erro de API no boot

Quando `ensureQueryData(sessionQuery)` falha no `_app` (rede ou 5xx; o endpoint de sessão nunca dá 401), é o `errorComponent` do `_app` que aparece. **Não redirecione** para o login, porque o problema não é a sessão.

```
┌────────────────────────────────────────────┐
│  ▣ YuFin                                   │  sem botão de conta (não sabemos se há sessão)
├────────────────────────────────────────────┤
│                                            │
│  O YuFin não abriu                         │  h1 text-2xl/600
│                                            │
│  ┌ (x) Sem conexão com o YuFin. Confira ─┐ │  aviso de erro
│  │     a internet e tente de novo.       │ │
│  └───────────────────────────────────────┘ │
│                                            │
│  ┌──────────────────┐                      │
│  │  Tentar de novo  │                      │  botão neutro 44, alinhado à esquerda
│  └──────────────────┘                      │
```

| Causa | Texto do aviso |
|---|---|
| `TypeError` (sem rede) | **Sem conexão com o YuFin. Confira a internet e tente de novo.** |
| 5xx / resposta inválida | **O YuFin não respondeu. Tente de novo em instantes.** |

"Tentar de novo" → `queryClient.resetQueries({ queryKey: ['auth','session'] })` + `router.invalidate()`. Enquanto tenta, mostra "Tentando…" com `aria-busy`. Ao abrir, o foco vai para o h1 (`tabIndex=-1`). Texto da aba: `YuFin`.

O erro de boot usa só o header simples (marca, sem botão de conta) em **todas** as larguras: sem sessão confirmada, não há sidebar nem barra inferior.

## Home

A home provisória da Etapa 02 (card "Sistema") sai. A rota `/` passa a ser a [Visão geral](visao-geral.md). O diagnóstico (canal, ambiente, commit) continua disponível pelo `get_status` do MCP.

## Página não encontrada

Mantém a de hoje ("Página não encontrada" / "Esse endereço não existe no YuFin." / "Voltar ao início"), trocando as classes cruas pelos tokens. Fica no `__root`. Ela não mostra dado nenhum, então não precisa de guard.


## Critérios de revisão (fechamento)

Etapa 02 (continuam valendo):

- [ ] Sem flash: abrir `/` sem sessão (rede lenta simulada) mostra splash ou nada, nunca a navegação nem o conteúdo.
- [ ] `/` sem sessão → `/login?redirect=%2F`. Depois de entrar, volta ao destino (inclusive `/lancamentos?mes=2026-09&cat=…`). `/login?redirect=//evil.example` → `/` depois do login.
- [ ] `/login` com sessão → redireciona sem mostrar o form.
- [ ] "Sessão até dd/mm" usa `min(expiresAt, idleExpiresAt)` no fuso de São Paulo.
- [ ] Menu: Esc fecha e devolve o foco ao botão. Toque fora fecha. "Sair" tem 48 px.
- [ ] Sair → `/login?motivo=saiu` com o aviso. Voltar do navegador não mostra conteúdo protegido (também com bfcache).
- [ ] Sessão revogada no servidor (`revoke_web_sessions` pelo MCP) → próxima chamada leva a `/login?motivo=expirada&redirect=…` uma única vez.
- [ ] API parada → tela "O YuFin não abriu" com "Tentar de novo". Sem redirect nem loop.

Etapa 03:

- [ ] **1280×800:** sidebar de 232 px com marca, 3 itens e "Conta" no pé; sem header; conteúdo com 32 px de margem; nenhum scroll horizontal.
- [ ] **390×844:** header 56 + barra inferior 64 (+ safe area) com 3 abas; o fim de cada tela não fica escondido sob a barra.
- [ ] Em 1023 e 1024 px o arranjo troca sem quebrar (sem sidebar e barra ao mesmo tempo).
- [ ] Item ativo marcado por `aria-current`, peso e fundo (não só cor), também em `/faturas/$id`.
- [ ] Menu da conta: abre para baixo no header e para cima na sidebar, ancorado ao botão, nunca centralizado.
- [ ] `?mes` inválido não quebra a tela; sem `?mes`, abre no mês correto (regra acima); o `mes` passa de Visão geral para Lançamentos e volta.
- [ ] Trocar de tela leva o foco ao h1; Tab a partir do topo alcança "Pular para o conteúdo", a navegação e o conteúdo, nessa ordem.
- [ ] Teclado virtual aberto no celular não cobre a busca de Lançamentos com a barra inferior.
- [ ] Claro e escuro. Nenhuma classe crua (`neutral-`, `red-`, `emerald-`, `violet-`…). Sem erro de console nem de CSP. Fonte só da própria origem.

Etapa 04:

- [ ] Sidebar com 5 itens (Plano entre Faturas e Entidades); barra inferior com 4 abas (Visão geral, Lançamentos, Faturas, Plano), sem rótulo cortado em 320 e 390 px.
- [ ] No celular, Entidades abre pelo menu do header (primeiro item, 48 px); o botão se anuncia como "Menu".
- [ ] `?mes` passa de Visão geral e Lançamentos para Plano e volta; "Ver plano" na home leva o mês junto.
