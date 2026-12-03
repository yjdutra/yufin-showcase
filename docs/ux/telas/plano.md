# Plano

Etapas 04 e 06 · Rota `/plano` (`?mes=AAAA-MM`) · Tokens e componentes: [design-system](../design-system.md) (§2.5, §5.9, §5.14) · Moldura: [shell](shell.md) · Card da home: [visão geral](visao-geral.md#quanto-ainda-posso-gastar-etapa-06)

## Objetivo

Mostrar o plano financeiro que o Claude montou e se o Yuri está cumprindo. A tela é **só de leitura**: quem cria e ajusta o plano, as metas e o saldo da Caixinha é o Claude, pelo chat. A tela nunca pede ação ao Yuri; quando falta algo, ela diz **o que pedir ao Claude**.

**Pergunta principal:** "Estou dentro do plano neste mês?" A resposta é a **frase-resumo das metas** ("1 estourou e 2 em atenção, de 8 metas"), o primeiro conteúdo depois do cabeçalho.

Perguntas secundárias, nesta ordem:

1. Qual meta pede cuidado e quanto ainda posso gastar nela? (linhas de metas)
2. Quanto falta na Caixinha para o próximo degrau e quando eu chego lá? (Caixinha)
3. Em que fase estou e quais são as regras? (coluna lateral)
4. Estou melhorando mês a mês? Gasto menos com Pix no crédito? (histórico)

## Hierarquia de informação

1. Cabeçalho: "Plano" (h1), título do plano, resumo, "Atualizado em dd/mm" e a fase atual (pílula).
2. **Metas do mês**: frase-resumo (`text-xl`/600), legenda do ritmo e uma linha por meta, com as problemáticas primeiro. Em cada linha, o número em destaque é **"pode gastar"** (Etapa 06); no fim do card, a lista **"Sem limite"**.
3. **Caixinha**: saldo (`text-2xl`/600), barra até a meta com os marcos, próximo marco e previsão.
4. Coluna lateral: **Fase atual** (fases em sequência) e **Regras** (lista numerada).
5. **Histórico**: mês a mês, com o custo do Pix no crédito em magenta.

O cabeçalho não tem número grande. O plano é uma tela de acompanhamento: o que manda é o estado das metas (palavra + ícone), não um valor isolado.

## Fontes de dados

Contratos em `packages/contracts/src/endpoints/{plan,budgets,savings}.ts`. A web só arruma e formata. Ela não recalcula regra financeira: status, ritmo, restante, média e previsão vêm da API.

| Bloco | Endpoint | Campos usados |
|---|---|---|
| Cabeçalho, Fase atual, Regras | `plan.get` (`GET /api/plan`) | `plan` (nulo = sem plano): `title`, `summary`, `startedOn`, `rules`, `phases [{title, description, status}]`, `notes`, `updatedAt` |
| Metas do mês | `budgets.status?month=` | `month`, `today`, `dayOfMonth`, `daysInMonth`, `counts {total, ok, attention, over, achieved, upcoming}`; por item: `budgetId`, `target {type, id, label, parentLabel, color, icon, deleted}`, `limitCents`, `spentCents`, `expectedCents`, `remainingCents`, `usedRatio`, `status` (`ok`\|`attention`\|`over`\|`achieved`\|`upcoming`). A API já ordena: estouradas, atenção e o resto por `usedRatio` decrescente. **Etapa 06**, por item: `committedCents` (parcelas k/N com k ≥ 2), `newSpentCents`, `perDayCents` (nulo fora do mês corrente ou sem disponível), `daysLeft`; na resposta: `freeTotalCents` (só categorias, só disponíveis positivos) |
| Sem limite (06) | `budgets.status?month=` | `uncapped[] { category { id, label, parentLabel, color, icon }, cents, count }` (decrescente) e `uncategorizedCents` (saídas sem categoria do mês) |
| Estado do mês | derivado | corrente = `month === mês de today`; fechado = anterior; futuro = posterior |
| "lançamentos até dd/mm" | `accounts.list` (já em cache no shell) | `max(lastTransactionDate)` limitado a `today` |
| Limites do seletor de mês | `budgets.list` (sem `month`) | menor e maior `fromMonth` entre as linhas vivas |
| Caixinha | `savings.list` (`GET /api/savings-goals`) | por item (um card por meta; hoje só existe a Caixinha): `goal {name, targetCents, targetDate, milestones}`, `progress {balanceCents, ratio, reached, missingCents, reachedMilestones, next {cents, label, remainingCents}, monthlyAverageCents, etaMonth, snapshot {date, cents, source}, flowsSinceSnapshotCents}` |
| Histórico | `plan.history?months=6` | `months[]` (do mais antigo para o mais novo; a web inverte): `month`, `closed`, `expensesCents`, `netCents`, `savedCents`, `pixCreditCostCents`, `budgets {total, achieved, over}` |

## Desktop 1280×800

Área útil 984 px (ver [shell](shell.md#layout)). Grade de 12 colunas, gap 20 px: **coluna principal de 8 colunas (≈ 649 px)** com Metas do mês e Caixinha; **coluna lateral de 4 colunas (≈ 315 px)** com Fase atual e Regras; **Histórico** embaixo, nas 12 colunas.

```
┌──────────────────────────────────────────────────────────────────────────────────────────────┐
│ Plano                                                                                        │
│ Sair do Pix no crédito                                                                       │
│ Parar de pagar contas com o cartão e juntar uma reserva na Caixinha.                         │
│ Atualizado em 28/09   ( ◉ Fase 1 de 3: Estancar o crédito )                                  │
│                                                                                              │
│ ┌─────────────────────────────────────────────────────────────┐ ┌──────────────────────────┐ │
│ │ Metas do mês                  ( ‹ ) Outubro de 2026 ( › )   │ │ Fase atual               │ │
│ │ 1 estourou e 3 em atenção, de 7 metas                       │ │ Fase 1 de 3              │ │
│ │ Dia 12 de 31 · ┃ ritmo de hoje · lançamentos até 11/10      │ │ Estancar o crédito       │ │
│ │ ▨ parcelas de compras antigas                               │ │ Nenhuma conta da casa    │ │
│ │                                                             │ │ paga com Pix no crédito. │ │
│ │ Por categoria                             livre R$ 1.000,00 │ │                          │ │
│ │ ● ▢ Delivery        (⊘ Estourou)    passou do teto R$ 18,00 │ │ ✓ Organizar os dados     │ │
│ │ ▓▓▓▓▓▓▓▓▓▓▓▓┃▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓                          │ │ ◉ Estancar o crédito     │ │
│ │ já foi R$ 268,00 de R$ 250,00                               │ │ ○ Reserva completa       │ │
│ │ ● ▢ Compras         (▲ Atenção)        pode gastar R$ 50,00 │ └──────────────────────────┘ │
│ │ ▨▨▨▨▨▨▨▨▨▨▨▨┃▨▨▨▨▨▨▨▨▨▨▨▨▨▨ ▓▓▓░░░            ≈ R$ 2,50/dia │ ┌──────────────────────────┐ │
│ │ já foi R$ 350,00 de R$ 400,00 · ▨ R$ 320,00 parcelas        │ │ Regras                   │ │
│ │ + R$ 30,00 novas                                            │ │ 1. Conta da casa sai da  │ │
│ │ ● ▢ Mercado         (▲ Atenção)       pode gastar R$ 490,00 │ │    conta, não do cartão. │ │
│ │ ▓▓▓▓▓▓▓▓▓▓▓▓┃▓▓▓░░░░░░░░░░░░░░░░░░           ≈ R$ 24,50/dia │ │ 2. Pix no crédito só em  │ │
│ │ já foi R$ 410,00 de R$ 900,00 · acima do ritmo (R$ 348,39)  │ │    emergência de saúde.  │ │
│ │ ● ▢ Lazer           (✓ No ritmo)      pode gastar R$ 180,00 │ │ 3. Todo dia 10, R$ 200   │ │
│ │ ▓▓▓▓▓▓▓▓▓▓▓▓┃▓░░░░░░░░░░░░░░░░░░░░            ≈ R$ 9,00/dia │ │    vão para a Caixinha.  │ │
│ │ já foi R$ 120,00 de R$ 300,00                               │ │ 4. Gasto novo fixo só    │ │
│ │ ● ▢ Transporte      (✓ No ritmo)      pode gastar R$ 280,00 │ │    depois de falar com   │ │
│ │ ▓▓▓▓▓▓▓▓▓▓░░┃░░░░░░░░░░░░░░░░░░░░░           ≈ R$ 14,00/dia │ │    o Claude.             │ │
│ │ já foi R$ 120,00 de R$ 400,00                               │ │                          │ │
│ │                                                             │ │ Notas                    │ │
│ │ Por entidade                                                │ │ Revisar as metas no fim  │ │
│ │ ▢ Padaria Central   (▲ Atenção)        pode gastar R$ 18,00 │ │ de novembro.             │ │
│ │ ▓▓▓▓▓▓▓▓▓▓▓▓┃▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓░░░░░░            ≈ R$ 0,90/dia │ └──────────────────────────┘ │
│ │ já foi R$ 82,00 de R$ 100,00                                │                              │
│ │ ▢ Loja do Bairro    (✓ No ritmo)       pode gastar R$ 65,00 │                              │
│ │ ▓▓▓▓▓▓░░░░░░┃░░░░░░░░░░░░░░░░░░░░░            ≈ R$ 3,25/dia │                              │
│ │ já foi R$ 15,00 de R$ 80,00                                 │                              │
│ │                                                             │                              │
│ │ Sem limite                      R$ 1.525,00 em 5 categorias │                              │
│ │ ● ▢ Moradia › Aluguel                           R$ 1.200,00 │                              │
│ │ ● ▢ Casa › Conta de luz                           R$ 140,00 │                              │
│ │ ● ▢ Saúde › Farmácia                               R$ 80,00 │                              │
│ │ ● ▢ Pets › Ração                                   R$ 60,00 │                              │
│ │ ● ▢ Educação › Cursos                              R$ 45,00 │                              │
│ └─────────────────────────────────────────────────────────────┘                              │
│ ┌─────────────────────────────────────────────────────────────┐                              │
│ │ Caixinha                                                    │                              │
│ │ R$ 1.350,00                        de R$ 8.000,00 · 17%     │                              │
│ │ ▓▓▓▓▓▓▓┊▓▓░░░┊░░┊░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░  │                              │
│ │        1     2  3                                        4  │                              │
│ │ Faltam R$ 450,00 para o marco 2: Internet também.           │                              │
│ │ Guardando R$ 225,00 por mês (média de 3 meses), chega lá em │                              │
│ │ dezembro de 2026. A meta completa, em agosto de 2029.       │                              │
│ │                                                             │                              │
│ │ ✓ 1  R$ 1.000,00  Conta de luz sai do Pix no crédito        │                              │
│ │ ◉ 2  R$ 1.800,00  Internet também         faltam R$ 450,00  │                              │
│ │ ○ 3  R$ 2.200,00  Aluguel também                            │                              │
│ │ ○ 4  R$ 8.000,00  Reserva completa                          │                              │
│ │                                                             │                              │
│ │ Saldo informado em 28/09, mais R$ 150,00 guardados depois.  │                              │
│ │ O rendimento entra quando você informa um saldo novo.       │                              │
│ └─────────────────────────────────────────────────────────────┘                              │
│                                                                                              │
│ ┌──────────────────────────────────────────────────────────────────────────────────────────┐ │
│ │ Histórico                                                                                │ │
│ │ Mês                         Gastos        Sobra   Guardado  Pix no crédito   Ating. Est. │ │
│ │ ──────────────────────────────────────────────────────────────────────────────────────── │ │
│ │ Outubro (em andamento) R$ 1.140,00   +R$ 860,00 +R$ 150,00  % R$ 12,10 ▬     —       ⊘ 1 │ │
│ │ Setembro               R$ 3.980,00   +R$ 420,00 +R$ 300,00  % R$ 48,60 ▬▬▬   6 de 8  ⊘ 2 │ │
│ │ Agosto                 R$ 4.310,00    −R$ 90,00 +R$ 200,00  % R$ 96,20 ▬▬▬▬▬ 5 de 8  ⊘ 3 │ │
│ │ Julho                  R$ 4.020,00   +R$ 110,00    R$ 0,00  % R$ 88,00 ▬▬▬▬▬ —         — │ │
│ │ ──────────────────────────────────────────────────────────────────────────────────────── │ │
│ │ Total em 4 meses      R$ 13.450,00 +R$ 1.300,00 +R$ 650,00  % R$ 244,90                  │ │
│ └──────────────────────────────────────────────────────────────────────────────────────────┘ │
└──────────────────────────────────────────────────────────────────────────────────────────────┘
```

Legenda do desenho: `▓` preenchimento, `▨` parcelas de compras antigas (listras a 45°, §5.14; o espaço antes do `▓` é a fresta), `░` trilho, `┃` marca do ritmo do dia, `┊` marco da Caixinha; `( … )` é badge (§5.9). Os valores são **fictícios** (outubro, dia 12 de 31: faltam 20 dias contando hoje). "livre R$ 1.000,00" = 50 + 490 + 180 + 280: Delivery está acima do teto e as entidades não entram.

**Primeira dobra (800 px):** cabeçalho, frase-resumo e pelo menos as 4 primeiras metas (a linha cresceu de 60 para ~80 px na Etapa 06, com o "já foi"), mais a Fase atual inteira. A Caixinha começa perto da dobra. Isso é aceito: a pergunta da tela é a das metas, e no celular a Caixinha vem logo depois delas.

### Cabeçalho

```
Plano                                                     h1 text-2xl/600, tabIndex=-1
Sair do Pix no crédito                                    title: text-md/500 foreground
Parar de pagar contas com o cartão e juntar uma …         summary: text-sm muted-foreground, máx. 72ch
Atualizado em 28/09   ( ◉ Fase 1 de 3: Estancar o crédito )
```

- h1 é sempre "Plano" (nome da tela na navegação; aba `Plano · YuFin`). O título do plano vem logo abaixo, como texto. Assim, o h1 não muda quando o Claude renomeia o plano.
- `summary` com `whitespace-pre-line` (respeita quebras, sem HTML) e largura máxima de 72ch. Sem `summary`, a linha some.
- "Atualizado em": `updatedAt` do plano, mesma formatação da Visão geral ("Atualizado hoje, 14:32", "ontem, 21:10", "em 28/09"). Ele se refere ao **plano**, não à importação de extratos.
- **Pílula da fase:** `rounded-full`, altura 28, `bg-muted`, ícone `CircleDot` 14 em `primary` e o texto "Fase 1 de 3: Estancar o crédito" em `text-sm`/500. É um `<a href="#fase-atual">` (no celular, a Fase atual fica lá embaixo; no desktop, o link só leva o foco para o card). Alvo de 44 px por padding vertical. Sem fase `current` → a pílula some.
- **Sem seletor de mês no cabeçalho.** O mês só afeta as Metas, então o seletor fica dentro do card delas. Caixinha, fases, regras e histórico não mudam com o mês.

### Metas do mês

Card `lg:col-span-8`. `<section aria-labelledby="metas-titulo">`, `id="metas"`.

**Cabeçalho do card.** Título "Metas do mês" (`text-lg`/600, h2 com `tabIndex=-1`, alvo de foco ao vir do histórico) à esquerda e o **seletor de mês** (§5.6) à direita. O seletor troca só o `?mes` e segue as regras do §5.6, com estes limites:

- vai até o maior entre o mês corrente e o maior `fromMonth` das metas (para conferir "mercado R$ 1.000 a partir de dezembro");
- volta até o menor `fromMonth` das metas.

**Frase-resumo** (`text-xl`/600, `tracking-tight`), logo abaixo do título:

| Situação | Texto | Ícone (20) |
|---|---|---|
| Mês corrente com problema | "1 estourou e 2 em atenção, de 8 metas" · "2 em atenção, de 8 metas" · "1 estourou, de 8 metas" | nenhum (as linhas já têm) |
| Mês corrente, tudo ok | "Todas as 8 metas no ritmo" | `CircleCheck` em `income` |
| Mês fechado | "6 de 8 metas atingidas" + ", 2 estouraram" quando houver | `BadgeCheck` em `income` só se todas foram atingidas |
| Mês futuro | "8 metas para novembro" | nenhum |

Singular: "1 meta", "estourou", "estouraram". A frase não usa cor: o peso dela já a destaca, e as cores ficam nas linhas. Os números vêm de `counts`.

**Legenda** (`text-xs` `muted-foreground`, uma linha abaixo da frase):

- **Mês corrente:** "Dia 12 de 31 · [marca] ritmo de hoje · lançamentos até 11/10". Com alguma meta com parcelas antigas no mês, uma segunda linha: "[amostra ▨] parcelas de compras antigas" (amostra do §5.14). Em mês fechado ou futuro, essa linha aparece sozinha quando houver parcelas. A `[marca]` é um SVG 2×12 em `foreground`, igual à marca da barra, com `aria-hidden`. O texto "ritmo de hoje" explica a marca: ela mostra **quanto já devia ter saído até hoje** se o teto fosse gasto por igual no mês.
- "lançamentos até 11/10" é o lançamento mais recente das contas (`accounts.list`). Se essa data estiver **3 dias ou mais** atrás de hoje, o trecho vira um lembrete com o ícone `CircleAlert` 14 e a cor `warning`: "lançamentos só até 05/10: mande os extratos novos para o Claude Code". Metas com dados velhos parecem melhores do que estão, e é isso que o lembrete evita. Não é aviso em caixa.
- **Mês fechado:** "Mês fechado".
- **Mês futuro:** "O mês ainda não começou. Já aparecem as parcelas lançadas."

**Grupos.** Duas listas: "Por categoria" e "Por entidade". Cada uma tem um `<h3>` (`text-sm`/500 `muted-foreground`, 28 px de altura) e uma `<ul>`. Um grupo vazio não aparece. Os grupos ficam separados porque um gasto pode contar nos dois (teto da entidade e teto da categoria são visões independentes). Misturar as listas faria o mesmo gasto parecer cobrado duas vezes.

**Ordem dentro de cada grupo:** a da API (estouradas, atenção, depois por `usedRatio` decrescente). A web só separa os grupos com `filter`, sem reordenar.

#### Linha de meta (componente `BudgetRow`, design-system §5.14)

Etapa 06: a linha passa a girar em volta de **quanto ainda posso gastar**. Textos, cores e a textura das parcelas estão no [§5.14](../design-system.md#linha-de-meta-budgetrow); aqui fica o arranjo.

Cada linha é um `<a>` com altura mínima de 76, padding 8 × 8 (`-mx-2`, como as listas da Visão geral), hover `bg-muted` e `rounded-md`. Três linhas em grade:

```
[identidade ..............................] [badge 112] [destaque 200]
[barra (meter) ..........................................] [apoio 200]
[já foi … · ▨ parcelas + novas (largura total, quebra se precisar) ....]
```

- Grade desktop: `grid-cols-[minmax(0,1fr)_112px_200px]` na linha 1 e `grid-cols-[minmax(0,1fr)_200px]` na linha 2; a linha 3 ocupa a largura toda. `gap-x-3`, `gap-y-1`. Todas as barras têm a mesma largura e, no mês corrente, a marca do ritmo cai na **mesma posição** em todas as linhas (é `dia/dias` do teto de cada uma). Badges, destaques e apoios formam colunas de uma linha para a outra; os valores do destaque ficam alinhados à direita.
- **Identidade:**
  - **categoria:** ponto 10 (`cat-*` da categoria; filha herda o do grupo) + ícone da categoria 16 `muted-foreground` + nome `text-md`/500 `truncate`. É o desenho do chip de categoria **sem ser botão** (a web não edita aqui);
  - **entidade:** ícone `Store` 16 `muted-foreground` + apelido (`target.label`) `text-md`/500 `truncate`. Sem ponto de cor, mesmo que o contrato traga a cor da categoria padrão: ponto de cor ao lado de uma entidade faria parecer uma categoria.
  - categoria de 2º nível: `parentLabel` vira um prefixo `muted-foreground` ("Alimentação › ") só no desktop; no celular, só o nome.
  - **alvo removido** (`target.deleted`): nome + "(removida)" `text-xs` `muted-foreground`. A linha **não** é link (o filtro não teria o que mostrar).
- **Badge de status** (§5.9): `ok` → No ritmo, `attention` → Atenção, `over` → Estourou (ou "No teto" quando o gasto é exatamente o teto, §5.14), `achieved` → Atingida, `upcoming` → Futura. Coluna de 112 px, alinhado à direita.
- **Destaque** (coluna de 200, à direita, `whitespace-nowrap`): rótulo `text-sm` `muted-foreground` + valor `text-lg`/600 tabular. "pode gastar R$ 50,00" · "passou do teto R$ 18,00" (`danger`) · "sobraram R$ 30,00" (mês fechado). Tabela completa no §5.14.
- **Barra:** o meter do §5.14, com o trilho = teto, a cor do preenchimento pelo status, o segmento listrado das **parcelas antigas** à esquerda e a marca do ritmo (só no mês corrente).
- **Apoio** (coluna de 200, à direita, `text-sm` `muted-foreground` tabular): "≈ R$ 2,50/dia" (`perDayCents`), "último dia do mês" (`daysLeft = 1`), "chegou ao teto" (disponível zero). Vazio quando `perDayCents` é nulo e não há outro texto.
- **Já foi** (`text-sm` `muted-foreground` tabular, o valor de "já foi" em `foreground`/500): "já foi R$ 350,00 de R$ 400,00 · ▨ R$ 320,00 parcelas + R$ 30,00 novas". A amostra `▨` (12 × 8) é o rótulo direto da textura. Variantes (só parcelas, estorno, mês futuro) no §5.14.
- **Atenção por ritmo** (`attention` com `usedRatio < 0.8`): o "· acima do ritmo" da Etapa 04 sai da coluna do destaque (não cabe ao lado do "por dia") e vai para o fim do "já foi", com o valor do ritmo: "já foi R$ 410,00 de R$ 900,00 · acima do ritmo de hoje (R$ 348,39)", esse trecho em `foreground`/500 (`expectedCents`). Sem isso, um badge Atenção ao lado de "pode gastar R$ 490,00" não se explica.
- O cálculo de status, disponível, por dia e parcelas é do domínio (o ritmo só alerta a partir do dia 5 e com diferença ≥ 5% do teto). A web não recalcula: usa `remainingCents`, `perDayCents`, `committedCents`, `newSpentCents` e `daysLeft`.
- **Destino:** categoria → `/lancamentos?mes=<mes>&cat=<id>`; entidade → `/lancamentos?mes=<mes>&entidade=<id>`.
- **`aria-label`** completo, porque a barra é `aria-hidden`: o do §5.14, começando por "pode gastar" ("Compras: pode gastar R$ 50,00, cerca de R$ 2,50 por dia. Atenção. Já foi R$ 350,00 de R$ 400,00: R$ 320,00 em parcelas de compras antigas e R$ 30,00 em compras novas. Ritmo de hoje: R$ 154,84. Ver lançamentos").

#### Sem limite (Etapa 06)

Responde "onde gastei **fora** dos limites?". Fica **dentro do card Metas do mês, abaixo dos grupos** "Por categoria" e "Por entidade", com `id="sem-limite"` (destino do "ver todas" da home; ao chegar, o foco vai para o `<h3>`, `tabIndex=-1`).

- Fonte: `uncapped[]` de `budgets.status` (gasto do mês nas categorias de despesa **sem** teto, em ordem decrescente; transferências, Caixinha, pagamento de fatura e encargos ficam fora). A lista é **completa** aqui (a home mostra só as 3 maiores).
- **"Sem categoria" entra na lista** quando `uncategorizedCents > 0`, na posição do seu valor (a web intercala; é ordenação de exibição, não regra), com ponto `cat-neutral`, ícone `Tag`, link para `cat=sem`. Por quê: gasto sem categoria também é gasto sem limite, e escondê-lo faria "Sem limite" parecer menor do que é. É o mesmo tratamento de "Gasto por categoria" na home.
- Cabeçalho: `<h3>` "Sem limite" (o mesmo estilo dos outros grupos, `text-sm`/500 `muted-foreground`, 28 px) e, à direita, "R$ 1.525,00 em 5 categorias" (`text-sm` tabular; o valor em `foreground`/500). O total é a soma dos itens exibidos, incluindo "Sem categoria" (formatação, não regra).
- Cada item é um `<a>` de altura mínima 44 para `/lancamentos?mes=<mes>&cat=<id>`, grade `[ponto + ícone + nome 1fr] [valor 120]`: ponto 10 `cat-*` + ícone 16 `muted-foreground` + nome `text-sm`/500 `truncate` (com o prefixo do grupo no desktop, como nas metas) · valor `text-sm`/500 tabular à direita. Hover `bg-muted` `rounded-md`.
- **Sem barra**: as linhas de cima são barras contra um teto; uma barra aqui pareceria um teto que não existe. A ordem decrescente já compara.
- Vazio (todo gasto do mês caiu em categoria com teto): a seção mostra só "Nenhum gasto fora dos limites em outubro." (`text-sm` `muted-foreground`). Sem cor de sucesso.
- Mês futuro: só parcelas já lançadas em categoria sem teto (o contrato já filtra pelo mês). Sem nada → a seção some.
- Grupo "Por categoria" ganha, à direita do seu `<h3>`, **"livre R$ 1.000,00"** (`freeTotalCents`; rótulo `muted-foreground`, valor `foreground`/600 tabular; no mês fechado, "sobrou R$ 320,00"). Fica no grupo das categorias de propósito: o total não soma as entidades (o gasto delas já está dentro das categorias), e o lugar do número diz isso sem nota de rodapé.

### Caixinha

Card `lg:col-span-8`, abaixo das Metas. `<section aria-labelledby="caixinha-titulo">`.

- Título: o `name` da meta ("Caixinha"), `text-lg`/600, com o ícone `PiggyBank` 20 `muted-foreground` antes.
- **Saldo:** `text-2xl`/600 `tracking-tight` tabular, sem sinal. À direita, na mesma linha de base: "de R$ 8.000,00 · 17%" (`text-sm` `muted-foreground` tabular). O % é arredondado para baixo: 99,6% mostra "99%", nunca "100%" antes da hora.
- **Barra até a meta** (meter do §5.14, variante Caixinha): trilho `muted`, preenchimento `chart-income` (dinheiro que fica com o Yuri), altura 12, escala de 0 até `targetCents` (linear e honesta: os marcos iniciais ficam juntos à esquerda, e é verdade que estão perto).
  - **Marcos na barra:** cada marco é um corte vertical de 2 px na cor `card` atravessando a barra, a mesma "fresta" de superfície da skill `dataviz`, visível tanto no preenchimento quanto no trilho. O marco final (100%) coincide com o fim da barra e não leva corte.
  - **Rótulos dos marcos:** um número ordinal (`1`, `2`, `3`, `4`) em `text-xs`/500 tabular sob cada corte, centralizado nele. O último fica alinhado à direita no fim da barra. Atingido → `foreground`; próximo → `foreground`/600 com traço 2 × 8 sob o número; futuro → `muted-foreground`. **Colisão:** se dois marcos vizinhos estão a menos de **5% da meta** um do outro, o rótulo do segundo desce para uma segunda linha (+16 px). Isso independe da largura e é determinístico. Exemplo: marcos de 1.000, 1.800 e 2.200 numa meta de 8.000 → 12,5%, 22,5% e 27,5%; o 3 fica na mesma linha (5% exatos não colidem). Já marcos de 1.800 e 2.100 (22,5% e 26,25%) colidem, e o segundo rótulo desce.
  - O valor e o texto de cada marco ficam na **lista de marcos** logo abaixo, ligada à barra pelo mesmo número. Nomes completos não cabem na barra (com marcos próximos, eles se sobrepõem no celular), e a lista resolve isso sem truncar.
- **Próximo marco** (`text-md`), a partir de `progress.next`: "Faltam **R$ 450,00** para o marco 2: Internet também." O valor vai em 600 tabular; o rótulo do marco é texto puro. Se `next` for a própria meta (os marcos acabaram): "Faltam **R$ 2.300,00** para a meta."
- **Previsão** (`text-sm` `muted-foreground`), a partir de `monthlyAverageCents` e `etaMonth`: "Guardando R$ 225,00 por mês (média dos 3 últimos meses fechados), a meta completa chega em agosto de 2029."
  - O contrato só dá a previsão da **meta**. A do **próximo marco** ("o marco 2 chega em dezembro de 2026") é a mais útil no dia a dia e está no desenho, mas depende de o backend acrescentar `next.etaMonth` (pendência). Sem esse campo, mostre só a frase da meta; a web não calcula a previsão.
  - `etaMonth` igual ao mês corrente → "chega ainda este mês".
  - `etaMonth` nulo (média ≤ 0) → "Sem previsão: nada foi guardado nos últimos 3 meses." Sem cor de alerta: é informação.
  - Com `targetDate` e previsão depois do prazo → mais uma linha, em `warning` com o ícone `CircleAlert` 14: "No ritmo atual, a meta passa do prazo (junho de 2027)." Dentro do prazo → "Prazo: junho de 2027." em `muted-foreground`.
- **Lista de marcos** (`<ol>`; é uma sequência, então a numeração tem significado). Cada item mede 44 de altura e tem a grade `[ícone 16] [nº 16] [valor 104, tabular, à direita] [rótulo 1fr] [extra auto]`:
  - atingido: `CircleCheck` em `income`, rótulo em `foreground`. O leitor de tela ouve "atingido" num `sr-only`;
  - próximo: `CircleDot` em `primary`, valor e rótulo em 600, extra "faltam R$ 450,00" em `text-sm` tabular;
  - futuro: `Circle` em `muted-foreground`, rótulo em `muted-foreground`.
  - Os rótulos vêm do Claude e são texto puro com `break-words`. Rótulo longo quebra a linha; nunca é truncado.
  - Se a meta (`targetCents`) não estiver entre os marcos, ela entra como último item, com o rótulo "Meta completa"; na barra, é o fim do trilho.
- **Rodapé** (`text-xs` `muted-foreground`, divisor `border` acima):
  - "Saldo informado em 28/09, mais R$ 150,00 guardados depois." Se `flowsSinceSnapshotCents` for negativo: "…, menos R$ 100,00 resgatados depois."; se for zero: só "Saldo informado em 28/09.";
  - segunda linha: "O rendimento entra quando você informa um saldo novo." Isso explica por que o número pode diferir do app do banco;
  - **saldo antigo** (`snapshot.date` com mais de 35 dias): a primeira linha vira lembrete em `warning` com o ícone `CircleAlert` 14: "Saldo informado há 42 dias. Diga ao Claude quanto tem na Caixinha."
- **Meta completa** (`progress.reached`): a frase do próximo marco vira "Reserva completa." com `BadgeCheck` em `income`, e a previsão some. A barra fica cheia.

### Fase atual (coluna lateral)

Card `lg:col-span-4`, `id="fase-atual"`, `<section aria-labelledby>`.

- "Fase 1 de 3" `text-sm` `muted-foreground` (posição da fase `current` na lista) → título da fase `text-lg`/600 → `description` `text-sm` `whitespace-pre-line`.
- Depois, a **lista de fases** (`<ol>`, divisor `border` acima, 12 px). Cada item tem 36 de altura mínima, ícone 16 e título em `text-sm`:
  - `done`: `CircleCheck` em `income`, título `muted-foreground`, `sr-only` "concluída";
  - `current`: `CircleDot` em `primary`, título `foreground`/600, `aria-current="step"`;
  - `next`: `Circle` em `muted-foreground`, título `muted-foreground`, `sr-only` "a seguir".
- Sem fases → o card mostra só "O plano ainda não tem fases." (`text-sm` `muted-foreground`).

### Regras (coluna lateral)

Card `lg:col-span-4`, abaixo da Fase atual.

- `<ol>` com marcador numérico próprio: o número em `text-sm`/500 `muted-foreground` tabular, numa coluna de 20 px, e o texto em `text-sm` `foreground`, com 8 px entre itens. **Texto puro**: nada de markdown, link ou HTML. Se o Claude escrever `**`, ele aparece literalmente, e a skill `revisar-plano` deve orientar a escrever sem marcação.
- **Notas** (`notes`, se houver): `<h3>` "Notas" `text-sm`/500 `muted-foreground` + parágrafo `text-sm` `whitespace-pre-line`, depois de um divisor.
- Sem regras e sem notas → o card some.

### Histórico

Card `lg:col-span-12`. `<section aria-labelledby="historico-titulo">`.

- **Janela:** os últimos 6 meses até o mês corrente, sem passar do mês de `startedOn` do plano (antes do plano não há o que comparar). Mês mais recente em cima.
- **Tabela** (`<table>` com `<caption class="sr-only">`), linhas de 48, cabeçalho `text-xs`/500 `muted-foreground`, números `text-sm` tabular à direita:

| Coluna | Conteúdo |
|---|---|
| Mês | Nome do mês (`text-sm`/500), com "(em andamento)" `muted-foreground` no mês corrente. É **link** para `/plano?mes=AAAA-MM#metas`; ao navegar, o foco vai para o h2 "Metas do mês" e a página rola até ele. O mês aberto no seletor fica marcado com `aria-current="true"`, linha `bg-muted` e nome em 600 |
| Gastos | Magnitude sem sinal (§2.3) |
| Sobra | Com sinal: `+` em `income`, `−` em `foreground` |
| Guardado | Líquido na Caixinha com sinal: `+` em `income`, `−` (resgate) em `foreground`; zero → "R$ 0,00" `muted-foreground` |
| Pix no crédito | Ícone `Percent` 14 + valor em `interest`, seguidos de uma mini-barra 64 × 6 em `fill="var(--interest)"`, com a maior dos 6 meses = 100% (é a tendência que o Yuri quer ver cair). Zero → "R$ 0,00" `muted-foreground`, sem ícone nem barra. A coluna tem a largura fixa do maior valor + 72 |
| Atingidas | "6 de 8"; mês corrente → "—" (só se sabe no fechamento); mês sem metas → "—" |
| Estouradas | `CircleAlert` 14 + número em `danger` quando > 0; "0" `muted-foreground`; mês corrente → número "até agora" (o `<caption>` explica); sem metas → "—" |

- No desenho, "Ating." e "Est." estão abreviados só por falta de espaço no ASCII. Na tela, os cabeçalhos são "Atingidas" e "Estouradas" (cabem em 984 px).
- **Rodapé (`<tfoot>`):** "Total em 4 meses" com as somas de Gastos, Sobra, Guardado e Pix no crédito, em 600, com divisor `border` acima. As colunas de metas ficam vazias.
- **Só o mês corrente na janela** (o plano começou neste mês) → o card mostra só "O histórico aparece quando o primeiro mês do plano fechar." Sem tabela.
- Não há gráfico: com 6 linhas, a tabela com a mini-barra mostra a tendência sem um segundo eixo, e a Visão geral já tem o gráfico de 6 meses (skill `dataviz`: gráfico só quando compara ou mostra tendência que a tabela não mostra).

## Smartphone 390×844

Uma coluna, margem 16, gap 16. Ordem: cabeçalho → Metas do mês → Caixinha → Fase atual → Regras → Histórico.

```
┌────────────────────────────────────┐
│ ▣ YuFin                      ( ◯ ) │
├────────────────────────────────────┤
│ Plano                              │  h1 text-2xl/600
│ Sair do Pix no crédito             │  text-md/500
│ Parar de pagar contas com o        │  text-sm muted
│ cartão e juntar uma reserva na     │
│ Caixinha.                          │
│ Atualizado em 28/09                │
│ ( ◉ Fase 1 de 3: Estancar o c… )   │  pílula, link para #fase-atual
│                                    │
│ ┌────────────────────────────────┐ │
│ │ Metas do mês                   │ │
│ │ ( ‹ )   Out 2026   ( › )       │ │  seletor em linha própria
│ │ 1 estourou e 3 em atenção,     │ │  text-xl/600
│ │ de 7 metas                     │ │
│ │ Dia 12 de 31 · ┃ ritmo de hoje │ │  text-xs; o resto quebra
│ │ · lançamentos até 11/10        │ │
│ │ ▨ parcelas de compras antigas  │ │  2ª linha da legenda (06)
│ │                                │ │
│ │                                │ │
│ │ Por categoria livre R$ 1.000,00│ │  h3 · total das categorias
│ │ ● ▢ Delivery      (⊘ Estourou) │ │  linha 1: identidade · badge
│ │ passou do teto R$ 18,00        │ │  linha 2: destaque (danger)
│ │ ▓▓▓▓▓▓▓▓▓▓▓┃▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓ │ │  linha 3: barra, largura total
│ │ já foi R$ 268,00 de R$ 250,00  │ │  linha 4: apoio · já foi
│ │ ────────────────────────────── │ │
│ │ ● ▢ Compras        (▲ Atenção) │ │
│ │ pode gastar R$ 50,00           │ │  valor text-xl/600
│ │ ▨▨▨▨▨▨▨▨▨▨▨┃▨▨▨▨▨▨▨▨▨▨▨▨▨ ▓▓░░ │ │
│ │ ≈ R$ 2,50/dia                  │ │  justify-between + flex-wrap
│ │ já foi R$ 350,00 de R$ 400,00  │ │
│ │ ▨ R$ 320,00 parcelas + R$ 30,00│ │  linha 5 (só com parcelas)
│ │ novas                          │ │
│ │ ────────────────────────────── │ │
│ │ ● ▢ Mercado        (▲ Atenção) │ │
│ │ pode gastar R$ 490,00          │ │
│ │ ▓▓▓▓▓▓▓▓▓▓▓┃▓▓▓▓░░░░░░░░░░░░░░ │ │
│ │ ≈ R$ 24,50/dia                 │ │
│ │ já foi R$ 410,00 de R$ 900,00  │ │  não coube: desce inteiro, à esq.
│ │ …                              │ │
│ │ Por entidade                   │ │
│ │ ▢ Padaria Central  (▲ Atenção) │ │
│ │ …                              │ │
│ │ Sem limite  R$ 1.525,00 em 5   │ │  h3 · total (quebra)
│ │ ● ▢ Aluguel        R$ 1.200,00 │ │  cada linha é link (mín. 44)
│ │ ● ▢ Conta de luz     R$ 140,00 │ │
│ │ …                              │ │
│ └────────────────────────────────┘ │
│ ┌────────────────────────────────┐ │
│ │ ▢ Caixinha                     │ │
│ │ R$ 1.350,00                    │ │  text-2xl/600
│ │ de R$ 8.000,00 · 17%           │ │  linha própria no celular
│ │ ▓▓▓▓┊░░┊░┊░░░░░░░░░░░░░░░░░░░░ │ │
│ │     1  2 3                   4 │ │  "3" a 5% de "2": mesma linha
│ │ Faltam R$ 450,00 para o marco  │ │
│ │ 2: Internet também.            │ │
│ │ Guardando R$ 225,00 por mês …  │ │
│ │ ✓ 1  R$ 1.000,00  Conta de luz │ │  rótulo quebra sob o próprio início
│ │                   sai do Pix…  │ │
│ │ ◉ 2  R$ 1.800,00  Internet     │ │
│ │                   também       │ │
│ │               faltam R$ 450,00 │ │  "extra" desce para baixo do rótulo
│ │ …                              │ │
│ └────────────────────────────────┘ │
│ ┌────────────────────────────────┐ │
│ │ Fase atual                     │ │
│ │ …                              │ │
│ └────────────────────────────────┘ │
│ ┌────────────────────────────────┐ │
│ │ Regras                         │ │
│ │ 1. …                           │ │
│ └────────────────────────────────┘ │
│ ┌────────────────────────────────┐ │
│ │ Histórico                      │ │
│ │ Outubro · em andamento       › │ │  cada mês é um <a> (mín. 44)
│ │ Gastos             R$ 1.140,00 │ │  <dl>: rótulo · valor
│ │ Sobra               +R$ 860,00 │ │
│ │ Guardado            +R$ 150,00 │ │
│ │ % Pix no crédito      R$ 12,10 │ │  interest
│ │ ⊘ 1 estourou até agora         │ │
│ │ ────────────────────────────── │ │
│ │ Setembro                     › │ │
│ │ …                              │ │
│ │ ⊘ 2 estouraram · 6 de 8        │ │
│ │ atingidas                      │ │
│ └────────────────────────────────┘ │
├────────────────────────────────────┤
│  ▦      ☰        ▭        ◎        │  barra inferior: 4 abas
│ Visão   Lança-  Faturas   Plano    │  (rótulos inteiros no app;
│ geral   mentos                     │  aqui quebrados só por espaço)
└────────────────────────────────────┘
```

- **Linha de meta no celular** (`BudgetRow` layout `stacked`, o mesmo do card de cada limite na home, mas aqui dentro do card de metas com divisor `border` entre linhas, sem card por linha): um `<a>` (mín. 112) com identidade + badge; **destaque** à esquerda (rótulo `text-sm` `muted-foreground` + valor `text-xl`/600; um passo abaixo do `text-2xl` da home, porque aqui a frase-resumo é o primeiro número); barra de largura total (10 px); apoio ("≈ R$ 2,50/dia", `text-sm`/500) à esquerda e "já foi R$ 350,00 de R$ 400,00" à direita, com `flex-wrap` (se não couber, o "já foi" desce inteiro e fica à esquerda); com parcelas, a linha "▨ R$ 320,00 parcelas + R$ 30,00 novas" (`text-xs`). O badge nunca encolhe (`shrink-0`): o nome é que trunca.
- **Sem limite no celular:** `<h3>` e o total em `flex-wrap` (o total desce se não couber); itens de 44 com nome (sem o prefixo do grupo) e valor.
- **Pílula da fase** com `truncate` (largura máxima de 100%). O `aria-label` mantém o texto inteiro.
- **Caixinha:** "de R$ 8.000,00 · 17%" vai para uma linha própria. Na lista de marcos, o "extra" ("faltam R$ 450,00") desce para baixo do rótulo.
- **Histórico em cards:** um card só, com `divide-y`. Cada mês é um bloco-link (`/plano?mes=…#metas`) com chevron, um `<dl>` de 4 linhas (Gastos, Sobra, Guardado, Pix no crédito, nas mesmas cores da tabela) e uma linha de metas: "⊘ 2 estouraram · 6 de 8 atingidas" (`text-sm`). O "Total em N meses" fica num bloco final em 600. Sem mini-barra no celular: os blocos ficam um embaixo do outro, então a barra não compara nada.
- Nada de scroll horizontal em 320 px: os textos de valor usam `whitespace-nowrap` e os de rótulo quebram.

## Estados

| Estado | Quando | O que aparece |
|---|---|---|
| **Sem plano nenhum** | `plan` nulo **e** nenhuma meta **e** nenhuma meta de guardar | Só o h1 e o card de convite (abaixo). Sem seletor, sem cards vazios |
| **Sem plano, mas com metas ou Caixinha** | `plan` nulo, mas há metas ou meta de guardar | Cabeçalho sem título, resumo e pílula. Metas e Caixinha normais. Na coluna lateral, um card "Plano" com o convite curto: "Peça ao Claude: monte meu plano" + botão Copiar |
| **Sem metas no mês** | `items` vazio para `?mes` | No card de metas, abaixo do seletor: "Nenhuma meta para outubro." e, em `text-sm` `muted-foreground`: "Peça ao Claude, por exemplo: “mercado no máximo R$ 900 por mês”." Se existir mês com metas depois, link "Ir para dezembro de 2026" |
| **Sem meta de guardar** | `savings-goals` vazio | No card Caixinha: "Nenhuma meta de guardar ainda." + "Peça ao Claude, por exemplo: “quero juntar R$ 8 mil na Caixinha”." |
| **Caixinha sem saldo informado** | meta existe, `progress.snapshot = null` (o `balanceCents` seria só a soma dos fluxos, sem o que já estava lá) | Título, "Meta: R$ 8.000,00" (`text-md`/500), a lista de marcos (todos `Circle`) e o bloco de convite: "Diga ao Claude quanto tem na Caixinha." + exemplo em bloco `bg-muted`: “minha Caixinha tem R$ 1.234,56”. **Sem barra e sem saldo** (nunca "R$ 0,00" no lugar de "não sei", §5.7) |
| **Carregando** | primeira carga | Estrutura com títulos e "…" nos números. A lista de metas reserva 4 linhas de 60 em `muted` estático; a Caixinha reserva 140; o histórico, 5 linhas (§5.13). O seletor de mês já aparece |
| **Troca de mês** | `?mes` mudou | Metas antigas visíveis com `aria-busy` até as novas chegarem (`placeholderData: keepPreviousData`). Os outros cards não recarregam |
| **Erro de seção** | uma query falhou | Só aquele card troca o conteúdo por aviso de erro + "Tentar de novo" (§5.13). O plano falhar não derruba as metas, e vice-versa |
| **Alerta (atenção/estourou)** | `attention`/`over` | Frase-resumo com a contagem, linhas no topo do grupo, badge com palavra e ícone, preenchimento `meter-attention`/`meter-over`. **Nenhum aviso em caixa, nenhum banner vermelho**: o estouro é informação para ajustar, não sirene |
| **Tudo no ritmo** | sem `attention`/`over` | "Todas as 8 metas no ritmo" com `CircleCheck` em `income`. Nada de "parabéns" |
| **Mês fechado** (06) | `month` < mês de `today` | Destaque "sobraram R$ X" / "passou do teto R$ X"; sem "por dia" e sem marca do ritmo; o grupo de categorias mostra "sobrou R$ X". "Sem limite" continua (o que foi gasto fora dos limites naquele mês) |
| **Mês futuro** (06) | `month` > mês de `today` | Destaque "pode gastar R$ X" = teto − parcelas já lançadas; barra toda listrada (ou sem barra, sem nada lançado); "já foi" vira "▨ R$ 170,00 em parcelas já lançadas de R$ 400,00"; sem por dia e sem ritmo |
| **Último dia do mês** (06) | `daysLeft = 1` | Apoio "último dia do mês" no lugar de "≈ R$ X/dia" |
| **Sem gasto fora dos limites** (06) | `uncapped` vazio | Seção "Sem limite" com "Nenhum gasto fora dos limites em outubro." (mês futuro: a seção some) |
| **Dados atrasados** | lançamento mais recente ≥ 3 dias antes de hoje | Lembrete em `warning` na legenda (acima) |
| **Saldo da Caixinha antigo** | `snapshot.date` > 35 dias | Lembrete em `warning` no rodapé da Caixinha (acima) |
| **Nada importado** | razão vazio | A tela funciona igual: metas com gasto R$ 0,00 e "No ritmo". Não repete o card "Nada importado ainda" (a Visão geral cuida disso) |

**Card de convite (sem plano nenhum)**, mesmo desenho do §5.11, largura máxima de 560:

```
┌───────────────────────────────────────────────────────┐
│ Nenhum plano ainda                                    │  text-xl/600
│                                                       │
│ Peça ao Claude:                                       │  text-base
│ ┌─────────────────────────────────────────┐ ┌───────┐ │
│ │ monte meu plano                         │ │Copiar │ │  bloco bg-muted + Copiar (§5.12)
│ └─────────────────────────────────────────┘ └───────┘ │
│                                                       │
│ Ele olha seus gastos e propõe metas por categoria, a  │  text-sm muted-foreground
│ meta da Caixinha com os marcos e as regras. Para      │
│ mudar depois, é só conversar.                         │
└───────────────────────────────────────────────────────┘
```

O texto copiado é exatamente `monte meu plano`.

## Interações

| Ação | Resultado |
|---|---|
| ‹ / › do seletor | Troca `?mes` (`replace: false`). Só o card de metas recarrega; o foco fica no botão |
| Clique numa meta | `/lancamentos?mes=…&cat=<id>` ou `&entidade=<id>` |
| Clique numa categoria de "Sem limite" (06) | `/lancamentos?mes=…&cat=<id>` |
| Chegar por `/plano?mes=…#sem-limite` (06, "ver todas" da home) | Rola até a seção "Sem limite" e o foco vai para o `<h3>` dela |
| Clique na pílula da fase | Leva o foco para `#fase-atual` (rola no celular) |
| Clique num mês do histórico | `/plano?mes=AAAA-MM#metas`; o foco vai para o h2 "Metas do mês" |
| Copiar (sem plano) | Copia "monte meu plano"; "Copiado" por 2 s (§5.12) |
| Navegar para "Plano" pelo menu | Preserva o `?mes` atual (como Visão geral ↔ Lançamentos) |

Não há botão de edição em lugar nenhum. A tela também não oferece "Desfazer": quem desfaz é o Claude, pelo chat.

## Acessibilidade

- O status de cada meta é sempre **palavra + ícone** (badge) e é repetido no `aria-label` da linha. A barra é `aria-hidden`. Daltonismo: as três cores de preenchimento foram validadas para CVD (§2.5), e mesmo assim nunca são o único sinal.
- O ritmo é marca + legenda em texto + número no `aria-label`. A marca tem anel `card` de 2 px, então aparece sobre qualquer preenchimento.
- Fases: `aria-current="step"` na atual. Marcos: estado em `sr-only`.
- Texto do plano (título, resumo, regras, fases, notas, rótulos de marco) é **texto puro** do Claude: renderizado como filho JSX, nunca `dangerouslySetInnerHTML`.
- Alvos ≥ 44: linhas de meta (≥ 60), meses do histórico (44), pílula da fase (44 por padding), botões do seletor (44).

## Critérios de revisão (fechamento)

- [ ] **1280×800:** frase-resumo e as 4 primeiras metas visíveis sem rolar; Fase atual inteira na coluna lateral; histórico em tabela; nenhum scroll horizontal.
- [ ] **390×844:** frase-resumo visível sem rolar; blocos empilhados na ordem Metas → Caixinha → Fase → Regras → Histórico; histórico em cards; o fim da página não fica sob a barra inferior.
- [ ] Ordem das metas: estouradas, atenção e depois ok, em cada grupo; categorias e entidades separadas.
- [ ] Etapa 06: em cada linha, "pode gastar" é o maior texto (`text-lg`/600 no desktop, `text-xl`/600 no celular), com "≈ R$ X/dia" só no mês corrente com disponível > 0; "já foi" separa parcelas e compras novas com a amostra listrada; "livre R$ X" no `<h3>` de categorias bate com a soma dos disponíveis positivos das categorias (entidades fora).
- [ ] Segmento de parcelas distinguível em escala de cinza nos dois temas (listras 45° + fresta); legenda "▨ parcelas de compras antigas" só quando há parcelas; nenhum `style` inline nem violação de CSP (pattern e clipPath por atributo).
- [ ] "Sem limite": lista completa em ordem decrescente, cada item abre Lançamentos filtrado; `#sem-limite` vindo da home rola e foca o título; vazio com a frase neutra.
- [ ] Status sempre com palavra + ícone; preenchimentos `meter-ok/attention/over` trocam sozinhos no escuro; nenhuma despesa comum em vermelho.
- [ ] Marca do ritmo só no mês corrente; a posição bate com `dia/dias` do teto (conferir no dia 1 e no último dia).
- [ ] Caixinha: marcos próximos não se sobrepõem em 390 px; lista de marcos com números iguais aos da barra; "sem saldo informado" não mostra R$ 0,00.
- [ ] Custo do Pix no crédito em magenta **com** ícone `%`; zero em `muted-foreground`.
- [ ] Texto do plano com `<b>`, `**` ou `<script>` (dado fictício de teste) aparece literal, sem virar marcação.
- [ ] Estados: sem plano (card de convite + Copiar), sem metas no mês, Caixinha sem saldo, erro de seção isolado.
- [ ] Claro e escuro; sem erro de console nem de CSP; nenhuma classe crua.
