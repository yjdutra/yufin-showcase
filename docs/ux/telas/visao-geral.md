# Visão geral

Etapas 03, 04, 05 e 06 · Rota `/` (`?mes=AAAA-MM`) · Tokens e componentes: [design-system](../design-system.md) · Moldura: [shell](shell.md)

## Objetivo

Responder em poucos segundos **"como está o meu mês?"**: quanto saiu, quanto entrou, quanto sobrou, onde foi o dinheiro e o que vem de fatura. Sem alarme: o número vem com contexto, não com cor de perigo.

**Pergunta principal:** "Quanto eu gastei neste mês?" → o KPI "Gastos do mês" é o maior elemento da tela.

A tela sai em dois marcos:

| Marco | O que mostra | Por quê |
|---|---|---|
| **A** | Estado vazio com a instrução para o Claude Code; "Atualizado em…"; saldo da conta; próximas faturas | Só existem os endpoints do livro-razão (contas, faturas, importações) |
| **B** | Tudo do A + KPIs do mês, gasto por categoria, últimos 6 meses e o aviso "sem categoria" | Chegam categorias e `reports/*` |

## Hierarquia de informação (Marco B)

1. **Gastos do mês** (número grande) + comparação com o mês anterior + juros e encargos incluídos.
2. Receitas, saldo do mês e saldo da conta (números médios).
3. **Quanto ainda posso gastar** (Etapa 06; era "Metas do mês" na 04): todos os limites, estourados no topo, com "pode gastar" em destaque, o total livre e o gasto sem limite.
4. Aviso de lançamentos sem categoria (ação: copiar pedido para o Claude).
5. **Gasto por categoria** (onde foi o dinheiro) e **Próximas faturas** (o que vem aí).
6. **Últimos 6 meses** (tendência).

## Fontes de dados

| Bloco | Endpoint | Campos usados |
|---|---|---|
| "Atualizado em" | `imports.list?limit=1` + `accounts.list` | `items[0].createdAt`; Σ `transactionCount` |
| Atualização automática (05) | `GET /api/sync/status` (`sync.status`) | `enabled`, `running`, `lastRun`, `lastSuccessAt`, `nextRunAt`, `consentExpiresAt`. Ver [Atualização automática](#atualização-automática-etapa-05) |
| "Atualizar agora" (05) | `POST /api/sync/run` (`sync.run`) | `counts.inserted + restored`, `counts.updated`; erro pelo `code` estável |
| Vazio? | `accounts.list` | sem contas ou Σ `transactionCount` = 0 |
| Conta | `accounts.list` (conta `checking` principal) | `balance.cents`, `balance.asOf`, `name` |
| Próximas faturas | `invoices.list` (cartão principal) | `dueDate`, `periodEnd`, `status`, `totalCents`, `paidCents` |
| KPIs, categorias, sem categoria (B) | `reports.monthly?month=AAAA-MM` | gastos, receitas, saldo, encargos, lista por categoria de 1º nível, `{count, cents}` sem categoria |
| 6 meses (B) | `reports.overview?months=6&until=AAAA-MM` | por mês: gastos, receitas, encargos |
| Quanto ainda posso gastar (06) | `GET /api/budgets/status?month=` | o mesmo do [plano](plano.md#fontes-de-dados), incluindo os campos da Etapa 06 (`committedCents`, `newSpentCents`, `perDayCents`, `daysLeft`, `freeTotalCents`, `uncapped[]`, `uncategorizedCents`) |

O que a tela **precisa** de `reports.*` (para o `backend` no B2): gastos e receitas só de `kind = regular`, estornos abatendo a categoria original; encargos (`encargos.*`) **incluídos** em gastos e também informados à parte; por categoria, agregado no **1º nível** com `id`, `name`, `color` (chave `cat-*`), `icon` e centavos; "sem categoria" separado da lista; o mês anterior disponível para comparação (pelo `overview`).

## Desktop 1280×800 (Marco B)

Área útil 984 px (ver [shell](shell.md#layout)). Grade de 12 colunas, gap 20 px.

```
┌──────────────────────────────────────────────────────────────────────────────────────────────┐
│ Visão geral                                                    ( ‹ )  Setembro de 2026  ( › )│
│ Atualizado em 30/09 · 412 lançamentos                                                        │
│                                                                                              │
│ ┌──────────────────────────────┐┌──────────────────┐┌──────────────────┐┌──────────────────┐ │
│ │ Gastos do mês                ││ Receitas         ││ Saldo do mês     ││ Conta em 30/09   │ │
│ │ R$ 5.432,10                  ││ R$ 6.500,00      ││ +R$ 2.567,90     ││ R$ 1.234,56         │ │
│ │ ↓ R$ 412,30 a menos que em   ││                  ││ receitas − gastos││ Nubank Conta     │ │
│ │   agosto                     ││                  ││                  ││                  │ │
│ │ % R$ 212,40 de juros e       ││                  ││                  ││                  │ │
│ │   encargos                   ││                  ││                  ││                  │ │
│ └──────────────────────────────┘└──────────────────┘└──────────────────┘└──────────────────┘ │
│   1,6fr                           1fr                 1fr                 1fr                │
│                                                                                              │
│ ┌──────────────────────────────────────────────────────────────────────────────────────────┐ │
│ │ ▢ 23 lançamentos sem categoria em setembro (R$ 1.234,00).                                │ │
│ │                                          [ Ver ]  [ ⧉ Copiar pedido para o Claude ]      │ │
│ └──────────────────────────────────────────────────────────────────────────────────────────┘ │
│                                                                                              │
│ ┌─────────────────────────────────────────────────────┐┌──────────────────────────────────┐ │
│ │ Gasto por categoria                   R$ 5.432,10   ││ Próximas faturas                 │ │
│ │                                                     ││                                  │ │
│ │ ● Moradia           ████████████████  R$ 2.100,00 39%││ Outubro  [▣ Fechada]  R$ 3.456,78 │ │
│ │ ● Alimentação       █████████         R$ 1.180,40 22%││ vence 08/10                    › │ │
│ │ ● Transporte        █████             R$   640,00 12%││ ──────────────────────────────── │ │
│ │ ● Sem categoria     ████              R$   512,00  9%││ Novembro [◉ Aberta]   R$ 1.210,55 │ │
│ │ ● Lazer             ███               R$   420,30  8%││ fecha 31/10 · vence 08/11      › │ │
│ │ ● Saúde             ██                R$   300,00  6%││ ──────────────────────────────── │ │
│ │ ● Assinaturas       █                 R$   160,00  3%││ Dezembro [◷ Futura]   R$   480,00 │ │
│ │ ● Demais categorias █                 R$   119,40  2%││ parcelas já lançadas           › │ │
│ │   Pets, Educação e mais 2                           ││                                  │ │
│ │                                                     ││ Todas as faturas →               │ │
│ └─────────────────────────────────────────────────────┘└──────────────────────────────────┘ │
│   7 colunas (≈ 562 px)                                   5 colunas (≈ 402 px)                │
│                                                                                              │
│ ┌──────────────────────────────────────────────────────────────────────────────────────────┐ │
│ │ Últimos 6 meses                         ■ Gastos  ■ Receitas  ━● Juros e encargos         │ │
│ │ R$ 6 mil ┤      ▆        ▆        ▆        ▆        ▆        ▆                          │ │
│ │ R$ 6 mil ┤ ▆    █   ▆    █   ▆    █   ▆    █   ▆    █   ▆    █                          │ │
│ │ R$ 4 mil ┤ █    █   █    █   █    █   █    █   █    █   █    █                          │ │
│ │ R$ 2 mil ┤ █    █   █    █   █    █   █    █   █    █   █    █                          │ │
│ │ R$ 0     ┼●━━━━━━━━●━━━━━━━━●━━━━━━━━●━━━━━━━━●━━━━━━━━●━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━  │ │
│ │           abr       mai      jun      jul      ago      set                                │ │
│ │                                                         ‾‾‾                                │ │
│ └──────────────────────────────────────────────────────────────────────────────────────────┘ │
└──────────────────────────────────────────────────────────────────────────────────────────────┘
```

Na primeira dobra (800 px) cabem cabeçalho, KPIs, aviso, categorias e próximas faturas. "Últimos 6 meses" fica logo abaixo.

### KPIs

Componente KPI ([design-system §5.7](../design-system.md#57-kpi-número-com-contexto)). Linha em `grid-cols-[1.6fr_1fr_1fr_1fr]`, gap 20, cards de altura igual.

| KPI | Valor | Contexto |
|---|---|---|
| **Gastos do mês** (destaque) | `text-3xl`/600, magnitude sem sinal, `foreground` | 1) "↓ R$ 412,30 a menos que em agosto" / "↑ … a mais que em agosto" / "igual a agosto" (diferença < R$ 1,00); omitido se o mês anterior não tem dados. **Mês corrente** (em andamento): no lugar da comparação, "Mês em andamento · dia 1 de 31" (`muted-foreground`, sem seta): comparar o dia 1 com o mês fechado anterior dá "R$ 5.100,00 a menos", que é verdade aritmética e mentira prática (revisão do Marco B). 2) "% R$ 212,40 de juros e encargos" em `interest`, só se > 0 |
| Receitas | `text-xl`/600, magnitude sem sinal | Nenhum. Zero vira "R$ 0,00" (é dado conhecido) |
| Saldo do mês | `text-xl`/600, com sinal: `+` em `income`, `−` em `foreground` | "receitas − gastos" |
| Conta em dd/mm | `text-xl`/600, com sinal só se negativo | Nome da conta. **Não muda com o mês**: é o último saldo conhecido (`balance.asOf`). Sem âncora → "—" e "Importe um OFX para saber o saldo." |

### Quanto ainda posso gastar (Etapa 06)

Substitui o card "Metas do mês" da Etapa 04, **na mesma posição**. Responde, na home, **"quanto ainda posso gastar em cada coisa?"**. O número que o Yuri procura primeiro é o **"pode gastar"** de cada limite; o resto da linha explica de onde ele vem. Componentes: `BudgetMeter` com o segmento "parcelas antigas" e `BudgetRow` (layouts `home` e `stacked`), [design-system §5.14](../design-system.md#514-barra-de-meta-meter-e-linha-de-meta-etapas-04-e-06), e badge de meta (§5.9). Os números vêm prontos de `budgets.status` (disponível, por dia, parcelas, livre, sem limite): a web só formata.

**O que mudou em relação à Etapa 04:**

| Etapa 04 ("Metas do mês") | Etapa 06 ("Quanto ainda posso gastar") |
|---|---|
| Só `attention`/`over`, até 4, em grade de 4 colunas | **Todos** os limites, estourados no topo, uma linha por limite (até 5 no desktop e 4 no celular antes de "ver todos") |
| Tudo bem → uma linha "todas no ritmo" | Sempre a lista: o Yuri quer ver o disponível mesmo quando está tudo bem |
| "R$ X de R$ Y" + "restam R$ Z" pequeno | **"pode gastar R$ Z"** em destaque, "≈ R$ W/dia", "já foi" separando parcelas antigas de compras novas |
| Frase-resumo ("1 estourou e 2 em atenção") | Total **"Livre nos limites"** no cabeçalho; os badges já dizem o status de cada um |
| Some na falha da query | Mostra o erro de seção (o card agora responde uma pergunta principal, não é mais alerta secundário) |

**Onde entra:** card de **12 colunas** logo abaixo da linha de KPIs e antes do aviso "sem categoria". No celular, logo depois do card de Receitas/Saldo/Conta.

#### Desktop 1280×800

Card de 12 colunas (área interna ≈ 944 px). Exemplo fictício: outubro, dia 12 de 31 (faltam 20 dias contando hoje).

```
┌────────────────────────────────────────────────────────────────────────────────────────────┐
│ Quanto ainda posso gastar   outubro · dia 12 de 31          Livre nos limites  R$ 1.000,00 │
│ ▨ parcelas de compras antigas   ┃ ritmo de hoje   o total soma só as categorias            │
│                                                                                            │
│ ● ▢ Delivery       ▓▓▓▓▓▓▓▓▓▓▓▓┃▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓  (⊘ Estourou)  passou do teto R$ 18,00 │
│ teto R$ 250,00     já foi R$ 268,00                                                        │
│ ● ▢ Compras        ▨▨▨▨▨▨▨▨▨▨▨▨┃▨▨▨▨▨▨▨▨▨▨▨▨ ▓▓░░░░  (▲ Atenção)      pode gastar R$ 50,00 │
│ teto R$ 400,00     já foi R$ 350,00   ▨ R$ 320,00 parcelas + R$ 30,00 novas  ≈ R$ 2,50/dia │
│ ▢ Padaria Central  ▓▓▓▓▓▓▓▓▓▓▓▓┃▓▓▓▓▓▓▓▓▓▓▓▓▓░░░░░░  (▲ Atenção)      pode gastar R$ 18,00 │
│ teto R$ 100,00     já foi R$ 82,00                                           ≈ R$ 0,90/dia │
│ ● ▢ Mercado        ▓▓▓▓▓▓▓▓▓▓▓▓┃▓▓▓░░░░░░░░░░░░░░░░  (▲ Atenção)     pode gastar R$ 490,00 │
│ teto R$ 900,00     já foi R$ 410,00   acima do ritmo (R$ 348,39)            ≈ R$ 24,50/dia │
│ ● ▢ Lazer          ▓▓▓▓▓▓▓▓▓▓▓▓┃▓░░░░░░░░░░░░░░░░░░  (✓ No ritmo)    pode gastar R$ 180,00 │
│ teto R$ 300,00     já foi R$ 120,00                                          ≈ R$ 9,00/dia │
│ ────────────────────────────────────────────────────────────────────────────────────────── │
│ Sem limite: Aluguel R$ 1.200,00 · Conta de luz R$ 140,00 ·     Ver os 7 limites no plano → │
│ Farmácia R$ 80,00 · e mais 2 · ver todas                                                   │
└────────────────────────────────────────────────────────────────────────────────────────────┘
  [identidade 200] [barra 1fr ≈ 384] [badge 112] [destaque 200], gap 16
```

Legenda do desenho: `▓` preenchimento (cor do status), `▨` parcelas de compras antigas (listras a 45° sobre o preenchimento, §5.14), espaço entre `▨` e `▓` = fresta de 2 px, `░` trilho (= teto), `┃` ritmo de hoje, `( … )` badge. Valores fictícios, os mesmos do [plano](plano.md#desktop-1280800). "Livre nos limites" = 50 + 490 + 180 + 280 (Transporte, escondido junto com a entidade Loja do Bairro): Delivery está acima do teto e Padaria Central é entidade, então nenhum dos dois entra.

**Cabeçalho do card** (uma linha, `flex-wrap`):

- h2 "Quanto ainda posso gastar" (`text-lg`/600, `id` para o `aria-labelledby`) + contexto `text-sm` `muted-foreground` tabular: "outubro · dia 12 de 31".
- À direita, **"Livre nos limites"** (`text-sm` `muted-foreground`) + valor `text-xl`/600 tabular `foreground`, de `freeTotalCents`. Some quando não há nenhum limite de **categoria** no mês (só de entidade): o total seria sempre R$ 0,00 e enganaria. Valor zero com limites de categoria → "R$ 0,00" (é dado: tudo gasto ou estourado).
- Por que `text-xl` e não maior: "Gastos do mês" (`text-3xl`) continua o maior número da home. O total é resumo; o destaque de cada linha (`text-lg`) é o que o Yuri lê.

**Legenda** (`text-xs` `muted-foreground`, abaixo do cabeçalho): `<ul>` em `flex flex-wrap gap-x-4 gap-y-1`, **sem "·"** entre os itens (no celular eles quebram, e um separador ficaria pendurado), só os que se aplicam:

| Item | Quando |
|---|---|
| amostra `▨` + "parcelas de compras antigas" | alguma linha visível com `committedCents > 0` |
| `PaceMark` + "ritmo de hoje" | mês corrente |
| "o total soma só as categorias" | há limite de entidade no mês (o gasto da entidade já está dentro da categoria; somar contaria duas vezes). "o total", e não "o livre", porque o mesmo item aparece no mês fechado, onde o total se chama "Sobrou nos limites" |

Sem nenhum item, a linha some.

**Linha de limite** (`BudgetRow`, layout `home`). Grade de 4 colunas e 2 linhas, `items-baseline`, `gap-x-4 gap-y-1`, padding 8, hover `bg-muted`, `rounded-md`, mínimo 56 px. Sem divisores entre linhas (o espaço de 16 entre linhas contra 4 dentro da linha já agrupa):

| Coluna | Linha 1 | Linha 2 |
|---|---|---|
| Identidade (200) | ponto + ícone + nome (ou `Store` + apelido), `text-md`/500, `truncate` | "teto R$ 400,00" `text-sm` `muted-foreground` tabular |
| Barra (1fr) | `BudgetMeter` (16 de altura, centrada na linha 1) | "já foi …" `text-sm` `muted-foreground` tabular, com o valor de "já foi" em `foreground`/500. As peças ("já foi R$ X", parcelas, "acima do ritmo") ficam em `flex flex-wrap gap-x-3`, **sem "·"**: cada peça é `whitespace-nowrap` e, se não couber, desce inteira (nunca trunca número, nenhum separador fica pendurado) |
| Status (112) | badge §5.9, alinhado à direita. `over` com `remainingCents = 0` (gasto = teto) → **"No teto"** (§5.14) | — |
| Destaque (200) | rótulo + valor: "pode gastar **R$ 50,00**" (rótulo `text-sm` `muted-foreground`, valor `text-lg`/600 tabular), alinhado à direita, `whitespace-nowrap` | apoio: "≈ R$ 2,50/dia" `text-sm` `muted-foreground` tabular, à direita |

- Textos do destaque, do apoio e do "já foi" por situação: tabela do [§5.14](../design-system.md#linha-de-meta-budgetrow). Resumo do mês corrente: disponível > 0 → "pode gastar R$ X" + "≈ R$ Y/dia" (no último dia, "último dia do mês"); igual a zero → "pode gastar R$ 0,00" + "chegou ao teto", badge **"No teto"** (não "Estourou": nada passou do teto); negativo → "passou do teto R$ X" em `danger`/600, sem apoio.
- "já foi" (peças em `flex-wrap`, sem "·"): sem parcelas, "já foi R$ 120,00"; com parcelas, "já foi R$ 350,00" + "▨ R$ 320,00 parcelas + R$ 30,00 novas" (a amostra 12 × 8 é o rótulo direto da textura); só parcelas, "já foi R$ 320,00" + "▨ tudo em parcelas"; atenção por ritmo, "já foi R$ 410,00" + **"acima do ritmo (R$ 348,39)"** (forma curta da coluna estreita; o Plano diz "acima do ritmo de hoje", §5.14). No layout `home` o teto fica na coluna da identidade; por isso o "já foi" não repete "de R$ 400,00".
- Categoria de 2º nível: só o nome (o grupo fica no `title` do nome). Alvo removido: "(removida)" e a linha não é link.
- Destino do clique: Lançamentos filtrado pelo mês e pela categoria/entidade, como no Plano.
- `aria-label`: o do §5.14, começando pelo "pode gastar".

**Ordem e quantidade.** A da API: estourados, atenção e o resto por uso decrescente; categorias e entidades **misturadas** (aqui a pergunta é "onde ainda tenho folga", e o estouro precisa vir primeiro). O Plano continua separando por grupo.

- **Até 5 linhas no desktop e 4 no celular.** Cinco linhas de ~68 px ficam inteiras acima da dobra em 1280×800; só o rodapé do card cruza a dobra (conta abaixo). No celular, quatro cards cobrem o caso comum (estourados e em atenção raramente passam de 4) sem empurrar o resto da home para longe. O que fica escondido é sempre o de **menor uso**, o mais confortável.
- Com linhas escondidas, o link do rodapé vira "Ver os 7 limites no plano →". Se entre as escondidas houver estourado ou em atenção (só quando há mais de 5 alertas), acrescenta: "Ver os 9 limites no plano (mais 2 com alerta) →" ("com alerta" cobre estourado, no teto e atenção). Sem linhas escondidas: "Ver plano →".

**Rodapé** (divisor `border` acima, uma linha com `flex-wrap`, mínimo 44):

- À esquerda, **"Sem limite:"** (`text-sm`/500 `muted-foreground`) e as **3 maiores** categorias sem teto de `uncapped[]` (já vêm em ordem decrescente; "Sem categoria", de `uncategorizedCents`, entra na posição do seu valor, como no [Plano](plano.md#sem-limite-etapa-06)): nome `text-sm`/500 `foreground` + valor `text-sm` `muted-foreground` tabular, separadas por " · ". Cada uma é link (sublinhado no hover) para `/lancamentos?mes=…&cat=<id>`. Depois, "e mais 2" (texto) e o link **"ver todas"** (`TEXT_LINK`) para `/plano?mes=<mes>#sem-limite`. Com 3 ou menos, sem "e mais" e sem "ver todas".
- À direita, o link do plano descrito acima (`TEXT_LINK`).
- Sem gasto em categoria sem teto: "Sem limite: nenhum gasto fora dos limites em outubro." (`text-sm` `muted-foreground`, sem cor de sucesso).

**Primeira dobra em 1280×800** (conta refeita com as alturas medidas na revisão de fechamento): o card começa por volta de y = 315 (cabeçalho da página, linha de atualização e KPIs). Ele mede ~510: borda e padding 42 (20 + 20 + 2) + cabeçalho 28 + gap 12 + legenda 18 + gap 12 + **5 linhas de ~68** (padding 8 + 8, linha 1 de 26–28 com o valor `text-lg` e o badge, gap 4, linha 2 de 20; as linhas não têm gap entre si) + gap 12 + rodapé 44. As 5 linhas terminam por volta de y = 750 e ficam inteiras acima da dobra; o **rodapé** ("Sem limite" e o link do plano) termina por volta de y = 825 e **cruza a dobra**. Cada linha cujo "já foi" quebra em duas (parcelas + ritmo na mesma linha) soma 20. É uma troca consciente: a pergunta da etapa é respondida pelas linhas, o rodapé é complemento a um scroll curto, e "Gasto por categoria" e "Próximas faturas" (que têm aba própria a um clique) ficam abaixo da dobra. Não reduzir para 4 linhas nem apertar o padding por causa do rodapé.

#### Celular 390×844

**Um card por limite**, empilhados com gap 8. O cabeçalho da seção fica **fora** dos cards, direto sobre o `background` (card dentro de card não). A seção continua uma `<section aria-labelledby>` e a lista, uma `<ul>`.

```
┌────────────────────────────────────┐
│ Quanto ainda posso gastar          │  h2 text-lg/600, sobre o background
│ outubro · dia 12 de 31             │  text-sm muted
│ Livre nos limites      R$ 1.000,00 │  rótulo text-sm muted · valor text-xl/600
│ ▨ parcelas de compras antigas      │  legenda text-xs: itens em flex-wrap,
│ ┃ ritmo de hoje                    │  sem "·" (nada fica pendurado)
│ ┌────────────────────────────────┐ │
│ │ ● ▢ Delivery    (⊘ Estourou)   │ │  linha 1: identidade · badge
│ │ passou do teto R$ 18,00        │ │  linha 2: destaque, à esquerda (danger)
│ │ ▓▓▓▓▓▓▓▓▓▓┃▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓ │ │  linha 3: barra, largura total
│ │ já foi R$ 268,00 de R$ 250,00  │ │  linha 4: sem apoio, "já foi" à esq.
│ └────────────────────────────────┘ │
│ ┌────────────────────────────────┐ │
│ │ ● ▢ Compras      (▲ Atenção)   │ │
│ │ pode gastar R$ 50,00           │ │  rótulo text-sm muted + valor text-2xl/600
│ │ ▨▨▨▨▨▨▨▨▨▨┃▨▨▨▨▨▨▨▨▨▨▨▨▨▨ ▓▓░░ │ │
│ │ ≈ R$ 2,50/dia                  │ │  apoio text-sm/500
│ │ já foi R$ 350,00 de R$ 400,00  │ │  não coube ao lado: desce inteiro
│ │ ▨ R$ 320,00 parcelas + R$ 30,00│ │  linha 5, só com parcelas: text-xs muted
│ │ novas                          │ │
│ └────────────────────────────────┘ │
│ ┌────────────────────────────────┐ │
│ │ ▢ Padaria Central (▲ Atenção)  │ │  entidade: Store, sem ponto
│ │ pode gastar R$ 18,00           │ │
│ │ ▓▓▓▓▓▓▓▓▓▓┃▓▓▓▓▓▓▓▓▓▓▓▓▓░░░░░░ │ │
│ │ ≈ R$ 0,90/dia  já foi R$ 82,00 │ │  (no app o "de R$ 100,00" cabe)
│ └────────────────────────────────┘ │
│ …  (4º card: Mercado)              │
│ Ver os 7 limites no plano →        │  TEXT_LINK, alvo 44
│ ┌────────────────────────────────┐ │
│ │ Sem limite                     │ │  text-md/600
│ │ ● Aluguel          R$ 1.200,00 │ │  cada linha é link (mín. 44)
│ │ ● Conta de luz       R$ 140,00 │ │
│ │ ● Farmácia            R$ 80,00 │ │
│ │ Ver todas (5) no plano →       │ │
│ └────────────────────────────────┘ │
└────────────────────────────────────┘
```


- **Card de limite** (`BudgetRow` layout `stacked` dentro de um `<li>` com o `CARD`): o card inteiro é o `<a>` (mín. 120 px de altura), padding 16, `flex flex-col gap-1.5`.
  - Linha 1: identidade (`truncate`) + badge (`shrink-0`).
  - Linha 2: **destaque** à esquerda, rótulo `text-sm` `muted-foreground` + valor `text-2xl`/600 tabular, na mesma linha de base. É o maior número do card.
  - Linha 3: barra de largura total.
  - Linha 4: `flex flex-wrap justify-between gap-x-3`: apoio ("≈ R$ 2,50/dia", `text-sm`/500 `foreground`) à esquerda e "já foi R$ 350,00 de R$ 400,00" (`text-sm` `muted-foreground`) à direita. Se não couber, o "já foi" desce inteiro e fica à esquerda. Sem apoio (estourado, mês fechado), o "já foi" fica à esquerda.
  - Linha 5 (só com `committedCents > 0`): amostra `▨` + "R$ 320,00 parcelas + R$ 30,00 novas", `text-xs` `muted-foreground`.
- **"Livre nos limites"** em linha própria, rótulo à esquerda e valor à direita (o valor alinha com a borda direita dos cards).
- **Sem limite** num card próprio, depois do link do plano: título `text-md`/600, as 3 maiores como linhas-link de 44 (ponto da cor do grupo + nome `text-sm`/500 · valor `text-sm` tabular à direita) e "Ver todas (5) no plano →" quando há mais de 3. Sem gasto fora dos limites, o card some.
- O desenho do plano ("Em cima, nome e pode gastar R$ X, grande. Embaixo, a barra e ≈ R$ Y/dia · já foi R$ Z") vale como está; a única troca é o "·" virar `justify-between` com `flex-wrap`, para o separador nunca ficar pendurado no fim da linha (lição da Etapa 05).

#### Estados

| Estado | Quando | O que aparece |
|---|---|---|
| **Mês corrente** | `month` = mês de `today` | Como acima: "pode gastar", "≈ /dia", marca do ritmo |
| **Mês fechado** | `month` < mês de `today` | h2 **"Como fecharam os limites"** + "setembro · mês fechado". Total: **"Sobrou nos limites R$ 320,00"** (o mesmo `freeTotalCents`). Linhas: "sobraram R$ 30,00" ou "passou do teto R$ 18,00" (`danger`), badge Atingida/Estourou. **Sem "por dia" e sem marca do ritmo**; a legenda fica só com as parcelas. Ordem: estourados primeiro |
| **Mês futuro** | `month` > mês de `today` (só se o seletor da home chegar lá; o Plano chega) | h2 **"Quanto vou poder gastar"** + "novembro · só parcelas já lançadas". Total "Livre nos limites". Linhas: "pode gastar R$ 230,00" (teto − parcelas já lançadas), badge Futura, barra toda texturizada (ou sem barra, se nada lançado), "já foi" vira "▨ R$ 170,00 em parcelas já lançadas". Sem por dia, sem ritmo. Rodapé "Sem limite" só se houver parcela lançada em categoria sem teto |
| **Sem limites no mês** | `items` vazio (sem plano, ou mês antes do primeiro limite) | **O card não aparece.** Só o "Sem limite" sozinho repetiria "Gasto por categoria". O convite para criar limites mora no Plano; a home não insiste |
| **Só limites de entidade** | nenhum limite de categoria | Card normal, sem o total "Livre nos limites" |
| **Todos estourados** | nenhum disponível positivo | "Livre nos limites R$ 0,00" em `foreground` (não `danger`: o total não é estouro, as linhas é que dizem). Nenhum banner |
| **No teto** | mês corrente, `status = over` e `remainingCents = 0` (gasto = teto) | Badge **"No teto"** (ícone e cores do Estourou, §5.14), "pode gastar R$ 0,00", apoio "chegou ao teto", "já foi" normal. Ordem da API (junto dos estourados). Não conta como "passou do teto" |
| **Último dia do mês** | `daysLeft = 1` | Apoio "último dia do mês" no lugar de "≈ R$ X/dia" (seria igual ao disponível) |
| **Carregando** | primeira carga | Cabeçalho com "…" no total; 3 linhas reservadas de 56 (desktop) / 3 cards de 120 (celular) em `muted` estático (§5.13) |
| **Troca de mês** | `?mes` mudou | Linhas antigas visíveis com `aria-busy` até as novas chegarem (`keepPreviousData`) |
| **Erro** | a query falhou | O card fica, com o título e o erro de seção + "Tentar de novo" (§5.13). Mudou desde a Etapa 04: antes o card sumia, mas agora ele responde a pergunta principal desta etapa |
| **Mês sem lançamentos** | estado da home | O card some com o resto do conteúdo do mês |

### Aviso "sem categoria"

- Só quando `uncategorized.count > 0` no mês. Variante **info** do aviso (§5.3), mas com ícone `Tag` e ações à direita (no celular, abaixo do texto).
- Texto: "**23 lançamentos sem categoria** em setembro (R$ 1.234,00)." Singular: "1 lançamento sem categoria…". O valor entre parênteses é `uncategorized.expensesCents`, **o mesmo** da linha "Sem categoria" do card de categorias (os dois ficam na mesma tela; números diferentes para o mesmo rótulo confundem). Com entradas pendentes (`inflowCount > 0`): "**23 lançamentos sem categoria** em setembro: R$ 912,00 em gastos e R$ 322,00 em entradas." A contagem é `uncategorized.count`, que já inclui as entradas (não somar `inflowCount`).
- Ações: link-botão neutro "Ver" → `/lancamentos?mes=2026-09&cat=sem`; botão Copiar (§5.12) "Copiar pedido para o Claude", que copia:

  `organiza meus gastos no YuFin: 23 lançamentos de setembro de 2026 estão sem categoria`

- `role="status"` não: é conteúdo estático da tela, sem região viva.

### Gasto por categoria

**Não é Recharts**: é uma lista de barras em HTML + SVG (CSP e acessibilidade mais simples).

- Cabeçalho: título `text-lg`/600 + total do mês à direita (`text-md`/500, `muted-foreground`, tabular).
- Linhas (`<ul>`), nesta ordem: as **6 maiores** categorias de 1º nível por valor; **"Sem categoria"** (se houver, na posição do seu valor, nunca dobrada no agregado); **"Demais categorias"** por último, somando o resto, com a linha de apoio "Pets, Educação e mais 2" (`text-xs` `muted-foreground`). No máximo 8 linhas. Categoria com valor ≤ 0 (estornos maiores que compras) não aparece.
- **O agregado não se chama "Outros"**: a taxonomia tem um grupo real "Outros" (`outros.*`), e com dados reais a lista mostrou duas linhas "Outros" com valores diferentes (revisão do Marco B). A linha de apoio nunca é cortada no meio da contagem: lista no máximo 2 nomes e termina em "e mais N" (`truncate` só nos nomes); se nem isso couber, só "5 categorias".
- O agregado tem o ícone `Layers` 16 px no lugar do ícone de categoria, para o nome alinhar com as outras linhas.
- Cada linha é um `<a>` com altura mínima 44, grade `[ponto+nome 168px] [barra 1fr] [valor 112px] [% 40px]`, gap 12; hover `bg-muted` `rounded-md`.
  - ponto 10 px na cor da categoria (`cat-*`); "Sem categoria" e "Demais categorias" em `cat-neutral`. Ícone da categoria 16 px antes do nome. Nome `text-sm`/500, `truncate`.
  - barra: `<svg class="h-2.5 w-full" aria-hidden="true">` com trilho omitido e `<rect height="10" rx="4" width="NN%" fill="var(--chart-expense)">`. "Sem categoria" e "Demais categorias" com `fill="var(--cat-neutral)"`. Escala: a **maior linha = 100%** da largura; largura mínima visível 2 px.
  - valor `text-sm`/500 tabular, alinhado à direita; % `text-xs` `muted-foreground` tabular ("<1%" abaixo de 0,5%).
- Destino do clique: `/lancamentos?mes=…&cat=<id>`; "Sem categoria" → `cat=sem`; **"Demais categorias" não é link** (linha sem hover).
- `aria-label` da linha: "Moradia: R$ 2.100,00, 39% dos gastos. Ver lançamentos".
- Por que barras e não pizza: comparar tamanhos lado a lado é mais preciso, os rótulos cabem, e a cor não precisa distinguir 8 fatias (skill `dataviz`).

### Próximas faturas

- Cartão principal, em ordem de vencimento crescente: todas as `closed` não pagas, a `open` e a primeira `future` que tenha lançamentos. **Máximo 3.** Sem nenhuma → "Nenhuma fatura a pagar." e a última paga em uma linha ("Outubro paga em 08/10").
- Cada fatura é um `<a>` para `/faturas/$id`, altura mínima 56, duas linhas:
  - linha 1: nome pelo mês do vencimento ("Outubro"; com ano se não for o corrente) `text-md`/500 + badge de status (§5.9) · total à direita `text-md`/600 tabular;
  - linha 2 (`text-xs` `muted-foreground`): `closed` → "vence 08/10" (+ " · faltam R$ X" se houver pagamento parcial); vencida → "venceu em 08/10" (badge Vencida); `open` → "fecha 31/10 · vence 08/11"; `future` → "parcelas já lançadas".
  - chevron `ChevronRight` 16 `muted-foreground` à direita da linha 2.
- Rodapé: link "Todas as faturas →" (`text-sm`/500 `primary`) → `/faturas`.

### Últimos 6 meses

Recharts (`ComposedChart` com `Bar` e `Line`), regras de §7 do design system.

- Janela: os 6 meses que **terminam no mês selecionado**. Altura 240 (desktop) / 200 (celular).
- Séries: Gastos (`fill="var(--chart-expense)"`) e Receitas (`fill="var(--chart-income)"`) em colunas agrupadas; **Juros e encargos** em `Line` `stroke="var(--interest)"` 2 px com pontos de 8 px (`r=4`, anel 2 px `var(--card)`), **no mesmo eixo** (um eixo só: o valor pequeno da linha é a verdade, e o tooltip dá o número exato).
- Colunas: `barSize` 16 (desktop) / 10 (celular), 2 px entre as duas do mesmo mês, `radius={[4,4,0,0]}`.
- Eixo Y à esquerda, 4–5 ticks compactos ("R$ 6 mil"), largura **76 (desktop) / 68 (celular)**, sem margem negativa no contêiner: "R$ 7,5 mil" em `text-xs` precisa de ~64 px + 8 de folga (com 64 o "R" saía cortado; revisão do Marco B); eixo X com mês abreviado ("set"). O **mês selecionado** tem o rótulo em `foreground`/600 e um traço 2 × 16 px em `foreground` sob o rótulo; os outros em `muted-foreground`/400. Sem faixa de fundo (contraste, §2.4).
- Legenda acima, à esquerda do título no celular e à direita no desktop: quadrado 10 px + "Gastos", quadrado + "Receitas", traço com ponto + "Juros e encargos". Some o item de juros (e a linha) se todos os 6 meses têm zero.
- Tooltip (hover/toque na coluna do mês) com o componente próprio:

  ```
  Setembro de 2026
  ■ Gastos              R$ 5.432,10
  ■ Receitas            R$ 6.500,00
  ━ Juros e encargos      R$ 212,40
  Saldo               +R$ 2.567,90
  ```

- Clique numa coluna → `?mes=` daquele mês (mesmo efeito do seletor). Cursor `pointer`.
- Mês sem dados (antes da primeira importação): sem colunas, **sem ponto de juros** (valor `null` na série, a linha começa no primeiro mês com dados) e rótulo em `muted-foreground`; tooltip "Sem dados".
- Menos de 2 meses com dados → o card mostra só o texto "A evolução aparece quando houver pelo menos 2 meses importados." (sem eixo vazio e **sem legenda**).

### Maiores entidades do mês (B, acrescentado na revisão)

Quem recebeu o dinheiro, pelo **apelido** (ver [entidades](entidades.md)). Card de 7 colunas, na linha abaixo de "Últimos 6 meses", ao lado do "Pix no crédito" (5 colunas). No celular, depois do gráfico.

- Fonte: `reports.monthly.topMerchants`, só `cents > 0`, no máximo 6.
- Cada item é um `<a>` (mín. 52 px) para `/lancamentos?mes=…&entidade=<id>`: linha 1 apelido `text-md`/500 `truncate` · valor `text-md`/500 tabular à direita; linha 2 `text-xs` `muted-foreground` "35 lançamentos · 10% dos gastos"; embaixo, barra de 4 px em `chart-expense` com a maior = 100%.
- Rodapé: "Todas as entidades →" → `/entidades?mes=…`.
- Vazio: "Nenhum gasto com entidade em setembro."

### Pix no crédito (B, acrescentado na revisão)

Responde "quanto me custou pagar Pix com o cartão neste mês". É juros: segue o princípio 4 (magenta **com** "%").

- Fonte: `reports.pixCreditCost?month=`.
- Número: ícone `Percent` + custo (`text-xl`/600 `interest`) e a taxa "+8,5%" (`text-sm`/500 `interest`); abaixo, "custo de 9 Pix pagos no cartão" (`muted-foreground`).
- Barra empilhada de 10 px: enviado em `chart-expense` e custo em `interest`, com legenda em `<dl>` (Enviado · Custo · Cobrado no cartão, este com divisor de largura total acima da linha).
- "Mais caros": até 3 favorecidos por custo (apelido, "R$ 1.200,00 enviados", "+R$ 96,00" e "8,0%" em `interest`), cada um link para `?entidade=` quando há entidade; limite convertido sem entidade → "Limite convertido em saldo", sem link.
- Parcelas em faturas ainda não importadas → nota `text-xs` "Há Pix parcelado com parcelas em faturas ainda não importadas: o custo pode subir."
- Sem Pix no crédito no mês: "Nenhum Pix pago com o cartão em setembro." O card não some (a ausência de custo é boa notícia, mas sem alarde).
- `<table class="sr-only">` com Mês, Gastos, Receitas, Juros e encargos.

## Smartphone 390×844 (Marco B)

Uma coluna, margem 16, gap 16. Ordem: cabeçalho → Gastos do mês → demais KPIs → Quanto ainda posso gastar (Etapa 06) → aviso → categorias → próximas faturas → 6 meses.

```
┌────────────────────────────────────┐
│ ▣ YuFin                      ( ◯ ) │
├────────────────────────────────────┤
│ Visão geral                        │  h1 text-2xl/600
│ ( ‹ )    Set 2026    ( › )         │
│ Atualizado em 30/09 · 412 lanç.    │  "lançamentos" abreviado só abaixo de 360 px
│                                    │
│ ┌────────────────────────────────┐ │
│ │ Gastos do mês                  │ │
│ │ R$ 5.432,10                    │ │  text-3xl
│ │ ↓ R$ 412,30 a menos que em ago │ │
│ │ % R$ 212,40 de juros e encargos│ │
│ └────────────────────────────────┘ │
│ ┌────────────────────────────────┐ │  um card, 3 linhas <dl> de 44 px
│ │ Receitas          R$ 6.500,00  │ │  rótulo text-sm muted · valor text-md/600
│ │ ────────────────────────────── │ │
│ │ Saldo do mês     +R$ 2.567,90  │ │
│ │ ────────────────────────────── │ │
│ │ Conta em 30/09       R$ 1.234,56  │ │
│ └────────────────────────────────┘ │
│ ┌────────────────────────────────┐ │
│ │ ▢ 23 lançamentos sem categoria │ │
│ │   em setembro (R$ 1.234,00).   │ │
│ │ [ Ver ] [ ⧉ Copiar pedido ]    │ │  rótulo curto no celular; 44 alto
│ └────────────────────────────────┘ │
│ ┌────────────────────────────────┐ │
│ │ Gasto por categoria R$ 5.432,10│ │
│ │ ● Moradia      R$ 2.100,00 39% │ │  linha 1: ponto+nome · valor · %
│ │ ████████████████████████       │ │  linha 2: barra largura total
│ │ ● Alimentação  R$ 1.180,40 22% │ │
│ │ █████████████                  │ │
│ │ …                              │ │
│ └────────────────────────────────┘ │
│ ┌────────────────────────────────┐ │
│ │ Próximas faturas               │ │
│ │ Outubro [Fechada] R$ 3.456,78  │ │
│ │ vence 08/10                  › │ │
│ │ …                              │ │
│ └────────────────────────────────┘ │
│ ┌────────────────────────────────┐ │
│ │ Últimos 6 meses                │ │
│ │ ■ Gastos ■ Receitas ━ Juros    │ │  legenda em linha própria
│ │ (gráfico 200 px)               │ │
│ └────────────────────────────────┘ │
├────────────────────────────────────┤
│  ▦ Visão geral  ☰ Lançam.  ▭ Faturas│  barra inferior
└────────────────────────────────────┘
```

- Linha de categoria no celular: duas linhas dentro do mesmo `<a>` (mín. 52 px): nome + valor + % na primeira, barra de largura total (8 px) na segunda.
- Botão do aviso no celular: "Copiar pedido" (o `aria-label` mantém "Copiar pedido para o Claude").
- Tooltip do gráfico abre no toque e fecha ao tocar fora.

## Marco A

Sem `reports.*` e sem categorias. Sem seletor de mês (nada na tela depende do mês).

### 1280×800

```
┌──────────────────────────────────────────────────────────────────────────────────────────────┐
│ Visão geral                                                                                  │
│ Atualizado em 30/09 · 412 lançamentos                                                        │
│                                                                                              │
│ ┌──────────────────────────────────────┐┌──────────────────────────────────────────────────┐ │
│ │ Conta em 30/09                       ││ Próximas faturas                                 │ │
│ │ R$ 1.234,56                             ││ Outubro    [▣ Fechada]               R$ 3.456,78 │ │
│ │ Nubank Conta                         ││ vence 08/10                                    › │ │
│ │                                      ││ ──────────────────────────────────────────────── │ │
│ │ Ver lançamentos da conta →           ││ Novembro   [◉ Aberta]                R$ 1.210,55 │ │
│ │                                      ││ fecha 31/10 · vence 08/11                      › │ │
│ │                                      ││ ──────────────────────────────────────────────── │ │
│ │                                      ││ Dezembro   [◷ Futura]                  R$ 480,00 │ │
│ │                                      ││ parcelas já lançadas                           › │ │
│ │                                      ││ Todas as faturas →                               │ │
│ └──────────────────────────────────────┘└──────────────────────────────────────────────────┘ │
│   5 colunas                               7 colunas                                          │
└──────────────────────────────────────────────────────────────────────────────────────────────┘
```

- "Conta em 30/09": o valor em `text-3xl`/600 (no Marco A é o número principal). Link "Ver lançamentos da conta →" → `/lancamentos?conta=<id da conta>`.
- Próximas faturas: o mesmo componente do Marco B.
- No Marco B a coluna "Conta" sai daqui e vira o 4º KPI.

### 390×844

Uma coluna: cabeçalho → card Conta → card Próximas faturas. Mesmos componentes.

## Atualização automática (Etapa 05)

Com a sincronização com o MeuPluggy ligada no servidor (`sync.status.enabled`), a linha "Atualizado em" deixa de olhar a última importação de arquivo e passa a dizer quando o YuFin buscou sozinho. A web **só dispara** a sincronização ("Atualizar agora"); os dados seguem só leitura. Com a sincronização desligada, ou com `sync.status` indisponível, tudo continua como na seção [Estados](#estados) (última importação de arquivo).

**Pergunta que responde:** "esses números estão em dia?". Resposta em uma linha, sem caixa, sem cor. Só vira faixa quando há algo a fazer.

### Linha de atualização

| Situação | Texto (`text-sm`, `muted-foreground`, tabular) |
|---|---|
| Já atualizou com sucesso | "Atualizado automaticamente hoje às 13:02 · 412 lançamentos" (`lastSuccessAt`: `hoje às` / `ontem às` / `em 28/09 às`) |
| Ligada, nunca deu certo | "Ainda sem atualização automática · 412 lançamentos" |
| Situação ainda chegando | Só "412 lançamentos" (sem piscar de uma linha para a outra) |

"Atualizar agora": link de texto `primary`/500 com ícone `RefreshCw` 16, alvo de 44 px (o alvo invade a linha de cima com margem negativa, sem esticar a linha). Enquanto `running` ou o pedido está no ar: "Atualizando…" em `muted-foreground`, ícone girando só com `motion-safe`, `aria-disabled` (não `disabled`, para não perder o foco).

#### 1280×800

```
│ Visão geral                                                    ( ‹ )  Setembro de 2026  ( › )│
│ Atualizado automaticamente hoje às 13:02 · 412 lançamentos    ⟳ Atualizar agora              │
│                                                                                              │
│ ┌──────────────────────────────────────────────────────────────────────────────────────────┐ │
│ │ (x) A conexão com o Nubank expirou. Renove a autorização em meu.pluggy.ai e depois use   │ │  faixa (só quando há erro
│ │     Atualizar agora.                                                                     │ │  ou consentimento vencendo)
│ └──────────────────────────────────────────────────────────────────────────────────────────┘ │
│ ┌ Gastos do mês ───────────────┐┌ Receitas ────────┐ …                                       │
```

- Linha e botão na mesma linha de base, gap 16 entre o texto e o botão (o anel de foco não encosta em "lançamentos").

#### 390×844

```
│ Visão geral                        │
│ ( ‹ )    Set 2026    ( › )         │
│ Atualizado automaticamente hoje às │  ← evitar: o "·" fica pendurado no fim da linha
│ 13:02 ·                            │
```

```
│ Atualizado automaticamente hoje às 13:02 │  1ª linha: só o "quando" (≈ 265 px de 358)
│ 412 lançamentos  ⟳ Atualizar agora       │  2ª linha: contagem + botão (flex-wrap)
│                                    │
│ ┌────────────────────────────────┐ │
│ │ (x) A conexão com o Nubank     │ │
│ │     expirou. Renove a          │ │
│ │     autorização em meu.pluggy. │ │
│ │     ai e depois use Atualizar  │ │
│ │     agora.                     │ │
│ └────────────────────────────────┘ │
│ ┌ Gastos do mês ─────────────────┐ │  continua acima da dobra
```

- Abaixo de 640 px o "quando" e a contagem são elementos separados num `flex-wrap`: a contagem desce **junto com o botão**, nunca sozinha, e o separador "·" só aparece quando os dois estão na mesma linha (≥ 640). Duas linhas no total, não três.
- O anel de foco do botão não pode cobrir o texto da linha de cima: margem negativa só para baixo (`-mb-3`) ou espaço de 4 px entre as linhas.

### Faixa de aviso (`SyncAlert`)

Aviso do §5.3 entre o cabeçalho e os KPIs, largura total, `role="status"` (é contexto ao chegar, não resposta a uma ação). Some sozinha quando a próxima execução dá certo. Nunca mostra texto cru do Pluggy: só o `errorCode` estável vira frase. A primeira frase diz o que aconteceu; a segunda, o que fazer.

| Quando | Variante | Texto |
|---|---|---|
| Última execução com `PLUGGY_CONSENT_REQUIRED` | erro | "A conexão com o Nubank expirou. Renove a autorização em [meu.pluggy.ai] e depois use Atualizar agora." |
| Última execução com `PLUGGY_AUTH_FAILED` | erro | "O Pluggy recusou as credenciais do YuFin. Rode `pnpm pluggy:setup` e depois `pnpm prod:setup pluggy`." (comandos com `whitespace-nowrap`, fundo `muted`, `rounded-sm`, 0,9 em; nunca o monoespaçado cru do navegador) |
| Última execução com outro erro | atenção | "Não consegui atualizar hoje às 13:00[: o Pluggy não respondeu]. Tento de novo às 19:00." / "Tentando de novo agora…" / "Use Atualizar agora para tentar de novo." |
| Consentimento vencido | erro | "A autorização do Nubank no MeuPluggy venceu em 29/09. Renove em [meu.pluggy.ai] para voltar a atualizar." |
| Consentimento vence em ≤ 7 dias | atenção | "… vence hoje / amanhã / em 3 dias (04/10). Renove em [meu.pluggy.ai] para não parar de atualizar." |
| Tudo em ordem ou desligada | — | Sem faixa |

- O erro da última execução tem prioridade sobre o aviso de consentimento.
- `meu.pluggy.ai` abre em nova aba (`noopener`); o link avisa isso ao leitor de tela ("abre em nova aba", sr-only).
- O texto não diz "clique" nem "toque": "use Atualizar agora" vale para os dois aparelhos.

### Toast do "Atualizar agora"

Toast do §5.10 (sem "Desfazer": a web não desfaz sincronização; o Claude desfaz pelo MCP se precisar).

| Resultado | Texto | Variante / ação |
|---|---|---|
| Novos (`inserted + restored`) | "2 lançamentos novos." / "2 lançamentos novos, 1 atualizado." | normal |
| Só atualizados | "Nenhum lançamento novo; 1 lançamento atualizado." | normal |
| Nada mudou | "Nenhum lançamento novo. Já estava tudo em dia." | normal |
| 409 `SYNC_RUNNING` | "Já estou atualizando. Os lançamentos novos aparecem aqui ao terminar." | normal |
| `PLUGGY_CONSENT_REQUIRED` / `PLUGGY_AUTH_FAILED` | os mesmos textos da faixa | erro, sem botão |
| `SYNC_DISABLED` | "A atualização automática está desligada no servidor." | erro, sem botão |
| `PLUGGY_UNAVAILABLE` | "O Pluggy não respondeu. Tente de novo em instantes." | erro + "Tentar de novo" |
| Rede / outro | texto de rede do shell / "Não consegui atualizar agora. Tente de novo." | erro + "Tentar de novo" |

Quando a execução termina (agendada ou pedida), `finishedAt` muda e a tela recarrega o livro-razão sozinha: KPIs, faturas e listas trocam sem recarregar a página.

### Estado vazio com a sincronização ligada

Vale para Visão geral, Lançamentos, Entidades e Faturas (mesmo componente; o título da tela fica no h1). Substitui o card "Nada importado ainda" (§5.11) enquanto **nenhuma** sincronização deu certo (`lastSuccessAt = null`).

```
┌───────────────────────────────────────────────────────┐
│ Primeira atualização em breve                         │  text-xl/600
│                                                       │
│ Vou buscar seus lançamentos do Nubank no MeuPluggy    │  text-base
│ às 19:00. Se não quiser esperar, atualize agora.      │
│                                                       │
│ ( ⟳ Atualizar agora )                                 │  botão neutro 44 (§5.12), não link solto
│                                                       │
│ Se preferir, mande os extratos para o Claude Code.    │  text-sm muted-foreground
└───────────────────────────────────────────────────────┘
  card · largura máx. 560 · alinhado à esquerda
```

| Situação | Título | Corpo |
|---|---|---|
| Ainda não rodou (`lastRun = null`) | "Primeira atualização em breve" | "Vou buscar … às 19:00 / amanhã às 07:00. Se não quiser esperar, atualize agora." + botão |
| Rodando (`running`) | "Primeira atualização em andamento…" (`aria-busy`) | "Estou buscando … A tela se atualiza sozinha quando terminar." + ícone `RefreshCw` girando (`motion-safe`) ao lado do título; sem botão |
| Primeira execução falhou (`lastRun.status = error`, `lastSuccessAt = null`) | "A primeira atualização não deu certo" | o texto da faixa para aquele erro + botão "Atualizar agora" (quando o erro é passageiro); a linha "mande os extratos" continua como saída |
| Deu certo mas veio vazio | — | card "Nada importado ainda" (§5.11) |

- Na Visão geral a faixa (`SyncAlert`) não aparece junto com o card de primeira atualização que já explica o erro (uma mensagem só).
- Quando o card troca (dados chegaram), o foco vai para o h1 da tela (`tabindex="-1"`), não para o `body`.

## Estados

| Estado | Quando | O que aparece |
|---|---|---|
| **Vazio** | Sem contas ou Σ `transactionCount` = 0 | Só o h1 e o card "Nada importado ainda" (§5.11). Sem "Atualizado em", sem seletor de mês, sem KPIs nem gráficos (ocultos, nunca zerados) . Com a sincronização ligada e nenhuma execução bem-sucedida, o card de [primeira atualização](#estado-vazio-com-a-sincronização-ligada) |
| **Carregando** | Primeira carga | Estrutura com rótulos e "…" nos valores; categorias e gráfico com altura reservada em `muted` estático (§5.13) |
| **Erro de seção** | Uma query falhou | Só aquele card troca por aviso de erro + "Tentar de novo"; o resto segue |
| **Mês sem lançamentos** (B) | `?mes` aponta para mês sem dados, mas há dados em outros | No lugar de KPIs, categorias e aviso: card "Nenhum lançamento em agosto de 2026." + link "Ir para setembro de 2026" (último mês com dados). Próximas faturas e 6 meses continuam |
| **Atualização antiga** | Sincronização desligada e última importação há mais de 35 dias (ligada: a faixa de aviso cobre) | A linha "Atualizado em" ganha ícone `CircleAlert` em `warning` e o texto "Atualizado há 42 dias. Mande os extratos novos para o Claude Code." (`warning` como texto passa AA). Não é aviso em caixa: é lembrete |
| **Sem categoria = 0** (B) | Tudo categorizado | Aviso some. Nada de "parabéns" |
| **Sem receitas** (B) | Receitas = 0 | KPI "Receitas" mostra R$ 0,00; Saldo do mês fica negativo com "−" em `foreground` (sem vermelho) |
| **Juros no mês** (B) | Encargos > 0 | Linha "% … de juros e encargos" no KPI e a linha magenta no gráfico. Sempre visível, nunca escondida |

"Atualizado em": `createdAt` da última importação no fuso de São Paulo. Mesmo dia → "Atualizado hoje, 14:32"; dia anterior → "Atualizado ontem, 21:10"; outro dia → "Atualizado em 30/09". Seguido de " · 412 lançamentos" (Σ `transactionCount`, separador de milhar).

## Interações

| Ação | Resultado |
|---|---|
| ‹ / › do seletor ou clique numa coluna do gráfico | Troca `?mes`; KPIs, categorias e aviso recarregam; o gráfico desloca a janela. Dados anteriores ficam visíveis (com `aria-busy`) até os novos chegarem (`placeholderData: keepPreviousData`) |
| Clique numa categoria | `/lancamentos?mes=…&cat=<id>` |
| Clique num limite (06) | `/lancamentos?mes=…&cat=<id>` ou `&entidade=<id>` |
| Clique numa categoria de "Sem limite" (06) | `/lancamentos?mes=…&cat=<id>` |
| "ver todas" de "Sem limite" (06) | `/plano?mes=…#sem-limite` (rola e foca o título da seção) |
| "Ver plano" / "Ver os N limites no plano" (06) | `/plano?mes=…` |
| "Ver" do aviso | `/lancamentos?mes=…&cat=sem` |
| "Copiar pedido para o Claude" | Copia o texto; "Copiado" por 2 s |
| Clique numa fatura | `/faturas/$id` |
| Copiar do estado vazio | Copia "atualiza o YuFin com estes arquivos" |

## Critérios de revisão (fechamento)

- [ ] 1280×800: KPIs e o card "Quanto ainda posso gastar" (com 5 linhas) visíveis sem rolar; "Gastos do mês" continua o maior número da tela. Sem limites no mês: KPIs, aviso, categorias e próximas faturas visíveis sem rolar (como na Etapa 03).
- [ ] Quanto ainda posso gastar (Etapa 06): todos os limites na ordem da API (estourados no topo), até 5 no desktop e 4 no celular, com "Ver os N limites no plano →" quando há mais; badge (palavra + ícone) em toda linha, "No teto" quando gasto = teto (nunca "Estourou" ao lado de "pode gastar R$ 0,00"); "pode gastar" é o maior texto de cada linha (e de cada card no celular); "Livre nos limites" bate com a soma dos disponíveis positivos das **categorias**; sem limites no mês, o card não existe; erro mostra o erro de seção.
- [ ] Parcelas antigas: segmento listrado a 45° + fresta, distinguível em escala de cinza (screenshot com `filter: grayscale(1)` nos dois temas); texto "R$ X parcelas + R$ Y novas" com a amostra; legenda só quando há parcelas.
- [ ] Por dia: só no mês corrente e com disponível > 0; no último dia, "último dia do mês". Mês fechado: "sobraram"/"passou do teto", sem por dia e sem ritmo. Mês futuro: só parcelas lançadas, badge Futura.
- [ ] "Sem limite": 3 maiores + "ver todas" para `/plano?mes=…#sem-limite`; cada nome abre Lançamentos filtrado. Em 390, nenhum "·" pendurado e nenhum scroll horizontal (testar também em 320).
- [ ] 390×844: "Gastos do mês" visível sem rolar, logo abaixo do cabeçalho.
- [ ] Gastos de set/2026 **não** incluem pagamentos de fatura nem o "Pix no crédito" do cartão (só a perna "Transferência enviada pelo Pix" da conta).
- [ ] Σ das linhas de "Gasto por categoria" (incluindo "Sem categoria" e "Demais categorias") = "Gastos do mês".
- [ ] Juros e encargos em magenta **com** "%" ou rótulo; nenhum gasto em vermelho.
- [ ] Clique numa categoria abre Lançamentos já filtrado pelo mês e pela categoria.
- [ ] Copiar pedido funciona e anuncia "Pedido copiado" ao leitor de tela.
- [ ] Estado vazio: nenhum KPI zerado, só o card com a instrução.
- [ ] Gráfico: cores por token (troca sozinho no escuro), sem animação, tooltip legível nos dois temas, tabela sr-only presente, nenhuma violação de CSP.
- [ ] Valores tabulares alinhados à direita em categorias e faturas; `−` é U+2212.
- [ ] Atualização automática (05): linha "Atualizado automaticamente hoje às hh:mm" + "Atualizar agora" (alvo 44) em 1280 numa linha só e em 390 em no máximo duas, sem "·" pendurado; "Gastos do mês" acima da dobra em 390 mesmo com a faixa.
- [ ] Faixa: variante certa por caso (tabela acima), ícone por variante, link meu.pluggy.ai em nova aba, nenhum texto cru do Pluggy; some após uma execução bem-sucedida.
- [ ] Toast do "Atualizar agora" com as contagens; erro passageiro com "Tentar de novo"; 409 sem cara de erro.
- [ ] Estado vazio com a sincronização ligada em `/`, `/lancamentos`, `/entidades`, `/faturas`: em breve, em andamento e falhou, nos dois temas.
