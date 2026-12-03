# Lançamentos

Etapa 03 · Rota `/lancamentos` · Tokens e componentes: [design-system](../design-system.md) · Moldura: [shell](shell.md)

## Objetivo

Ver, procurar e corrigir cada lançamento da conta e do cartão. É a tela de trabalho do desktop: o Yuri confere o que o Claude importou e organizou, e troca uma categoria com dois cliques, sabendo que pode desfazer.

**Pergunta principal:** "O que exatamente entrou e saiu, e está bem classificado?"

| Marco | Coluna "Categoria" | Filtro de categoria |
|---|---|---|
| **A** | Vira coluna **"Tipo"**: rótulo do tipo (sem chip) | Não existe |
| **B** | **Chip de categoria** (troca + Desfazer); tipos não `regular` continuam com o rótulo | Existe, com "Sem categoria" |

## Parâmetros da URL

| Param | Valores | Efeito |
|---|---|---|
| `mes` | `AAAA-MM` | Período `from`/`to` do mês (padrão: regra do [shell](shell.md#mês-na-url)) |
| `fatura` | id | Lançamentos da fatura (`invoiceId`). **Substitui o mês**: o seletor de mês dá lugar a um chip "Fatura de outubro ×" |
| `q` | texto | Busca na descrição (sem acento/caixa), debounce 300 ms, `replace: true` |
| `conta` | id | Uma conta ou cartão |
| `tipo` | `regular` · `transfer` · `debt_movement` | Natureza do lançamento |
| `cat` (B) | id · `sem` | Categoria de 1º ou 2º nível; `sem` = sem categoria (filtros `categoryId`/`uncategorized` de `transactions.list`) |
| `entidade` (B) | id | Lançamentos de uma entidade (`merchantId`). Aparece como pílula removível "Uber ×" na barra de filtros (desktop e celular) |
| `periodo` (B) | `tudo` | Ignora o mês: o seletor de mês dá lugar à pílula "Todos os meses ×" (o × volta ao mês padrão). Usado pelos links de [Entidades](entidades.md) em "Todo o período" |

Valores inválidos são ignorados (sem erro). Qualquer filtro ativo mostra "Limpar filtros", que remove tudo menos `mes`.

## Desktop 1280×800

```
┌──────────────────────────────────────────────────────────────────────────────────────────────┐
│ Lançamentos                                                    ( ‹ )  Setembro de 2026  ( › )│
│                                                                                              │
│ ┌ ⌕ Buscar descrição ──────────┐ ┌ Todas as contas ⌄┐ ┌ Todos os tipos ⌄┐ ┌ Todas as categ. ⌄┐ │
│ └──────────────────────────────┘ └──────────────────┘ └─────────────────┘ └──────────────────┘ │
│                                                                              Limpar filtros  │
│ ┌──────────────────────────────────────────────────────────────────────────────────────────┐ │
│ │ Data   Descrição                                      Categoria                   Valor  │ │  thead sticky
│ ├──────────────────────────────────────────────────────────────────────────────────────────┤ │
│ │ 30/09  Supermercado Dia                               ( ● ▢ Mercado ⌄ )      −R$ 89,90  │ │
│ │        Cartão · fatura de outubro                                                        │ │
│ │        Netflix                                        ( ● ▢ Assinaturas ⌄ )  −R$ 55,90  │ │  mesmo dia: data omitida
│ │        Cartão · fatura de outubro                                                        │ │
│ ├──────────────────────────────────────────────────────────────────────────────────────────┤ │
│ │ 29/09  Loja X - Parcela 3/10  [3/10]                  ( ▢ Categorizar )      −R$ 120,00  │ │
│ │        Cartão · fatura de outubro                                                        │ │
│ │        Transferência enviada pelo Pix - Fulano        ( ● ▢ Pix p/ pessoas ⌄)−R$ 300,00  │ │
│ │        Conta                                                                             │ │
│ │        IOF de "Steam"                                 ( % Juros e encargos ⌄)  −R$ 2,10  │ │  valor em interest
│ │        Cartão · fatura de outubro                                                        │ │
│ ├──────────────────────────────────────────────────────────────────────────────────────────┤ │
│ │ 08/09  Pagamento de fatura                            ⇄ Transferência          R$ 3.456,78│ │  muted, sem sinal
│ │        Conta                                                                             │ │
│ │        Pix no Crédito                                 ⇄ Transferência            R$ 520,00│ │
│ │        Cartão · fatura de outubro                                                        │ │
│ │        Parcelamento de Fatura                         ≋ Movimento de dívida    R$ 900,00 │ │
│ │        Cartão · fatura de outubro                                                        │ │
│ │        Salário                                        ( ● ▢ Salário ⌄ )    +R$ 6.500,00 │ │  income
│ │        Conta                                                                             │ │
│ └──────────────────────────────────────────────────────────────────────────────────────────┘ │
│                                  [ Mostrar mais ]                                            │
└──────────────────────────────────────────────────────────────────────────────────────────────┘
```

### Barra de filtros

- Uma linha, gap 12, altura 44 em tudo. Busca: `<input type="search">` 320 px, ícone `Search` 16 à esquerda, botão limpar (×, 44) quando há texto, `aria-label="Buscar na descrição"`.
- Conta, Tipo e Categoria: **`<select>` nativo** estilizado (borda `input`, `rounded-md`, `bg-card`, `text-base`, chevron próprio via `appearance: none` + SVG de fundo em arquivo CSS). Cada um com `<label class="sr-only">`.
  - Conta: "Todas as contas" + nome de cada conta (`accounts.list`).
  - Tipo: "Todos os tipos", "Gastos e entradas" (`regular`), "Transferências", "Movimento de dívida".
  - Categoria (B): "Todas as categorias", "Sem categoria", depois `<optgroup label="Moradia">` com as filhas. Selecionar um pai filtra pelo grupo inteiro.
- Select com valor diferente do padrão: borda `primary` + texto 500 (além do texto do valor, que já diz o estado).
- "Limpar filtros" (`text-sm`/500 `primary`, alvo 44) à direita, só com filtro ativo.
- Com `?fatura=`: um chip "Fatura de outubro ×" (pílula `bg-muted`, 32 de altura visual, alvo 44) no lugar do seletor de mês; o × volta para o mês da fatura (`mes` = mês do `periodEnd`).

### Tabela

- `<table>` dentro de um card (padding 0, `overflow: clip` para os cantos). Cabeçalho `text-xs`/500 `muted-foreground`, 40 alto, `position: sticky; top: 0`, fundo `card`, borda inferior 1 px `border`.
- Colunas: **Data** 72 px · **Descrição** flexível · **Categoria** (B) / **Tipo** (A) 240 px · **Valor** 140 px alinhada à direita. Padding de célula 12 × 16.
- Linha mínima 56 px, divisor 1 px `border` entre linhas. **Sem hover de linha**: a linha não é clicável; os alvos são o chip e o link da fatura.
- **Data** `dd/mm` `text-sm`/500 tabular, só na **primeira linha de cada dia**; nas demais, a data vai em `sr-only`. Divisor entre dias igual ao de linhas (não criar faixas).
- **Descrição** (B): linha 1 = **apelido da entidade** (`merchant.displayName`; sem entidade, a descrição do extrato), `text-md`/500 `truncate`, `title` = descrição original; o texto vem do extrato ou do Claude e é **dado não confiável**: renderizar só como texto (nunca HTML, nunca link automático). Parcela: badge `3/10` (§5.9) depois do texto. Linha 2 `text-xs` `muted-foreground`: a descrição original (só quando difere do apelido, `truncate`), depois o nome curto da conta ("Conta" / "Cartão") e, no cartão, " · " + link "fatura de outubro" → `/faturas/$invoiceId`. **O separador " · " entre a descrição original e a conta fica fora do trecho truncado** (`shrink-0`), senão some junto com o texto cortado e a linha vira "…12.345.…Conta" (revisão do Marco B).
- **Valor** `text-md`/500 tabular, alinhado à direita, regras de §2.3:

| Lançamento | Exemplo | Cor |
|---|---|---|
| `regular` negativo (gasto, compra no cartão) | `−R$ 89,90` | `foreground` |
| `regular` positivo (salário, estorno, Pix recebido) | `+R$ 6.500,00` | `income` |
| `regular` com categoria `encargos.*` (B) | `−R$ 2,10` | `interest` (o chip mostra `%`) |
| `transfer` | `R$ 3.456,78` | `muted-foreground`, sem sinal |
| `debt_movement` | `R$ 900,00` | `muted-foreground`, sem sinal |

- **Coluna Tipo (Marco A):** `regular` negativo → "Gasto"; `regular` positivo → "Entrada" (`text-sm` `muted-foreground`, sem ícone); `transfer` → badge **Transferência** (`ArrowLeftRight`); `debt_movement` → badge **Movimento de dívida** (`Layers`). " · sem par" só quando o par **era esperado e falta**: `transferId` nulo **e** `lineClass = invoice_payment`. Pix no crédito (`pix_credit` / `pix_credit_deposit`), limite convertido e aplicação nunca são pareados por regra (valores divergem; ver skill `importacao-nubank`), então não levam o sufixo: com os dados reais ele aparecia em 103 de 111 transferências e virava ruído.
- **Coluna Categoria (Marco B):** `regular` → chip de categoria (§5.8). `transfer` e `debt_movement` → os mesmos badges do Marco A (sem chip: não se categoriza transferência). Categoria `encargos.*` → chip com ícone `Percent` em `interest` no lugar do ponto.
- Paginação: 50 por página (`limit` padrão). Ao final, botão neutro "Mostrar mais" (largura auto, centralizado, 44). Carregando → "Carregando…" com `aria-busy`. Acabou → texto `text-sm` `muted-foreground` "Fim dos lançamentos de setembro." Sem rolagem infinita automática (o Yuri controla).
- Foco ao carregar mais: permanece no botão (que reaparece no novo fim) e as linhas novas são anunciadas por `role="status"` sr-only ("Mais 50 lançamentos").

## Smartphone 390×844

```
┌────────────────────────────────────┐
│ ▣ YuFin                      ( ◯ ) │
├────────────────────────────────────┤
│ Lançamentos                        │
│ ( ‹ )    Set 2026    ( › )         │
│ ┌ ⌕ Buscar ─────────────┐ ┌──────┐ │
│ └───────────────────────┘ │⚙ 2   │ │  botão "Filtros" com contagem
│                           └──────┘ │
│ ( Cartão × ) ( Mercado × )         │  filtros ativos, removíveis
│                                    │
│ Ter, 30 de set                     │  text-sm/600 muted, sticky (top: 56 + safe area)
│ ┌────────────────────────────────┐ │
│ │ Supermercado Dia   −R$ 89,90   │ │  linha 1: descrição (truncate) · valor
│ │ ( ● Mercado ⌄ ) · Cartão       │ │  linha 2: chip/rótulo · conta
│ ├────────────────────────────────┤ │
│ │ Netflix            −R$ 55,90   │ │
│ │ ( ● Assinaturas ⌄ ) · Cartão   │ │
│ └────────────────────────────────┘ │
│ Seg, 29 de set                     │
│ ┌────────────────────────────────┐ │
│ │ Loja X - Parc… [3/10] −R$ 120,00│ │
│ │ ( ▢ Categorizar ) · Cartão     │ │
│ ├────────────────────────────────┤ │
│ │ Pagamento de fatura R$ 3.456,78│ │  muted, sem sinal
│ │ ⇄ Transferência · Conta        │ │
│ └────────────────────────────────┘ │
│        [ Mostrar mais ]            │
├────────────────────────────────────┤
│  ▦ Visão geral  ☰ Lançam.  ▭ Faturas│
└────────────────────────────────────┘
```

- **Cards por dia**: cabeçalho do dia fora do card ("Ter, 30 de set": `Intl` `weekday: 'short', day: 'numeric', month: 'short'`, primeira letra maiúscula, sem pontos); um card por dia com as linhas separadas por divisor.
- Linha: padding 12 × 16, mínimo 72 px. Linha 1: descrição `text-md`/500 `truncate` + valor `text-md`/500 tabular à direita (`whitespace-nowrap`, nunca quebra). Linha 2: chip (ou badge de tipo) + " · Cartão"/" · Conta" em `text-xs` `muted-foreground`. Parcela: badge depois da descrição.
- No celular, o link "fatura de outubro" sai da linha (espaço); a fatura fica acessível pela tela Faturas.
- **Filtros**: busca ocupa a largura menos o botão "Filtros" (ícone `SlidersHorizontal` + contagem de filtros ativos, 44×44, `aria-label="Filtros, 2 ativos"`). O botão abre um `popover` como folha inferior (mesmo padrão do popover de categoria) com os três `<select>` empilhados (rótulos visíveis) e o botão primário "Pronto". Cada mudança já atualiza a URL; "Pronto" só fecha.
- Filtros ativos aparecem abaixo da busca como pílulas removíveis ("Cartão ×"), cada uma com alvo 44 e `aria-label="Remover filtro Cartão"`.
- O popover de categoria abre como folha inferior (§5.8).

## Trocar categoria (Marco B)

1. Clique no chip → popover de categoria (§5.8), foco na busca.
2. Escolher → `POST /api/transactions/categorize` (contrato do B2) só com esse lançamento, `remember` conforme a caixa "Lembrar para os parecidos" (**marcada por padrão**, pedido do Yuri: lembrar vira a categoria da entidade; sem entidade, uma regra `equals` pela descrição), sem dryRun. Atualização otimista do chip.
3. Toast (§5.10): "Categoria trocada para **Mercado**." + **Desfazer**. Com "Lembrar para os parecidos" marcado e a regra afetando outros lançamentos: "Mercado aplicada a 12 lançamentos; regra criada." + **Desfazer** (desfaz a operação inteira, regra inclusive).
4. Invalida `reports.*` (Visão geral) e a lista atual.
5. Com `cat=sem` ativo, a linha categorizada **sai da lista** ao recarregar: o foco vai para o chip da linha seguinte (ou para o h1, se a lista esvaziar). A lista encolhendo é o progresso.
6. Erro → chip volta ao valor anterior; toast de erro "Não deu para trocar a categoria. Tente de novo." com "Tentar de novo".

Categoria escolhida à mão vira `category_source = manual` e **nunca** é sobrescrita por regra (regra de negócio): não é preciso avisar isso na UI.

## Estados

| Estado | O que aparece |
|---|---|
| **Vazio** (nada importado) | h1 + card "Nada importado ainda" (§5.11). Sem filtros, sem seletor de mês |
| **Carregando** | Filtros já interativos; 6 linhas de altura reservada em `muted` estático dentro do card; `aria-busy` |
| **Sem resultado** | Dentro do card: "Nenhum lançamento com esses filtros em setembro." + "Limpar filtros". Sem filtros (mês vazio): "Nenhum lançamento em setembro de 2026." + link para o último mês com dados |
| **Erro** | Aviso de erro no lugar da tabela + "Tentar de novo"; filtros continuam |
| **Trocando de filtro/mês** | Linhas anteriores ficam visíveis com `aria-busy` até chegar a nova página (`keepPreviousData`); sem piscar |

## Critérios de revisão (fechamento)

- [ ] 1280×800: tabela com 4 colunas, valores alinhados à direita e tabulares, cabeçalho fixo ao rolar, sem scroll horizontal.
- [ ] 390×844: cards por dia, valor nunca quebra nem é cortado, chip com alvo 44.
- [ ] Transferência sem sinal, em `muted-foreground`, com ⇄ e a palavra; pagamento de fatura e Pix no crédito aparecem assim.
- [ ] Parcela mostra `3/10`.
- [ ] Filtros refletem e restauram a URL (recarregar a página mantém o estado; Voltar desfaz o último filtro de select).
- [ ] Trocar categoria → toast com Desfazer → desfazer volta o chip e o total da Visão geral.
- [ ] Descrição com `<b>`, `javascript:` ou texto longo aparece literal e truncada, sem quebrar o layout.
- [ ] Teclado: Tab percorre busca → selects → chips → "Mostrar mais"; popover de categoria operável só com teclado.
- [ ] Claro e escuro; sem erro de console nem de CSP.
