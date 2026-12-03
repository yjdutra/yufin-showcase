# Design system do YuFin

Status: **Etapa 06** (Etapa 04: Plano, metas do mês, Caixinha, fases e regras; Etapa 06: card "Quanto ainda posso gastar" na home e segmento "parcelas antigas" na barra de meta, §5.14). A alternância manual de tema fica para depois.

Telas: [login](telas/login.md) · [shell](telas/shell.md) · [visão geral](telas/visao-geral.md) · [lançamentos](telas/lancamentos.md) · [faturas](telas/faturas.md) · [entidades](telas/entidades.md) · [plano](telas/plano.md).

## 1. Princípios

O YuFin tem um único usuário: o Yuri, no desktop (uso intenso, análise) e no celular (consulta rápida), querendo resposta rápida para "quanto posso gastar", "como está a fatura" e "estou saindo do crédito?". Dinheiro já gera ansiedade, então a interface precisa transmitir clareza e controle. Ela não deve soar alarmes o tempo todo.

1. **Uma pergunta por tela.** O número que responde vem primeiro, grande. O detalhe vem depois, menor.
2. **A hierarquia se faz com tamanho e peso.** Cor serve para comunicar estado: entrada, atenção, erro/estourado e juros. Ela nunca serve de enfeite nem de ênfase genérica.
3. **Gastar dinheiro não é erro.** Despesa usa a cor do texto e o sinal "−". O vermelho fica reservado para erro e orçamento estourado. Se toda despesa aparecesse em vermelho, a tela inteira viraria alarme e o alarme de verdade deixaria de ser notado.
4. **Juros sempre aparecem, em magenta.** São o custo que o Yuri quer eliminar. A cor magenta vem sempre acompanhada do rótulo ou do ícone "%".
5. **Estado nunca depende só de cor.** Toda cor de estado vem junto de um sinal, ícone ou palavra.
6. **Sóbrio e plano.** Não há gradiente, ilustração nem sombra decorativa. A identidade fica na marca [Y] em índigo e nos números bem compostos (tabulares, sinal tipográfico correto). Esse é o único lugar onde o sistema se permite ter personalidade.
7. **Desktop e celular são de primeira classe.** Desde a Etapa 03 o desenho parte do desktop (1280×800), que o Yuri usa mais; o celular (390×844) recebe a versão responsiva da mesma interface. Não existe um segundo produto: muda o arranjo (sidebar × barra inferior, tabela × cards), não o conteúdo.
8. **Acessibilidade AA** como piso: texto com 4,5:1, bordas de campo e foco com 3:1, alvos ≥ 44 px (48 px nas ações principais) e navegação completa por teclado.

## 2. Cor

### 2.1 Significado financeiro

| Papel | Token | Uso | Nunca |
|---|---|---|---|
| Texto e **despesa** | `foreground` / `expense` | Texto corrido, valores de saída com "−" (U+2212) | — |
| **Entrada** | `income` | Valores de entrada com "+", sempre com o sinal | Decorar "sucesso" genérico |
| **Atenção** | `warning` / `warning-soft` | Orçamento perto do limite, bloqueio temporário de login (429), avisos que pedem cuidado mas não são erro | Erro |
| **Erro / estourado** | `danger` (= `destructive`) / `danger-soft` | Falha de operação, credencial recusada, orçamento estourado, ação destrutiva | Despesa comum |
| **Juros** | `interest` / `interest-soft` | Juros, IOF, encargos e rotativo, sempre com "%" ou rótulo "Juros" | Qualquer outra coisa |
| **Acento** | `primary` | Ação principal da tela, link, foco, marca | Valores monetários |
| Neutros | `background`, `card`, `muted`, `muted-foreground`, `border`, `input` | Superfícies, texto secundário, divisores, borda de campo | — |

O acento é **índigo** (#5B3FD1 / #A18CF7). Ele foi escolhido para não se confundir com o roxo do Nubank (#820AD1): o YuFin é a ferramenta do Yuri e não deve parecer o app do banco.

### 2.2 Tokens (claro e escuro) com contraste

Contraste WCAG 2.x, calculado em 2026-09-30. O escuro é aplicado por `prefers-color-scheme: dark` e ainda não tem alternância manual.

| Token | Claro | Escuro | Contraste claro | Contraste escuro |
|---|---|---|---|---|
| `background` | `#F5F6F8` | `#0E1217` | — | — |
| `card` / `popover` | `#FFFFFF` | `#161B22` | — | — |
| `foreground` (texto, despesa) | `#141A22` | `#E6EAF0` | 16,2 bg · 17,5 card | 15,6 bg · 14,3 card |
| `muted` (superfície secundária) | `#ECEFF3` | `#1E242C` | fg sobre muted 15,2 | 12,9 |
| `muted-foreground` | `#586271` | `#98A2B0` | 5,7 bg · 6,2 card · 5,4 muted | 7,3 bg · 6,7 card · 6,1 muted |
| `border` (divisor, decorativo) | `#DCE0E6` | `#29303A` | 1,2 (não informativo) | 1,4 (não informativo) |
| `input` (borda de campo) | `#788291` | `#6B7584` | **3,6** bg · **3,9** card | **4,0** bg · **3,7** card |
| `primary` | `#5B3FD1` | `#A18CF7` | 6,3 bg · 6,8 card | 6,8 bg · 6,3 card |
| `primary-foreground` | `#FFFFFF` | `#16102E` | 6,8 sobre primary | 6,6 sobre primary |
| `ring` (foco) | `#5B3FD1` | `#A78BFA` | 6,3 bg · 6,8 card | 6,9 bg · 6,4 card |
| `income` | `#0B7A47` | `#45D08F` | 5,0 bg · 5,4 card | 9,6 bg · 8,8 card |
| `warning` | `#8F5300` | `#F2B544` | 5,7 bg · 5,6 sobre soft | 10,3 bg · 8,6 sobre soft |
| `warning-soft` | `#FFF3D6` | `#2B2210` | fg sobre soft 15,9 | 13,0 |
| `danger` = `destructive` | `#B42318` | `#FF7B70` | 6,1 bg · 5,8 sobre soft | 7,4 bg · 6,7 sobre soft |
| `destructive-foreground` | `#FFFFFF` | `#0E1217` | 6,6 sobre danger | 7,4 sobre danger |
| `danger-soft` | `#FDECEA` | `#2E1614` | fg sobre soft 15,3 | 14,0 |
| `interest` | `#A8155F` | `#F06DAE` | 6,6 bg · 6,1 sobre soft | 6,7 bg · 6,1 sobre soft |
| `interest-soft` | `#FBE7F1` | `#2C1422` | fg sobre soft 14,8 | 14,1 |

Todas as cores de estado passam de 4,5:1 como **texto** sobre `background`, `card` e o próprio `-soft`. Por isso servem também para valores pequenos. O `border` é só divisor: um card se distingue do fundo pela diferença de superfície e não depende da borda. Já a borda de **campo** usa `input`, que passa de 3:1.

Aliases do shadcn (na Etapa 02 só existem para os componentes futuros funcionarem sem ajuste):

| shadcn | Valor |
|---|---|
| `card-foreground`, `popover-foreground`, `secondary-foreground`, `accent-foreground` | = `foreground` |
| `secondary`, `accent` | = `muted` |
| `destructive` | = `danger` |
| `expense` | = `foreground` (alias semântico do YuFin) |

**Hover e pressionado:** botão primário `bg-primary/90` no hover. Botões neutros usam `bg-muted` no hover. Não existe token de hover próprio. No toque, hover não aparece, então o estado pressionado (`:active`) aplica `bg-primary/85`.

### 2.3 Valores monetários

Regras de exibição, válidas desde já e completadas na 03:

- Formato `Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })` a partir de **centavos inteiros** (÷ 100 só na formatação). O resultado é `R$ 1.234,56`, com espaço não separável depois de `R$`.
- O sinal fica **antes** de `R$`. Despesa: `−R$ 89,90`, com U+2212 (o Intl devolve hífen, que deve ser trocado). Entrada: `+R$ 3.200,00` em `income`. Transferência (pagamento de fatura) não leva sinal e usa `muted-foreground` com rótulo "Transferência".
- Sempre `font-variant-numeric: tabular-nums` (utilitário `tabular-nums`). Em colunas, os valores ficam alinhados à direita.
- Juros: valor em `interest`, precedido do rótulo "Juros" ou do ícone "%".
- **Totais com rótulo de direção** ("Gastos do mês", "Receitas", total da fatura) mostram a **magnitude, sem sinal**, em `foreground`: o rótulo já diz a direção. Saldo (do mês, da conta) leva sinal: `+` em `income`, `−` em `foreground`.
- **Movimento de dívida** (parcelamento de fatura, saldo anterior): sem sinal, `muted-foreground`, rótulo "Movimento de dívida".
- Eixo de gráfico usa forma compacta, sem centavos: `R$ 6 mil`, `R$ 12,5 mil`, `R$ 0`. Tooltip e texto usam o formato completo.
- Datas: `dd/mm` em listas e tabelas; `dd/mm/aaaa` só quando o ano não é o corrente ou em vencimento de fatura no detalhe. Mês por extenso com inicial maiúscula ("Setembro de 2026"); abreviado em eixo ("set").

### 2.4 Categorias e gráficos (Etapa 03)

Validados em 2026-10-01 com o `validate_palette.js` da skill `dataviz` (OKLab, CVD por Machado 2009). Superfície de referência: `card`.

**Paleta categórica.** Identidade das categorias de 1º nível (ponto colorido do chip, ponto na lista de "Gasto por categoria"). Sem vermelho, magenta ou rosa: esses matizes são de `danger` e `interest`.

| Token | Matiz | Claro | Escuro | Contraste claro (card · bg) | Contraste escuro (card · bg) |
|---|---|---|---|---|---|
| `cat-1` | azul | `#2A78D6` | `#4A8FE8` | 4,4 · 4,1 | 5,3 · 5,7 |
| `cat-2` | laranja | `#D9581F` | `#DF6A2A` | 3,9 · 3,6 | 5,1 · 5,6 |
| `cat-3` | ciano | `#0F8FA8` | `#1CA5BF` | 3,8 · 3,5 | 5,9 · 6,4 |
| `cat-4` | âmbar | `#B57A00` | `#C98500` | 3,7 · 3,4 | 5,6 · 6,1 |
| `cat-5` | roxo | `#8A5CC7` | `#A066D0` | 4,7 · 4,4 | 4,4 · 4,8 |
| `cat-6` | verde | `#2F8A1F` | `#3F9F2F` | 4,4 · 4,1 | 5,1 · 5,6 |
| `cat-neutral` | cinza | `#7A8391` | `#7A8391` | 3,8 · 3,5 | 4,5 · 4,9 |

- Validador, ordem 1→6 (adjacente): **PASS** em tudo nos dois temas. Pior par CVD: âmbar↔ciano ΔE 17,7 (claro) e 19,6 (escuro); pior par em visão normal: 22,4 e 24,1. Todos ≥ 3:1 sobre `card` e `background`, então funcionam como marca gráfica não textual.
- **A cor nunca identifica sozinha.** Seis cores para mais de seis categorias significa repetição: a identidade é o **nome** (sempre visível) mais o **ícone**. A cor ajuda a reconhecer, não a distinguir. Por isso a paleta não é validada "todos contra todos" e não serve para gráfico de dispersão ou pizza.
- **Nunca** usar `cat-*` em texto. O nome da categoria fica em `foreground`; a cor vai no ponto (10 px, `rounded-full`).
- `cat-6` (verde) fica para categorias de **receita** (`kind = income`), coerente com `income`. `cat-neutral` é de "Outros", "Sem categoria" e das categorias de sistema (transferência, movimento de dívida). Encargos usam `interest`, não um `cat-*`.
- A coluna `categories.color` guarda a **chave** (`cat-1`…`cat-6`, `cat-neutral`), nunca hex. O componente traduz a chave por um mapa estático de classes (`{ 'cat-1': 'bg-cat-1', … }`), porque o Tailwind não enxerga classe montada em tempo de execução (`bg-${key}`).

**Séries de gráfico.**

| Token | Claro | Escuro | Contraste claro (card) | Contraste escuro (card) | Uso |
|---|---|---|---|---|---|
| `chart-expense` | `#3164A3` | `#346AAC` | 6,0 | 3,1 | Colunas e barras de gasto |
| `chart-income` | `#1F9A68` | `#2C965D` | 3,6 | 4,6 | Colunas de receita |
| `interest` (já existe) | `#A8155F` | `#F06DAE` | 7,2 | 6,7 | Linha de juros e encargos |

- Trio despesa + receita + juros validado **todos contra todos** (as três marcas convivem no mesmo gráfico): pior CVD 11,9 (claro, juros↔receita) e 11,0 (escuro, juros↔despesa); pior visão normal 21,1 e 20,6. No escuro o validador acusa só o `interest` fora da faixa de luminosidade (L 0,71 > 0,67): aceito, porque é o token de texto de juros e a linha de 2 px com marcadores e legenda não depende de preenchimento.
- `chart-expense` é um azul-ardósia, de propósito diferente de `cat-1`: o gráfico de gasto não deve parecer "a categoria azul".
- Gasto é azul, não vermelho, pelo princípio 3. Receita usa o verde do `income` em passo próprio para marca.
- Grade e eixos: linhas de grade horizontais 1 px em `border`; sem grade vertical; textos de eixo `text-xs` em `muted-foreground`; linha de base 1 px em `input`.
- Não pinte área de destaque atrás de um mês ou barra: `chart-expense` escuro cai para 2,8:1 sobre `muted`. Destaque é tipográfico (rótulo em 600 + traço sob o rótulo).

### 2.5 Metas e Caixinha (Etapa 04)

As barras de meta (§5.14) precisam de três preenchimentos de estado. Os tokens de **texto** `warning` e `danger` não servem para isso: no claro, `#8F5300` e `#B42318` ficam **indistinguíveis para deuteranopia** (ΔE 0,6 no validador). Por isso, os preenchimentos ganham tokens próprios. Os textos de estado continuam com `warning`, `danger` e `income`.

| Token | Uso | Claro | Escuro | Contraste claro (card · bg · trilho `muted`) | Contraste escuro (card · bg · trilho `muted`) |
|---|---|---|---|---|---|
| `meter-ok` | Preenchimento de meta no ritmo ou atingida | `#3164A3` | `#3D78C2` | 6,0 · 5,6 · 5,2 | 3,8 · 4,2 · 3,5 |
| `meter-attention` | Preenchimento de meta em atenção | `#B87600` | `#BF8714` | 3,7 · 3,5 · 3,2 | 5,5 · 6,0 · 5,0 |
| `meter-over` | Preenchimento de meta estourada | `#9C1C14` | `#D43434` | 8,1 · 7,5 · 7,0 | 3,6 · 3,9 · 3,2 |
| `chart-income` (já existe) | Preenchimento da Caixinha | `#1F9A68` | `#2C965D` | 3,6 · 3,3 · 3,1 | 4,6 · 5,0 · 4,2 |

- Validado em 2026-10-01 com o `validate_palette.js` da skill `dataviz`, **todos contra todos** (`--pairs all`; as três cores aparecem lado a lado na mesma lista). Claro, sobre `card` e sobre `background`: PASS em tudo, pior CVD ΔE 17,2 (deutan, over↔attention) e pior visão normal 20,4. Escuro, sobre `card`: PASS em tudo, pior CVD ΔE 8,8 (deutan, over↔attention) e visão normal 17,9.
- Todos têm ≥ 3:1 contra o card e contra o trilho `muted`, então a ponta do preenchimento é visível como marca gráfica.
- `meter-ok` é o mesmo azul de gasto (`chart-expense` no claro; um passo mais claro no escuro, onde o `chart-expense` fica em 3,1:1 sobre o card). Meta no ritmo é "gasto normal": não é verde, porque gastar não é mérito nem erro (princípio 3).
- `meter-attention` fica perto do âmbar de `cat-4`. É aceito porque categoria nunca aparece como barra; nas linhas de meta, a cor da categoria fica só no ponto de 10 px.
- **A cor nunca é o único sinal:** toda barra de meta anda junto com o badge de status (palavra + ícone, §5.9) e com o texto da linha ("pode gastar", "passou do teto"). No escuro, o par over↔attention fica em ΔE 8,8 para deuteranopia, acima do alvo de 8, e a palavra resolve o resto.
- **Marca do ritmo:** `foreground` com anel de 2 px na cor `card` (a "fresta" de superfície da `dataviz`). Ela aparece sobre qualquer preenchimento nos dois temas (contra o anel, 17,5 no claro e 14,3 no escuro).

**IBM Plex Sans** variável, servida pelo próprio app. A CSP `font-src 'self'` proíbe CDN e Google Fonts. Ela é técnica, legível em tamanho pequeno, tem algarismos tabulares e um "R$" bem desenhado. Isso combina com uma ferramenta pessoal de controle, que é o que o YuFin é, e não com um app de banco de varejo.

- Pacote: `@fontsource-variable/ibm-plex-sans` (5.3.0, já instalado), família `"IBM Plex Sans Variable"`, eixo `wght` 100–700, `font-display: swap`.
- Import: `@import "@fontsource-variable/ibm-plex-sans/wght.css";`. O arquivo declara todos os subconjuntos, mas o navegador baixa só os que o texto usa pelo `unicode-range`. Na prática isso significa `latin` (~45 KB) e, raramente, `latin-ext`. O `latin` cobre U+2212 (−), U+2009 e U+202F (espaços finos) e U+2026 (…).
- **CSP:** o Vite embute em `data:` os assets menores que 4 KB, e a CSP bloqueia fonte em `data:`. Configure `build.assetsInlineLimit: (file) => (file.endsWith('.woff2') ? false : undefined)`.
- Fallback: `system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`.
- [verificar na revisão] O `tnum` da Plex Sans muda a largura dos dígitos? Teste: "111,11" e "000,00" empilhados com `tabular-nums` precisam ter a mesma largura.

### 3.1 Escala

A escala é fechada: o `@theme` zera os tamanhos padrão do Tailwind (`--text-*: initial`) e define só estes.

| Utilitário | Tamanho / altura de linha | Uso |
|---|---|---|
| `text-xs` | 13 / 18 | Ajuda de campo, legenda, metadado |
| `text-sm` | 14 / 20 | Rótulo de campo, texto secundário, item de menu secundário |
| `text-md` | 15 / 22 | Subtítulo de tela, linhas de lista (na 03) |
| `text-base` | 16 / 24 | Texto corrido, **todo input** (≥ 16 px evita o zoom do iOS), botões |
| `text-lg` | 18 / 26 | Nome "YuFin" no header, título de card |
| `text-xl` | 22 / 28 | Título de seção |
| `text-2xl` | 28 / 34 | Título de tela (h1) |
| `text-3xl` | 36 / 40 | **O número que importa** (saldo disponível, total da fatura), na 03 |

Tamanhos de 28 para cima usam `tracking-tight` (−0,025em, o padrão do Tailwind 4; revisado na Etapa 02).

### 3.2 Pesos

Só três pesos: **400** (texto), **500** (rótulos, botões, valores em lista) e **600** (títulos e o número principal). Não se usa 700. Itálico só para citação, o que hoje não ocorre. Rótulos ficam em caixa normal, nunca em CAIXA ALTA.

## 4. Espaço, layout e forma

- **Grade de 4 px** (`--spacing: 0.25rem`, o padrão do Tailwind 4).
- **Margem lateral:** 16 px até 767 px, 24 px de 768 a 1023 px e 32 px a partir de 1024 px (área de conteúdo ao lado da sidebar). Somar `env(safe-area-inset-*)` nas bordas (o app roda em PWA standalone com `viewport-fit=cover`).
- **Breakpoints:** `md` = 768 (só margem e grades de 2 colunas) e `lg` = 1024 (sidebar, tabela, layouts de 2 painéis). Detalhes em [shell](telas/shell.md#layout).
- **Largura útil:** conteúdo até 1120 px (em 1280 px sobram 984 px ao lado da sidebar de 232 px). Formulários e conteúdo de leitura até 480 px. Login fixo em 380 px no desktop.
- **Card:** padding 20 px (16 px abaixo de 768 px); título de card `text-lg`/600 com 12 px até o conteúdo.
- **Ritmo vertical:** 24 px entre blocos, 16–20 px entre campos, 6 px entre rótulo e campo, 6 px entre campo e ajuda.
- **Alinhamento:** tudo à esquerda. Texto centralizado só no splash (marca) e em estados vazios curtos.
- **Sem scroll horizontal** em 320, 390 e 1280.

### 4.1 Raios

| Token | Valor | Uso |
|---|---|---|
| `--radius-sm` | 6 px | Elementos pequenos (checkbox, chip quadrado, marca no favicon pequeno) |
| `--radius-md` = `--radius` | 10 px | Inputs, botões, avisos, itens de menu |
| `--radius-lg` | 16 px | Cards, popover |
| `--radius-xl` | 24 px | Sheet/drawer (cantos superiores), na 03 |
| `rounded-full` | — | Botão de conta, badges |

O shadcn v4 usa `rounded-xl` em cards. No YuFin, card é `rounded-lg`, e quem implementa ajusta isso ao adicionar o componente.

### 4.2 Elevação

A interface é plana. Card = superfície `card` + borda 1 px `border`, sem sombra. Sombra só em quem flutua sobre o conteúdo (popover, sheet, toast):

| Token CSS | Claro | Escuro |
|---|---|---|
| `--elevation-popover` | `0 8px 24px rgb(20 26 34 / 0.12), 0 1px 2px rgb(20 26 34 / 0.08)` | `0 8px 24px rgb(0 0 0 / 0.55), 0 0 0 1px #29303A` |

No escuro, sombra quase não aparece. Por isso o popover usa a superfície `card`, mais clara que o fundo, mais um anel de 1 px.

### 4.3 Foco

Foco global, sem exceção:

```css
:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
```

O anel tem contraste ≥ 6:1 nos dois temas. `outline: none` não pode existir sem um substituto equivalente. Campos com erro mantêm o anel `ring` e usam borda `danger`.

**Única exceção: alvos de foco programático.** `<main>` e títulos (`h1`/`h2`) recebem `tabIndex=-1` só para o foco ir até eles depois de navegar (login com sucesso, erro de boot). Eles não são interativos nem alcançáveis por Tab, e o anel ali pareceria um campo selecionado. O leitor de tela anuncia o conteúdo do mesmo jeito. A regra fica restrita a esses elementos, pelo nome:

```css
:where(main, h1, h2)[tabindex="-1"]:focus { outline: none; }
```

Nunca use o seletor genérico `[tabindex="-1"]:focus`. Opções de lista com *roving tabindex* (popover de categoria, Etapa 03) também têm `tabindex="-1"` e recebem foco pelas setas: elas precisam do anel.

### 4.4 Alvos de toque

- Mínimo de **44 × 44 px** em qualquer elemento interativo, inclusive ícones (área de toque maior que o desenho).
- **48 px** de altura nas ações principais: botão Entrar, campos do login, item "Sair".
- Pelo menos 8 px entre alvos vizinhos.

### 4.5 Movimento

Só movimento que responde a uma ação: o popover aparece com opacidade em 120 ms. Não há animação de entrada de página, skeleton pulsante nem spinner decorativo. Com `prefers-reduced-motion: reduce`, a duração fica em 0.

## 5. Componentes

Os itens 5.1–5.5 vêm da Etapa 02; 5.6 em diante, da Etapa 03.

### 5.1 Botão

| Variante | Visual | Uso |
|---|---|---|
| Primário | `bg-primary text-primary-foreground`, 500, `rounded-md`, altura 48 (login) ou 44 | Uma ação principal por tela |
| Neutro | `bg-card border border-input text-foreground`, hover `bg-muted` | "Tentar de novo", ações secundárias |
| Fantasma | sem fundo, hover `bg-muted` | Ícone (olho, conta), item de menu |

Estados:

- **Ocupado:** o rótulo troca por gerúndio ("Entrando…", "Saindo…", "Tentando…"), com `aria-busy="true"` e cliques ignorados. A largura não muda e não há spinner.
- **Indisponível:** opacidade 0,55, cursor `not-allowed`. Para quem usa leitor de tela, prefira `aria-disabled="true"` (o botão continua focável e anunciado) e bloqueie a ação no handler.

### 5.2 Campo de texto

- Altura 48 (login) ou 44, `rounded-md`, `bg-card`, borda 1 px `input`, texto `text-base` (16 px), padding horizontal 14.
- O rótulo fica sempre visível acima do campo (`text-sm`, 500). Placeholder não substitui rótulo.
- A ajuda fica abaixo (`text-xs`, `muted-foreground`) e é ligada por `aria-describedby`.
- **Erro:** `aria-invalid="true"`, borda `danger`, mensagem abaixo do campo em `danger` com ícone, incluída no `aria-describedby`. A mensagem diz o que fazer ("Digite a senha."), não "Campo inválido".
- Somente leitura durante o envio (`readOnly`), nunca `disabled`, para não perder foco nem valor.

### 5.3 Aviso (notice)

Um padrão só para mensagens de página e de formulário. Na Etapa 02 aparece no login, no shell (erro de boot) e no menu (falha ao sair).

```
┌──────────────────────────────────────────┐
│ (i)  Você saiu do YuFin.                 │   info
└──────────────────────────────────────────┘
┌──────────────────────────────────────────┐
│ /!\  Muitas tentativas. Tente de novo    │   atenção
│      em 4 min 32 s.                      │
└──────────────────────────────────────────┘
┌──────────────────────────────────────────┐
│ (x)  Senha incorreta.                    │   erro
└──────────────────────────────────────────┘
```

| Variante | Fundo | Borda 1 px | Ícone (20 px) | Texto |
|---|---|---|---|---|
| info | `muted` | `border` | círculo com "i", `muted-foreground` | `foreground` |
| atenção | `warning-soft` | `warning` a 35% (`border-warning/35`) | triângulo com "!", `warning` | `foreground` |
| erro | `danger-soft` | `danger` a 35% (`border-danger/35`) | círculo com "×", `danger` | `foreground` |

- Padding 12 × 14, `rounded-md`, ícone alinhado à primeira linha, gap de 10, texto `text-sm` (14/20). A primeira frase diz o que aconteceu e a segunda, o que fazer. Não há título separado.
- O ícone muda de forma conforme a variante, para que o estado não dependa só da cor. Ele leva `aria-hidden` porque o texto já se basta.
- **Anúncio:** erro e atenção causados por ação do usuário vão em `role="alert"`. Info contextual (mensagem ao chegar na tela) vai em `role="status"`. Contagem regressiva nunca fica dentro de região viva (ver [login](telas/login.md#bloqueio-429)).
- Não existe aviso "sucesso" na 02: um login bem-sucedido sai da tela.

### 5.4 Marca [Y]

Quadrado de 28 px com `rounded-[8px]`, fundo `primary` e o "Y" do `icon.svg` em traço `primary-foreground`. Ao lado, "YuFin" em `text-lg` 600. Inline SVG com `currentColor`, sem imagem externa. Aparece no header, no login e no splash (48 px).

O `public/icon.svg` atual usa `#0a0a0a` e `#a78bfa`. Ele deve passar para `#0E1217` (fundo) e `#A18CF7` (traço) para casar com o manifest.

### 5.5 Ícones

A partir da Etapa 03: **`lucide-react`** (renderiza SVG inline, sem CSS injetado). Padrão `size={20}` (16 em chip e badge), `strokeWidth={1.75}`, `aria-hidden`. Os SVGs inline da Etapa 02 podem ficar ou migrar para o Lucide; o traçado é o mesmo.

Ícones com significado fixo no app inteiro:

| Significado | Lucide |
|---|---|
| Visão geral · Lançamentos · Faturas (navegação) | `LayoutDashboard` · `Rows3` · `CreditCard` |
| Transferência (⇄) | `ArrowLeftRight` |
| Juros e encargos | `Percent` |
| Movimento de dívida | `Layers` |
| Fatura Futura · Aberta · Fechada · Paga · Vencida | `CalendarClock` · `CircleDot` · `LockKeyhole` · `CircleCheck` · `CircleAlert` |
| Sem categoria | `Tag` |
| Copiar / copiado | `Copy` / `Check` |
| Desfazer | `Undo2` |
| Mês e fatura anterior / seguinte | `ChevronLeft` / `ChevronRight` |
| Busca · filtros | `Search` · `SlidersHorizontal` |
| Entidades · Plano (navegação) | `Store` · `Target` |
| Caixinha | `PiggyBank` |
| Meta No ritmo · Atenção · Estourou · Atingida · Futura | `CircleCheck` · `TriangleAlert` · `CircleAlert` · `BadgeCheck` · `CalendarClock` |
| Fase/marco concluído · atual · próximo | `CircleCheck` · `CircleDot` · `Circle` |

Ícones de categoria vêm de uma lista fechada definida no seed (Marco B); o componente mapeia o nome para o import estático do Lucide e cai em `Tag` se o nome for desconhecido.

### 5.6 Seletor de mês

```
 ┌────┐                      ┌────┐
 │ ‹  │   Setembro de 2026   │  › │     botões fantasma 44×44 · rótulo text-md/600, min-w 168, centralizado
 └────┘                      └────┘
```

- Estado na URL: `?mes=AAAA-MM` (ver [shell](telas/shell.md#mês-na-url)). Os botões são `<Link>` com o `search` atualizado (não `onClick` + `navigate`), para funcionar com abrir em nova aba.
- `aria-label`: "Mês anterior" / "Próximo mês". O rótulo fica num `<span aria-live="polite">`.
- Limites: não vai além do mês do lançamento mais recente nem do mês corrente (o maior dos dois); não volta antes do mês do lançamento mais antigo. No limite, o botão vira `aria-disabled="true"` com opacidade 0,55.
- Abaixo de 768 px o rótulo encurta para "Set 2026".

### 5.7 KPI (número com contexto)

```
┌──────────────────────────────────────┐
│ Gastos do mês                        │  text-sm/500 muted-foreground
│ R$ 5.432,10                          │  text-3xl/600 tabular (destaque) ou text-xl/600
│ ↓ R$ 412,30 a menos que em agosto    │  text-sm muted-foreground (contexto)
│ % R$ 212,40 de juros e encargos      │  text-sm interest (só quando > 0)
└──────────────────────────────────────┘
```

- Um rótulo, um número, no máximo duas linhas de contexto. Sem gráfico dentro do KPI.
- Comparação com o mês anterior: seta (`ArrowDown`/`ArrowUp` 14 px) **e** palavra ("a menos"/"a mais"), em `muted-foreground`. Não pinte de verde/vermelho: gastar mais não é erro.
- Valor ausente (sem dado para calcular) → "—" em `muted-foreground` e uma linha de contexto dizendo o porquê. Nunca "R$ 0,00" no lugar de "não sei".
- Semântica: `<dl>` com `dt` (rótulo) e `dd` (valor + contexto).

### 5.8 Chip de categoria (Marco B)

```
 ( ● ▢ Mercado  ⌄ )      com categoria: pílula bg-muted, ponto 10 px cat-*, ícone 16, nome text-sm/500
 ( ▢ Categorizar   )      sem categoria: pílula bg-card, borda 1 px tracejada input, texto muted-foreground
```

`▢` = ícone da categoria (Lucide, 16 px, `foreground`).

- É um `<button>` (altura visual 32, área de toque 44 por padding/`::before`), `rounded-full`, padding 6 × 10, gap 6. Nome com `truncate`, largura máx. 200 px. `aria-label="Categoria: Mercado. Trocar"` / "Sem categoria. Categorizar".
- Abre o **popover de categoria** (componente único, usado em Lançamentos e no detalhe da fatura):

```
┌──────────────────────────────────┐
│ [⌕ Buscar categoria           ]  │  input type=search 44, foco ao abrir
├──────────────────────────────────┤
│ Moradia                          │  grupo (1º nível): text-xs/500 muted-foreground, 28 alto
│   ● Aluguel                   ✓  │  opção: botão 44 alto, ponto + ícone + nome; ✓ na atual
│   ● Contas de casa               │
│ Alimentação                      │
│   ● Mercado                      │
│   ● Restaurantes e delivery      │
│ …                                │  lista rolável, máx. 320 px
├──────────────────────────────────┤
│ [x] Lembrar para os parecidos    │  checkbox 44: `remember` (categoria da entidade); marcado por padrão
└──────────────────────────────────┘
  largura 320 · rounded-lg · bg popover · shadow-popover
```

- Elemento: `<div popover="auto">` (nativo). ≥ 1024 px: ancorado abaixo do chip (`anchor-name` no chip; fallback sem anchor positioning: posição calculada em JS a partir de `getBoundingClientRect()` e aplicada por `element.style`, que é CSSOM e passa na CSP). < 1024 px: o mesmo popover vira **folha inferior** por CSS (`position: fixed; inset: auto 0 0 0; width: 100%; max-height: 70dvh; border-radius: 24px 24px 0 0`), com `::backdrop` em `rgb(0 0 0 / 0.4)`.
- Posição ≥ 1024 px: abaixo do chip; sem espaço, acima. Se a altura inteira não cabe em nenhum dos dois lados, abre do lado com **mais** espaço e a lista encolhe (`max-height` da lista = espaço disponível − busca − rodapé, mínimo 3 opções). **Nunca cobre o próprio chip** (na revisão do Marco B, um chip no meio da tela de 800 px abria o popover por cima dele).
- Teclado: o foco começa na busca; ↓/↑ percorrem as opções (roving tabindex), Enter escolhe, Esc fecha e devolve o foco ao chip. A busca filtra por nome do grupo e da categoria, sem acento e sem caixa.
- Ao escolher: fecha, atualiza a linha de forma otimista e mostra o **toast com Desfazer** (5.10). Erro → a linha volta ao que era e o toast de erro aparece.
- Lançamentos `transfer` e `debt_movement` **não** têm chip: no lugar aparece o rótulo do tipo (5.9). Categorias de sistema não aparecem no popover.

### 5.9 Badges

Pílula `rounded-full`, altura 24, padding 0 × 8, `text-xs`/500, ícone 14 + palavra. Nunca só ícone, nunca só cor.

| Badge | Fundo | Texto e ícone | Ícone |
|---|---|---|---|
| Fatura **Futura** | `muted` | `muted-foreground` | `CalendarClock` |
| Fatura **Aberta** | `muted` | `foreground` | `CircleDot` |
| Fatura **Fechada** (a pagar) | `warning-soft` | `warning` | `LockKeyhole` |
| Fatura **Paga** | `muted` | texto `foreground`, ícone `income` | `CircleCheck` |
| Fatura **Vencida** (derivada na UI: `closed` e vencimento < hoje) | `danger-soft` | `danger` | `CircleAlert` |
| **Transferência** | — (sem fundo) | `muted-foreground` | `ArrowLeftRight` |
| **Movimento de dívida** | — | `muted-foreground` | `Layers` |
| **Encargo** | `interest-soft` | `interest` | `Percent` |
| **Parcela** `3/10` | `muted` | `foreground`, tabular, sem ícone | — |
| Meta **No ritmo** (mês corrente) | `muted` | texto `foreground`, ícone `income` | `CircleCheck` |
| Meta **Atenção** | `warning-soft` | `warning` | `TriangleAlert` |
| Meta **Estourou** | `danger-soft` | `danger` | `CircleAlert` |
| Meta **No teto** (mês corrente, `over` com `remainingCents = 0`: gasto = teto; Etapa 06, §5.14) | `danger-soft` | `danger` | `CircleAlert` |
| Meta **Atingida** (mês fechado) | `muted` | texto `foreground`, ícone `income` | `BadgeCheck` |
| Meta **Futura** (mês que não começou) | `muted` | `muted-foreground` | `CalendarClock` |

Os badges de meta seguem o padrão dos de fatura: Atenção usa a forma de triângulo e Estourou, a de círculo, então os dois se distinguem também pela forma. "Futura" concorda com "meta" e é o mesmo desenho da fatura Futura.

### 5.10 Toast com Desfazer

Componente próprio (o sonner injeta `<style>`; ver §7).

```
┌──────────────────────────────────────────────┐
│ Categoria trocada para Mercado.   [Desfazer] │  text-sm · botão fantasma 44, texto primary/500
└──────────────────────────────────────────────┘
```

- Um toast por vez (o novo substitui o anterior). `bg-card`, borda 1 px `border`, `shadow-popover`, `rounded-md`, padding 12 × 16, largura até 440 px.
- Posição: ≥ 1024 px, canto inferior direito a 24 px; abaixo disso, centralizado, 12 px acima da barra inferior (+ safe area).
- Região viva fixa no DOM desde o boot: `<div role="status" aria-live="polite">` (o conteúdo muda, a região não é criada na hora).
- Some em **8 s**; pausa com hover ou foco dentro. Esc fecha quando o foco está nele. Sem animação além da opacidade (§4.5).
- "Desfazer" chama `POST /api/operations/:id/undo` com o `operationId` da mutação. Enquanto roda: "Desfazendo…". Sucesso → "Desfeito." (3 s, sem botão) e invalidação das queries afetadas. **409** → "Não deu para desfazer: houve outra alteração depois." (variante erro: ícone `CircleAlert` em `danger`, sem botão). Rede/5xx → "Não deu para desfazer. Tente de novo." com o botão "Tentar de novo".

### 5.11 Estado vazio "Nada importado ainda"

```
┌───────────────────────────────────────────────────────┐
│ Nada importado ainda                                  │  text-xl/600
│                                                       │
│ Mande seus extratos para o Claude Code:               │  text-base
│ ┌─────────────────────────────────────────┐ ┌───────┐ │
│ │ atualiza o YuFin com estes arquivos     │ │Copiar │ │  bloco bg-muted rounded-md, fonte normal 16/500;
│ └─────────────────────────────────────────┘ └───────┘ │  botão neutro 44 (5.12)
│                                                       │
│ No app do Nubank, exporte a fatura do cartão (CSV) e  │  text-sm muted-foreground
│ o extrato da conta (OFX ou CSV) e arraste os arquivos │
│ para o chat.                                          │
└───────────────────────────────────────────────────────┘
  card · largura máx. 560 · alinhado à esquerda
```

- Usado na Visão geral (completo), em Lançamentos e em Faturas (título próprio da tela, mesmo bloco de instrução).
- Sem ilustração. Com dados ausentes, **KPIs, gráficos e filtros ficam ocultos**, nunca zerados.
- Critério de "vazio": `accounts.list` sem itens ou com `transactionCount` somando 0.

### 5.12 Botão Copiar

- Botão neutro 44, ícone `Copy` + "Copiar" (ou o rótulo do contexto, ex.: "Copiar pedido para o Claude").
- Clique → `navigator.clipboard.writeText(texto)`. Sucesso: ícone `Check` + "Copiado" por 2 s, anunciado por uma região `role="status"` sr-only ("Pedido copiado"). A largura do botão não muda (reserve a largura do rótulo maior).
- Falha (permissão, contexto inseguro): mostra o texto num `<input readonly>` já selecionado, com a ajuda "Copie com Ctrl+C." Nunca falhe em silêncio.

### 5.13 Carregando e erro de seção

- **Carregando:** a estrutura da tela aparece já com os rótulos; os valores mostram "…" em `muted-foreground` e o card tem `aria-busy="true"`. Blocos de gráfico/lista reservam a altura final com fundo `muted` estático (sem pulsar). Nada aparece antes de 300 ms (mesma regra do splash).
- **Erro de seção** (uma query falhou, as outras não): o card troca o conteúdo por um aviso de erro (5.3) com o texto do shell ("Sem conexão com o YuFin…" / "O YuFin não respondeu…") e o botão neutro "Tentar de novo" (`refetch` só daquela query). O resto da tela continua usável.
- `UNAUTHENTICATED` segue o fluxo global de sessão expirada ([shell](telas/shell.md#sessão-expirada-401)).

### 5.14 Barra de meta (meter) e linha de meta (Etapas 04 e 06)

Barra de progresso contra um limite. Ela é usada nas metas do mês (Plano e card "Quanto ainda posso gastar" da home) e na Caixinha. **Não é Recharts**: é `<svg aria-hidden="true">` com `<rect>`, como as barras de "Gasto por categoria". O número fica sempre em texto ao lado, e quem lê a tela não depende da barra.

```
meta (mês corrente):  ▓▓▓▓▓▓▓▓▓▓▓▓▓┃▓▓▓░░░░░░░░░░░░░░░░░░░    trilho = teto · ┃ = ritmo de hoje
com parcelas (06):    ▨▨▨▨▨▨▨▨▨▨▨▨▨▨▨▨ ▓▓▓┃░░░░░░░░░░░░░░░    ▨ = parcelas de compras antigas · fresta · ▓ = compras novas
só parcelas (06):     ▨▨▨▨▨▨▨▨▨▨▨▨▨┃▨▨▨░░░░░░░░░░░░░░░░░░░
estourada:            ▓▓▓▓▓▓▓▓▓▓▓▓▓┃▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓    cheia (não passa do trilho)
Caixinha:             ▓▓▓▓▓▓▓┊▓▓░░┊░░┊░░░░░░░░░░░░░░░░░░░░    ┊ = marco (fresta de 2 px)
                             1    2  3                    4
```

| Parte | Meta | Caixinha |
|---|---|---|
| Altura | 10 (svg de 16, para a marca sobrar 3 px acima e abaixo) | 12 |
| Trilho | `<rect width="100%" rx="4" fill="var(--muted)">`, que representa o **teto** | igual, e representa a **meta** |
| Preenchimento | `width = min(gasto/teto, 1)`, `rx="4"`, `fill` pelo status: `var(--meter-ok)` (ok, atingida, futura), `var(--meter-attention)`, `var(--meter-over)`. Largura mínima visível 2 px quando gasto > 0 | `width = min(saldo/meta, 1)`, `fill="var(--chart-income)"` |
| Parcelas antigas (06) | Textura sobre o começo do preenchimento (abaixo) | — |
| Marca | Ritmo do dia, só no mês corrente: `<rect x="NN%" width="2" height="16" fill="var(--foreground)" stroke="var(--card)" stroke-width="2" paint-order="stroke">`, deslocada −1 px para centralizar | Marcos: `<rect x="NN%" width="2" height="12" fill="var(--card)">` cortando a barra; o marco de 100% não leva corte |
| Rótulos | Nenhum na barra (o texto da linha diz tudo) | Número ordinal sob cada marco, com regra de colisão (ver [plano](telas/plano.md#caixinha)) |

- Estourada: a barra fica cheia e **não cresce além do trilho**. O tamanho do estouro vai em texto ("passou do teto R$ 18,00", em `danger`). Uma barra que passa do card, ou uma escala que muda de linha para linha, confunde mais do que informa.
- Mês futuro sem gasto lançado: sem barra (só o texto). Com parcelas já lançadas: barra sem marca, toda texturizada (no mês futuro, todo gasto lançado é parcela).
- Tudo por atributo SVG ou `var(--token)`: nada de `style` montado em string (CSP, §7). A largura em `%` vai no atributo `width`/`x`.

#### Segmento "parcelas antigas" (Etapa 06)

Parcelas k/N com k ≥ 2 já estão comprometidas no começo do mês: não são escolha deste mês. A barra mostra essa parte **dentro** do preenchimento, à esquerda, com **textura e tom diferentes**, para o Yuri ver de relance quanto do teto já chegou ocupado. A cor do status continua valendo para a barra inteira (o estouro por causa de parcelas ainda é estouro).

**Geometria** (`spent`, `committed` e `limit` vêm do contrato; a web só faz a proporção):

```
T = clamp(spentCents / limitCents, 0, 1)          preenchimento total (como hoje)
P = clamp(committedCents / limitCents, 0, T)      parte em parcelas (nunca passa de T)
novas = T − P                                     o resto do preenchimento, liso
```

Com `limitCents = 0`: T = 1 se houver gasto. Estorno que deixa `newSpentCents < 0` faz `spent < committed`: a regra `P ≤ T` já resolve (a barra mostra só parcelas).

**Três sinais, nenhum depende de cor** (a skill `dataviz` pede textura como canal de reserva; aqui ela é o canal principal, porque a diferença é de *significado*, não de série):

1. **Textura:** listras a **45°** (nunca horizontais ou verticais, que parecem grade ou divisão de barra) na cor `card`, 2 px de largura a cada 6 px, sobre o preenchimento do status. A área listrada fica visivelmente mais clara: é o "tom diferente".
2. **Fresta:** um corte de 2 px na cor `card` na fronteira P (só quando `P > 0` e `novas > 0`), a mesma fresta de superfície dos marcos da Caixinha.
3. **Texto:** a linha de meta diz "R$ 320,00 parcelas + R$ 30,00 novas", com a mesma amostra de textura antes de "parcelas" (rótulo direto, ver `BudgetRow`).

**Contraste da textura** (listra `card` contra o preenchimento, calculado em 2026-10-01): todas ≥ 3:1 nos dois temas, porque os `meter-*` já foram escolhidos com ≥ 3:1 contra o `card` (§2.5).

| Preenchimento | Claro | Escuro |
|---|---|---|
| `meter-ok` | 6,0 | 3,8 |
| `meter-attention` | 3,7 | 5,5 |
| `meter-over` | 8,1 | 3,6 |
| `muted-foreground` (amostra da legenda) | 6,2 | 6,7 |

A ponta do segmento texturizado contra o trilho continua sendo a do preenchimento (≥ 3,2:1 contra `muted`, §2.5); as listras não chegam a apagar a borda porque ocupam um terço da área.

**SVG (só atributos, compatível com `style-src 'self'`):**

```tsx
// uid = useId() sem caracteres fora de [A-Za-z0-9_-] (o id vai dentro de url(#…))
<svg aria-hidden="true" className="block h-4 w-full overflow-visible">
  <defs>
    <pattern id={`${uid}-hatch`} width="6" height="6" patternUnits="userSpaceOnUse"
             patternTransform="rotate(45)">
      <rect x="0" y="0" width="2" height="6" fill="var(--card)" />
    </pattern>
    <clipPath id={`${uid}-fill`}>
      <rect x="0" y="3" height="10" rx="4" width={`${T * 100}%`} />
    </clipPath>
  </defs>
  <rect /* trilho */ x="0" y="3" width="100%" height="10" rx="4" fill="var(--muted)" />
  <rect /* preenchimento total */ x="0" y="3" height="10" rx="4" width={`${T * 100}%`} fill={STATUS_FILL} />
  {P > 0 && <rect /* textura das parcelas */ x="0" y="3" height="10" width={`${P * 100}%`}
                  fill={`url(#${uid}-hatch)`} clipPath={`url(#${uid}-fill)`} />}
  {P > 0 && T - P > 0 && (
    <svg x={`${P * 100}%`} y="0" overflow="visible">   {/* fresta, centralizada em P */}
      <rect x="-1" y="3" width="2" height="10" fill="var(--card)" />
    </svg>
  )}
  {/* marca do ritmo por último (por cima de tudo), como hoje */}
</svg>
```

- O retângulo da textura **não** leva `rx`: quem arredonda é o `clipPath` com a forma do preenchimento. Assim a ponta esquerda fica arredondada como o resto e a fronteira P fica reta (fronteira interna é reta, ponta de dado é arredondada, `dataviz`).
- `pattern` e `clipPath` ficam no `<defs>` de cada barra, com id único por instância. Nada de `<defs>` global num `<svg>` com `display:none` (alguns navegadores não pintam padrão de um SVG oculto).
- Segmento de parcelas com menos de 6 px de largura mal mostra uma listra: aceito, porque o texto da linha dá o número.
- Hover da linha (trilho vira `border`): a listra continua `card`; não muda nada no padrão.

**Legenda.** Onde houver pelo menos uma meta com `committedCents > 0`, a lista ganha uma linha de legenda (`text-xs` `muted-foreground`), junto da explicação do ritmo:

```
▨ parcelas de compras antigas · ┃ ritmo de hoje
```

- A amostra `▨` é um `<svg aria-hidden width="16" height="10">` com o mesmo padrão sobre `fill="var(--muted-foreground)"` e `rx="2"` (amostra neutra: a textura é que significa "parcelas", não a cor do status). O `┃` é a `PaceMark` que já existe.
- Sem parcelas no mês, a legenda mostra só o ritmo (e, fora do mês corrente, some).
- Mesma amostra (12 × 8) antes da palavra "parcelas" no texto de cada linha.

#### Linha de meta (`BudgetRow`)

O número que o Yuri procura primeiro é **quanto ainda pode gastar**. A linha é organizada em volta dele:

| Peça | Conteúdo |
|---|---|
| Identidade | ponto + ícone + nome de categoria, ou `Store` + apelido de entidade (como na Etapa 04) |
| Status | badge do §5.9 (palavra + ícone), em toda linha. `over` com `remainingCents = 0` → **"No teto"** (abaixo) |
| **Destaque** | rótulo `text-sm` `muted-foreground` + valor `text-lg`/600 tabular, na mesma linha de base, alinhados à direita: "pode gastar **R$ 180,00**". Tabela de textos abaixo |
| Apoio do destaque | `text-sm` `muted-foreground` tabular, sob o valor: "≈ R$ 9,00/dia" |
| Barra | meter acima, com o segmento de parcelas |
| "Já foi" | `text-xs`/`text-sm` `muted-foreground` tabular sob a barra: "já foi R$ 350,00 de R$ 400,00 · ▨ R$ 320,00 parcelas + R$ 30,00 novas" |

Textos do destaque (o valor fica sempre depois do rótulo, para que os valores formem coluna à direita):

| Mês | Situação | Rótulo + valor | Cor do valor | Apoio |
|---|---|---|---|---|
| corrente | disponível > 0 | "pode gastar R$ 180,00" | `foreground` | "≈ R$ 9,00/dia"; no último dia (`daysLeft = 1`), "último dia do mês" |
| corrente | disponível = 0 (badge **No teto**) | "pode gastar R$ 0,00" | `foreground` | "chegou ao teto" |
| corrente | disponível < 0 | "passou do teto R$ 18,00" | `danger`/600 | — |
| fechado | sobrou ≥ 0 | "sobraram R$ 30,00" (zero: "sobraram R$ 0,00", apoio "no limite") | `foreground` | — |
| fechado | estourou | "passou do teto R$ 18,00" | `danger`/600 | — |
| futuro | — | "pode gastar R$ 230,00" (teto − parcelas já lançadas) | `foreground` | — |

- **No teto** (Etapa 06): no mês corrente o domínio marca `over` quando o gasto **alcança** o teto (`spent ≥ limit`), então gasto = teto chega como `over` com `remainingCents = 0`. Nesse caso o badge diz **"No teto"**, com o mesmo ícone (`CircleAlert`) e as mesmas cores (`danger-soft`/`danger`) do Estourou: o teto acabou e qualquer compra nova estoura, então o alerta é o mesmo, mas a palavra não pode contradizer o "pode gastar R$ 0,00" ao lado. A regra é só de apresentação (status continua `over`, ordem e contagens da API não mudam). `aria-label`: "…: pode gastar R$ 0,00, chegou ao teto. No teto. …". `remainingCents < 0` continua "Estourou" + "passou do teto R$ X".
- O valor "pode gastar" **nunca** é verde: sobrar dinheiro no teto não é entrada (princípio 3, §2.1). O destaque vem do tamanho e do peso.
- "≈ R$ 9,00/dia" sempre com centavos (os valores da coluna ficam alinhados), a partir de `perDayCents`; `perDayCents = null` → sem apoio.
- Texto do "já foi": sem parcelas → "já foi R$ 120,00 de R$ 300,00"; com parcelas e compras novas → "… · ▨ R$ 320,00 parcelas + R$ 30,00 novas"; só parcelas (`newSpentCents = 0`) → "… · ▨ tudo em parcelas"; estorno maior que as compras novas (`newSpentCents < 0`) → "… · ▨ R$ 320,00 parcelas − R$ 30,00 de estornos". Mês futuro → "▨ R$ 170,00 em parcelas já lançadas de R$ 400,00". Atenção por ritmo (`attention` com `usedRatio < 0.8`) → acrescenta "acima do ritmo de hoje (R$ 348,39)" (`expectedCents`, valor em `foreground`/500), para o badge Atenção ao lado de um "pode gastar" folgado se explicar. No layout `home` (coluna estreita) a peça é a forma curta **"acima do ritmo (R$ 348,39)"**.
- Como as peças do "já foi" se juntam, por layout: `wide` (Plano desktop, linha larga) → " · " entre elas, com o "·" colado ao trecho seguinte por espaço não separável (se quebrar, desce junto); `home` → `flex flex-wrap gap-x-3`, **sem "·"**, cada peça `whitespace-nowrap`; `stacked` → "já foi" na linha do apoio e as demais peças numa linha própria `text-xs` em `flex-wrap`, sem "·". Em nenhum layout um separador fica pendurado no fim da linha.
- Tamanho do valor do destaque por layout: `wide` e `home` → `text-lg`/600; `stacked` no Plano → `text-xl`/600; `stacked` no card de cada limite da home (celular) → `text-2xl`/600 (é o maior número do card). No layout `home` o teto vai sob o nome ("teto R$ 400,00") e o "já foi" não repete "de R$ 400,00".
- Layouts (`wide` no Plano desktop, `home` no card da home desktop, `stacked` no celular): ver [plano](telas/plano.md#linha-de-meta-componente-budgetrow-design-system-514) e [visão geral](telas/visao-geral.md#quanto-ainda-posso-gastar-etapa-06).
- `aria-label` (a barra é `aria-hidden`), na ordem de importância: "Compras: pode gastar R$ 50,00, cerca de R$ 2,50 por dia. Atenção. Já foi R$ 350,00 de R$ 400,00: R$ 320,00 em parcelas de compras antigas e R$ 30,00 em compras novas. Ritmo de hoje: R$ 154,84. Ver lançamentos".

## 6. Mapeamento para CSS (para o `frontend`)

Arquivo `apps/web/src/styles.css`. Os nomes seguem o shadcn, então `npx shadcn add` na 03 funciona sem renomear nada.

```css
@import "tailwindcss";
@import "@fontsource-variable/ibm-plex-sans/wght.css";

:root {
  color-scheme: light dark;
  -webkit-tap-highlight-color: transparent;

  --background: #F5F6F8;
  --foreground: #141A22;
  --card: #FFFFFF;
  --card-foreground: var(--foreground);
  --popover: #FFFFFF;
  --popover-foreground: var(--foreground);
  --primary: #5B3FD1;
  --primary-foreground: #FFFFFF;
  --muted: #ECEFF3;
  --muted-foreground: #586271;
  --secondary: var(--muted);
  --secondary-foreground: var(--foreground);
  --accent: var(--muted);
  --accent-foreground: var(--foreground);
  --border: #DCE0E6;
  --input: #788291;
  --ring: #5B3FD1;

  --income: #0B7A47;
  --expense: var(--foreground);
  --warning: #8F5300;
  --warning-soft: #FFF3D6;
  --danger: #B42318;
  --danger-soft: #FDECEA;
  --destructive: var(--danger);
  --destructive-foreground: #FFFFFF;
  --interest: #A8155F;
  --interest-soft: #FBE7F1;

  /* Etapa 03: categorias e gráficos (§2.4) */
  --cat-1: #2A78D6;
  --cat-2: #D9581F;
  --cat-3: #0F8FA8;
  --cat-4: #B57A00;
  --cat-5: #8A5CC7;
  --cat-6: #2F8A1F;
  --cat-neutral: #7A8391;
  --chart-expense: #3164A3;
  --chart-income: #1F9A68;

  /* Etapa 04: barras de meta (§2.5) */
  --meter-ok: #3164A3;
  --meter-attention: #B87600;
  --meter-over: #9C1C14;

  --radius: 10px;
  --elevation-popover: 0 8px 24px rgb(20 26 34 / 0.12), 0 1px 2px rgb(20 26 34 / 0.08);
}

@media (prefers-color-scheme: dark) {
  :root {
    --background: #0E1217;
    --foreground: #E6EAF0;
    --card: #161B22;
    --popover: #161B22;
    --primary: #A18CF7;
    --primary-foreground: #16102E;
    --muted: #1E242C;
    --muted-foreground: #98A2B0;
    --border: #29303A;
    --input: #6B7584;
    --ring: #A78BFA;

    --income: #45D08F;
    --warning: #F2B544;
    --warning-soft: #2B2210;
    --danger: #FF7B70;
    --danger-soft: #2E1614;
    --destructive-foreground: #0E1217;
    --interest: #F06DAE;
    --interest-soft: #2C1422;

    --cat-1: #4A8FE8;
    --cat-2: #DF6A2A;
    --cat-3: #1CA5BF;
    --cat-4: #C98500;
    --cat-5: #A066D0;
    --cat-6: #3F9F2F;
    /* --cat-neutral igual ao claro */
    --chart-expense: #346AAC;
    --chart-income: #2C965D;
    --meter-ok: #3D78C2;
    --meter-attention: #BF8714;
    --meter-over: #D43434;

    --elevation-popover: 0 8px 24px rgb(0 0 0 / 0.55), 0 0 0 1px #29303A;
  }
}

@theme inline {
  --font-sans: "IBM Plex Sans Variable", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;

  --color-background: var(--background);
  --color-foreground: var(--foreground);
  --color-card: var(--card);
  --color-card-foreground: var(--card-foreground);
  --color-popover: var(--popover);
  --color-popover-foreground: var(--popover-foreground);
  --color-primary: var(--primary);
  --color-primary-foreground: var(--primary-foreground);
  --color-secondary: var(--secondary);
  --color-secondary-foreground: var(--secondary-foreground);
  --color-muted: var(--muted);
  --color-muted-foreground: var(--muted-foreground);
  --color-accent: var(--accent);
  --color-accent-foreground: var(--accent-foreground);
  --color-destructive: var(--destructive);
  --color-destructive-foreground: var(--destructive-foreground);
  --color-border: var(--border);
  --color-input: var(--input);
  --color-ring: var(--ring);
  --color-income: var(--income);
  --color-expense: var(--expense);
  --color-warning: var(--warning);
  --color-warning-soft: var(--warning-soft);
  --color-danger: var(--danger);
  --color-danger-soft: var(--danger-soft);
  --color-interest: var(--interest);
  --color-interest-soft: var(--interest-soft);
  --color-cat-1: var(--cat-1);
  --color-cat-2: var(--cat-2);
  --color-cat-3: var(--cat-3);
  --color-cat-4: var(--cat-4);
  --color-cat-5: var(--cat-5);
  --color-cat-6: var(--cat-6);
  --color-cat-neutral: var(--cat-neutral);
  --color-chart-expense: var(--chart-expense);
  --color-chart-income: var(--chart-income);
  --color-meter-ok: var(--meter-ok);
  --color-meter-attention: var(--meter-attention);
  --color-meter-over: var(--meter-over);

  --radius-sm: 6px;
  --radius-md: var(--radius);
  --radius-lg: 16px;
  --radius-xl: 24px;

  --shadow-popover: var(--elevation-popover);
}

@theme {
  --text-*: initial;
  --text-xs: 0.8125rem;  --text-xs--line-height: 1.125rem;   /* 13/18 */
  --text-sm: 0.875rem;   --text-sm--line-height: 1.25rem;    /* 14/20 */
  --text-md: 0.9375rem;  --text-md--line-height: 1.375rem;   /* 15/22 */
  --text-base: 1rem;     --text-base--line-height: 1.5rem;   /* 16/24 */
  --text-lg: 1.125rem;   --text-lg--line-height: 1.625rem;   /* 18/26 */
  --text-xl: 1.375rem;   --text-xl--line-height: 1.75rem;    /* 22/28 */
  --text-2xl: 1.75rem;   --text-2xl--line-height: 2.125rem;  /* 28/34 */
  --text-3xl: 2.25rem;   --text-3xl--line-height: 2.5rem;    /* 36/40 */
}

@layer base {
  html, body { min-height: 100dvh; }
  body {
    background: var(--background);
    color: var(--foreground);
    font-family: var(--font-sans);
    font-size: 1rem;
    line-height: 1.5rem;
    -webkit-font-smoothing: antialiased;
    text-rendering: optimizeLegibility;
  }
  :focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
  ::selection { background: color-mix(in oklab, var(--primary) 25%, transparent); }
  @media (prefers-reduced-motion: reduce) {
    *, *::before, *::after { transition-duration: 0s !important; animation-duration: 0s !important; }
  }
}
```

Observações de implementação:

- **Classes cruas proibidas** fora de `styles.css`: `neutral-*`, `gray-*`, `zinc-*`, `slate-*`, `red-*`, `emerald-*`, `green-*`, `violet-*`, `purple-*`, `amber-*`, `white`, `black` e hex em `className`. A revisão faz `grep` por elas. As variantes `dark:` também saem dos componentes, porque o tema vem dos tokens.
- Com `style-src 'self'` na CSP, todo CSS vai em arquivo. React `style={{…}}` funciona (é CSSOM), mas evite. O que é estático fica em classe.
- **`index.html`**: tirar as classes do `<body>` (o fundo vem do `@layer base`). Manter `color-scheme`. Usar `theme-color` `#F5F6F8` (claro) e `#0E1217` (escuro). Viewport: `width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content`.
- **Manifest (`vite.config.ts`)**: `theme_color` e `background_color` passam para `#0E1217`.
- O `@theme` com `--text-*: initial` remove `text-4xl` e acima. Se algum componente do shadcn usar um tamanho fora da escala, ele é ajustado na 03.

## 7. CSP: o que pode e o que não pode

A CSP de produção (`apps/api/src/app.ts`) tem `style-src 'self'` e `script-src 'self'`, sem `'unsafe-inline'`. Isso bloqueia `<style>` criado em tempo de execução e atributo `style="…"` vindo de HTML em string. **Não** bloqueia estilo aplicado pelo React (`style={{…}}` vira CSSOM) nem atributos de apresentação SVG (`fill`, `width`).

| Não usar | Por quê | Usar no lugar |
|---|---|---|
| Radix **Dialog**, **Select**, **Popover**, **DropdownMenu** (e os componentes shadcn baseados neles) | Injetam `<style>` (react-remove-scroll) | `<dialog>` nativo (`showModal()`) e `popover` nativo; `<select>` nativo estilizado |
| **sonner** (toast do shadcn) | Injeta `<style>` | Toast próprio (§5.10) |
| **`ChartContainer`** / `ChartStyle` do shadcn | Gera `<style>` com as cores das séries | Recharts direto, com `fill="var(--chart-expense)"`, `stroke="var(--interest)"` |
| Cor em hex dentro de componente de gráfico | Ignora o tema escuro | Sempre `var(--token)` |
| `dangerouslySetInnerHTML` com `style=` | Bloqueado pela CSP | JSX |

Regras de gráfico (Recharts):

- Recharts direto (`ComposedChart`, `Bar`, `Line`, `XAxis`, `YAxis`, `CartesianGrid`, `Tooltip`), dentro de `ResponsiveContainer` com altura fixa.
- `isAnimationActive={false}` em toda série (§4.5: sem animação de entrada).
- Tooltip com `content={<ChartTooltip />}` próprio (card + `shadow-popover`, valores tabulares), não o padrão do Recharts.
- Ticks com `tick={{ fill: 'var(--muted-foreground)', fontSize: 13 }}`; grade `stroke="var(--border)"`, `vertical={false}`.
- Para cada gráfico, uma `<table class="sr-only">` com os mesmos números (o SVG leva `aria-hidden`).
- Barra simples que não é gráfico (lista de "Gasto por categoria"): `<svg>` com `<rect width="NN%">`, não `div` com largura inline.

**Critério de revisão:** com a CSP real (`pnpm serve`), o console não mostra nenhuma violação ao abrir as três telas, abrir o popover de categoria, trocar uma categoria e desfazer.

## 8. Fica para depois

Alternância manual de tema (claro/escuro/sistema), textura para impressão/`forced-colors` nos gráficos.
