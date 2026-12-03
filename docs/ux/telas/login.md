# Tela: Login (`/login`)

Etapa 02 · Tokens e componentes: [design-system](../design-system.md) · Shell, guard e redirects: [shell](shell.md) · Fonte técnica: `docs/etapas/etapa-02.md`, Anexos A.1 e A.4.

## Objetivo

Deixar o Yuri entrar no celular ou no desktop em segundos, **só com a senha**, numa tela e num envio, e de um jeito que o gerenciador de senhas consiga salvar e preencher.

**Pergunta que a tela responde:** "Como eu entro?". Não há mais nada nela.

> Simplificação de 2026-09-30 (pedido do Yuri): o login web deixou de pedir o código TOTP de 6 dígitos. O corpo do POST é só `{ password }`.

## Hierarquia

1. Marca [Y] YuFin, que diz onde ele está.
2. Título "Entrar" e uma linha dizendo o que é pedido.
3. Senha.
4. Aviso (só quando houver).
5. Botão "Entrar".

A tela pública não mostra o nome do dono, não tem "esqueci a senha" (a recuperação é rodar `pnpm auth:setup`, fora do app), não tem "lembrar de mim" (a sessão é sempre de 30 dias / 7 sem uso), não tem ilustração e não tem card.

## Wireframe — 390 × 844

O formulário fica alinhado ao topo para sobrar espaço para o teclado. As coordenadas valem para o viewport sem safe area (Safari com barra, Playwright). No PWA standalone, soma-se `env(safe-area-inset-top)` ao respiro de cima.

```
x=0                                          390
┌────────────────────────────────────────────┐ y=0
│                                            │   respiro 24 (+ safe area)
│  ▣ YuFin                                   │ 24–56   marca 28 px + "YuFin" lg/600
│                                            │   32
│  Entrar                                    │ 88–122  h1 2xl/600
│  Digite a sua senha do YuFin.              │ 126–148 md, muted-foreground
│                                            │   24
│  Senha                                     │ 172–192 rótulo sm/500
│  ┌──────────────────────────────────┬────┐ │ 198–246 input 48, olho 48×48
│  │ ••••••••••••                     │ ◉  │ │
│  └──────────────────────────────────┴────┘ │
│                                            │   24
│  ┌ aviso (quando houver) ───────────────┐  │   +~64, +16 de gap
│  └──────────────────────────────────────┘  │
│  ┌───────────────────────────────────────┐ │ 270–318 (sem aviso)
│  │                Entrar                 │ │ botão primário 48, largura total
│  └───────────────────────────────────────┘ │
│                                            │
│                (vazio)                     │   espaço do teclado
│                                            │
└────────────────────────────────────────────┘ y=844
  ← 16 →                                ← 16 →
```

- **Critério:** sem aviso, a base do botão Entrar fica em y ≤ 330. Com aviso de até duas linhas, fica em y ≤ 410.
- O texto é todo alinhado à esquerda. Só o rótulo do botão é centralizado.
- O olho fica **dentro** do campo, à direita: o input ganha `padding-right: 48px` e o botão ocupa 48×48 sobre a borda direita.
- Em 320 px de largura, nada rola na horizontal.

## Wireframe — desktop 1280 × 800

```
┌────────────────────────────────────────────────────────────────────────────┐
│                                                                            │
│                                                                            │   topo ~18vh (≈144)
│                         ▣ YuFin                                            │
│                                                                            │
│                         Entrar                                             │
│                         Digite a sua senha do YuFin.                       │
│                                                                            │
│                         Senha                                              │
│                         ┌──────────────────────────────┬────┐              │
│                         │                              │ ◉  │              │
│                         └──────────────────────────────┴────┘              │
│                                                                            │
│                         ┌───────────────────────────────────┐              │
│                         │              Entrar               │              │
│                         └───────────────────────────────────┘              │
│                         ←──────────── 380 px ────────────→                 │
└────────────────────────────────────────────────────────────────────────────┘
```

O desktop usa a mesma coluna, com 380 px de largura fixa e centralizada na horizontal. O conteúdo fica alinhado à esquerda dentro dela. Fundo `background`, sem card, sem sombra e sem imagem lateral.

## Estrutura e atributos

```html
<main id="conteudo">
  <h1 id="login-title">Entrar</h1>
  <p>Digite a sua senha do YuFin.</p>
  <form method="post" action="/api/auth/login" noValidate aria-labelledby="login-title" aria-busy="false">
    <!-- 1. usuário oculto: só para o gerenciador de senhas -->
    <input id="login-username" name="username" type="text" autocomplete="username"
           value="yufin" readonly tabindex="-1" aria-hidden="true" class="(fora da tela, 1×1)">
    <!-- 2. senha -->
    <label for="login-password">Senha</label>
    <input id="login-password" name="password" type="password" autocomplete="current-password"
           enterkeyhint="go" autocapitalize="off" autocorrect="off" spellcheck="false" autofocus
           aria-describedby="(login-password-error quando houver)">
    <button type="button" aria-label="Mostrar senha" aria-pressed="false" aria-controls="login-password">◉</button>
    <!-- 3. aviso (um por vez) -->
    <div id="login-notice" role="alert|status">…</div>
    <!-- 4. -->
    <button type="submit">Entrar</button>
  </form>
  <div class="sr-only" aria-live="assertive" id="login-countdown-live"></div>
</main>
```

Detalhes:

| Campo | Regra |
|---|---|
| Usuário oculto | O valor fixo genérico `yufin` dá ao gerenciador um "usuário" para salvar a credencial sem expor o nome do dono. Ele fica fora da tela (`position:absolute; left:-9999px; width:1px; height:1px; opacity:0`) e **não** pode usar `display:none` nem `hidden`, porque alguns gerenciadores ignoram campos assim. Não entra no corpo do POST. |
| Senha | `type=password`, 16 px. O valor é preservado em todo erro, exceto quando a página é desmontada. Nunca vai para URL, log ou `localStorage`. |
| Mostrar/ocultar | Botão de alternância 48×48 com rótulo fixo "Mostrar senha" e o estado em `aria-pressed`. O ícone troca entre olho e olho cortado. O foco fica no botão e o cursor do campo é preservado. Fica na ordem de Tab (senha → olho → Entrar). |
| Enter na senha / "Ir" | Envia. |
| Foco inicial | Senha (`autofocus`), inclusive quando há aviso de `motivo`. |

Não há auto-envio: o Yuri toca "Entrar", "Ir" no teclado ou Enter. O autofill do gerenciador só preenche.

## Estados e textos exatos

Há um único **aviso** por vez, no lugar entre a senha e o botão. Um aviso novo substitui o anterior. Editar a senha apaga o erro de campo, mas o aviso continua até o próximo envio.

| Estado | Gatilho | O que muda | Texto | Variante / anúncio |
|---|---|---|---|---|
| Inicial | — | — | — | — |
| Chegou por expiração | `?motivo=expirada` | aviso ao abrir | **Sua sessão terminou. Entre de novo para continuar.** | info · `role=status` |
| Chegou por "Sair" | `?motivo=saiu` | aviso ao abrir | **Você saiu do YuFin.** | info · `role=status` |
| Senha vazia | envio local | erro sob o campo, `aria-invalid`, foco na senha | **Digite a senha.** | erro de campo |
| Enviando | POST em curso | campo `readOnly`, `aria-busy="true"` no form, botão "Entrando…" e cliques ignorados | **Entrando…** (no botão) | — |
| Senha recusada | 401 `INVALID_CREDENTIALS` | mantém a senha, foca o campo e **seleciona** o texto (redigitar substitui). O campo não recebe `aria-invalid`: a mensagem vem pelo aviso | **Senha incorreta.** | erro · `role=alert` |
| Bloqueio | 429 `TOO_MANY_ATTEMPTS` | mantém a senha, botão com `aria-disabled` e envio bloqueado, campo editável, contagem regressiva visível | **Muitas tentativas. Tente de novo em 4 min 32 s.** | atenção · ver [Bloqueio](#bloqueio-429) |
| Fim do bloqueio | contagem chega a 0 | botão volta, aviso troca | **Pode tentar de novo.** | info · anúncio único |
| Sem conexão | `fetch` falhou (`TypeError`) | mantém a senha | **Sem conexão com o YuFin. Confira a internet e tente de novo.** | erro · `role=alert` |
| Servidor fora | 5xx (exceto 503 abaixo) ou resposta não-JSON | mantém a senha | **O YuFin não respondeu. Tente de novo em instantes.** | erro · `role=alert` |
| Login não configurado | 503 `AUTH_NOT_CONFIGURED` | mantém a senha | **O acesso ainda não foi configurado neste servidor.** | erro · `role=alert` |
| Origem recusada | 403 `ORIGIN_REJECTED` | mantém a senha | **Este endereço não é aceito pelo YuFin. Abra o app pelo endereço de sempre.** | erro · `role=alert` |
| Outro 4xx (ex.: 415) ou resposta fora do contrato (`ContractError`) | — | mantém a senha | **O YuFin recusou o pedido. Recarregue a página e tente de novo.** | erro · `role=alert` |
| Já autenticado | sessão válida ao abrir `/login` | não renderiza o form, redireciona (replace) para o `redirect` sanitizado ou `/` | — | — |
| Sucesso | 200 com `SessionInfo` | grava a sessão no cache e navega com `replace` para o `redirect` sanitizado ou `/` | — | foco vai para o `<main>` da tela de destino |

Texto da aba: `Entrar no YuFin`.

### Bloqueio (429)

- **Duração:** `details.retryAfterSeconds` do corpo (validado com `TooManyAttemptsDetailsSchema`). Se não vier, usa o cabeçalho `Retry-After`. Se nenhum dos dois vier, 60 s. O valor 0 é tratado como 1 s.
- **Relógio:** guarda o **instante final** (`Date.now() + s*1000`) e recalcula a cada segundo e em `visibilitychange`. Não decrementa contador, para que a contagem não atrase quando a aba fica em segundo plano.
- **Formato:** ≥ 60 s → `N min S s` (`4 min 32 s`, `1 min 5 s`, `15 min`). < 60 s → `S s` (`45 s`). Algarismos com `tabular-nums`, para o texto não tremer. Não há formato em horas: o teto é 15 min.
- **Anúncio:** o aviso visível **não** é região viva, porque senão o leitor leria a cada segundo. A região `sr-only` `aria-live="assertive"` recebe só duas mensagens: no início, "Muitas tentativas. Tente de novo em 4 min 32 s." e no fim, "Pode tentar de novo.".
- **Recarregar a página** perde a contagem local. O servidor continua bloqueando e devolve outro 429 com o tempo restante, o que basta.
- O teto do bloqueio é 15 min (`Retry-After` ≤ 900 s). Não existe mais disjuntor/lockdown de 24 h. A tela não explica o mecanismo.

### Transições de foco

| Evento | Foco vai para |
|---|---|
| Abrir a tela | Senha |
| Erro local (senha vazia) | Senha |
| 401 | Senha, com o texto selecionado |
| 429 / rede / 5xx / 503 / 403 | Permanece onde estava. O aviso é anunciado por `role=alert` |
| Sucesso | `<main>` da rota de destino (`tabIndex=-1`) |

## Contrato esperado da API

Endpoints de `@yufin/contracts` (`packages/contracts/src/endpoints/auth.ts`), alinhados ao Anexo A.1:

| Uso na tela | Endpoint | Resposta |
|---|---|---|
| Decidir se mostra o form (no `beforeLoad`) | `authSession` · `GET /api/auth/session` · público | **200 sempre**: `{ authenticated: false }` ou `{ authenticated: true, session: SessionInfo }`. Sessão inválida apaga o cookie |
| Entrar | `authLogin` · `POST /api/auth/login` · público · corpo `{ password }` | 200 `SessionInfo` `{ id, createdAt, expiresAt, idleExpiresAt }` + cookie `__Host-yufin_session` (prod) / `yufin_session` (dev) |

Erros no formato único `{ error: { code, message, details? } }` (`ApiError.code`):

| Status | `code` | Na tela |
|---|---|---|
| 401 | `INVALID_CREDENTIALS` | Senha recusada |
| 429 | `TOO_MANY_ATTEMPTS` | Bloqueio. `details.retryAfterSeconds` + cabeçalho `Retry-After`. Vale também para o excesso do semáforo de argon2 |
| 503 | `AUTH_NOT_CONFIGURED` | Login não configurado |
| 403 | `ORIGIN_REJECTED` | Origem recusada |
| 415 | (formato único) | Outro 4xx |
| 401 | `UNAUTHENTICATED` | **Nunca** no login. É o código das rotas protegidas, tratado no [shell](shell.md#sessão-expirada-401) |

**Cuidado:** o `onError` global do QueryCache/MutationCache trata **apenas** `code === 'UNAUTHENTICATED'`, nunca "qualquer 401". Se tratar qualquer 401, um `INVALID_CREDENTIALS` no login dispararia o fluxo de sessão expirada.

Requisitos para o cliente:

- O POST vai com `Content-Type: application/json`. O `Origin` é enviado pelo navegador (mesma origem), e o proxy do Vite precisa de `changeOrigin: false`.
- A senha nunca entra em query string, `console`, telemetria ou estado persistente.
- No sucesso, `queryClient.setQueryData(sessionQueryKey, { authenticated: true, session })` **antes** de navegar, para que o `beforeLoad` do layout protegido não refaça a ida à API nem mostre o splash.

## Parâmetros de busca da rota

`validateSearch` com Zod: `{ redirect?: string, motivo?: 'expirada' | 'saiu' }`. `motivo` desconhecido é ignorado sem erro. `redirect` é sanitizado conforme o [shell](shell.md#sanitização-do-redirect) antes de qualquer uso.

## Critérios de revisão (fechamento)

- [ ] 390×844 e 1280×800, claro e escuro: confere com os wireframes. Sem aviso, base do Entrar ≤ y=330.
- [ ] Sem scroll horizontal em 320 e 390.
- [ ] Inputs com 16 px de fonte e 48 px de altura. Olho 48×48. Botão 48.
- [ ] Atributos: `autocomplete` (`username`, `current-password`), `enterkeyhint=go`, `autocapitalize=off`, `spellcheck=false`. Usuário oculto fora da tela e fora da ordem de Tab.
- [ ] Enter (ou "Ir" no teclado) na senha envia. O POST leva só `{ password }`.
- [ ] Tab: senha → olho → Entrar. Anel de foco visível em todos.
- [ ] Cada estado da tabela com o texto **exato** e a variante certa. Leitor de tela anuncia o 401 e o início/fim do 429, sem ler a contagem a cada segundo.
- [ ] 401 mostra "Senha incorreta.", mantém a senha, foca e seleciona o campo.
- [ ] Nenhum nome do dono na tela nem no HTML.
- [ ] Fonte servida pela própria origem. Sem violação de CSP nem erro no console.
- [ ] Manual no aparelho do Yuri: o gerenciador oferece salvar após o primeiro login e preenche a senha depois.
