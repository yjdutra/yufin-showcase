# Faturas

Etapa 03 · Rotas `/faturas` e `/faturas/$invoiceId` · Tokens e componentes: [design-system](../design-system.md) · Moldura: [shell](shell.md)

## Objetivo

Responder **"como está a fatura?"**: quanto é, o que compõe o total, se já foi paga e o que entrou nela. O Yuri olha a fatura fechada antes de pagar e confere a aberta durante o mês.

**Pergunta principal:** "Quanto é esta fatura e ela já está paga?" → total grande + status com palavra e ícone + linha de pagamento.

Igual nos dois marcos; no Marco B a lista de lançamentos ganha o chip de categoria.

## Dados

| Bloco | Endpoint | Campos |
|---|---|---|
| Lista | `invoices.list` (cartão principal; com mais de um cartão, `<select>` de cartão no topo da lista) | `dueDate`, `periodStart`, `periodEnd`, `status`, `totalCents`, `paidCents` |
| Detalhe | `invoices.get` | + `composition`, `transactionCount`, `previousId`, `nextId`, `lastImportedAt` |
| Lançamentos | `transactions.list?invoiceId=` | como em [Lançamentos](lancamentos.md) |

**Nome da fatura:** mês do **vencimento**, como no app do Nubank: vencimento 08/10 → "Fatura de outubro" (compras de 01/09 a 30/09). Com ano quando não é o corrente: "Fatura de dezembro de 2025".

**Status** (derivado no backend) + um derivado na UI, sempre com badge de palavra e ícone (§5.9):

| Status | Condição | Badge |
|---|---|---|
| Futura | `future` | `CalendarClock` · muted |
| Aberta | `open` | `CircleDot` · neutro |
| Fechada | `closed` e vencimento ≥ hoje | `LockKeyhole` · `warning` |
| Vencida | `closed` e vencimento < hoje (UI) | `CircleAlert` · `danger` |
| Paga | `paid` | `CircleCheck` · ícone `income` |

**Fatura padrão** (`/faturas` sem id → `redirect` com `replace` para `/faturas/$id`): a `closed` não paga de vencimento mais antigo; senão a `open`; senão a de vencimento mais recente.

## Desktop 1280×800

Dois painéis: lista 300 px + detalhe (≈ 664 px), gap 20.

```
┌──────────────────────────────────────────────────────────────────────────────────────────────┐
│ Faturas                                                                                      │
│                                                                                              │
│ ┌──────────────────────────────┐ ┌─────────────────────────────────────────────────────────┐ │
│ │ 2026                         │ │ ( ‹ )  Fatura de outubro  ( › )          [▣ Fechada]    │ │
│ │ ┌──────────────────────────┐ │ │ Compras de 01/09 a 30/09 · vence 08/10/2026             │ │
│ │ │ Dezembro      R$ 480,00  │ │ │                                                         │ │
│ │ │ [◷ Futura]  vence 08/12  │ │ │ R$ 3.456,78                                             │ │  text-3xl
│ │ └──────────────────────────┘ │ │ Nenhum pagamento importado ainda.                       │ │
│ │ ┌──────────────────────────┐ │ │                                                         │ │
│ │ │ Novembro    R$ 1.210,55  │ │ │ Composição                                              │ │
│ │ │ [◉ Aberta]  vence 08/11  │ │ │ Compras e parcelas                        R$ 2.800,00   │ │
│ │ └──────────────────────────┘ │ │ ⇄ Pix no crédito                            R$ 520,00   │ │
│ │ ┃┌─────────────────────────┐ │ │   Vai para a conta; o gasto é o Pix enviado.            │ │
│ │ ┃│ Outubro     R$ 3.456,78 │ │ │ % Encargos (juros, IOF, multa)               R$ 36,78   │ │  interest
│ │ ┃│ [▣ Fechada] vence 08/10 │ │ │ ≋ Movimento de dívida                       R$ 900,00   │ │
│ │ ┃└─────────────────────────┘ │ │ Estornos e créditos                        −R$ 800,00   │ │
│ │ ┌──────────────────────────┐ │ │ ─────────────────────────────────────────────────────── │ │
│ │ │ Setembro    R$ 2.987,10  │ │ │ Total                                     R$ 3.456,78   │ │  600
│ │ │ [✓ Paga]    vence 08/09  │ │ │                                                         │ │
│ │ └──────────────────────────┘ │ │ Lançamentos (42)                  Ver em Lançamentos →  │ │
│ │ …                            │ │ ┌─────────────────────────────────────────────────────┐ │ │
│ │                              │ │ │ 30/09 Supermercado Dia  ( ● Mercado ⌄ )  −R$ 89,90  │ │ │
│ │                              │ │ │ 29/09 Loja X [3/10]     ( ▢ Categorizar ) −R$ 120,00│ │ │
│ │                              │ │ │ …                                                   │ │ │
│ │                              │ │ └─────────────────────────────────────────────────────┘ │ │
│ └──────────────────────────────┘ └─────────────────────────────────────────────────────────┘ │
└──────────────────────────────────────────────────────────────────────────────────────────────┘
```

### Lista (painel esquerdo)

- Card com `position: sticky; top: 28px` e `max-height: calc(100dvh - 56px)` com rolagem própria (as faturas ficam à vista enquanto o detalhe rola).
- Ordem: vencimento decrescente (futuras no topo). Cabeçalho de ano (`text-xs`/500 `muted-foreground`) quando a lista cruza anos.
- Item = `<Link>` para `/faturas/$id`, padding 12, mínimo 64 px, `rounded-md`, 4 px entre itens:
  - linha 1: mês (`text-md`/500) · total à direita (`text-md`/600 tabular);
  - linha 2: badge de status · "vence 08/10" (`text-xs` `muted-foreground`) à direita.
  - hover `bg-muted`; **selecionado**: `aria-current="page"`, `bg-muted`, barra 3 px `primary` à esquerda (`inset` sem alterar a largura), mês em 600.
- Abrir uma fatura não mexe na rolagem da lista; o item selecionado entra em vista (`scrollIntoView({ block: 'nearest' })`) só na primeira carga.

### Detalhe (painel direito)

Card, padding 24. De cima para baixo:

1. **Cabeçalho:** botões ‹ › (fantasma 44, `aria-label="Fatura anterior: setembro"` / "Próxima fatura: novembro"; ‹ = `previousId` = vencimento anterior), título `h2` "Fatura de outubro" `text-xl`/600 entre eles, badge de status à direita. Sem vizinha → botão `aria-disabled`. Linha de apoio `text-sm` `muted-foreground`: "Compras de 01/09 a 30/09 · vence 08/10/2026".
2. **Total:** `text-3xl`/600 tabular, magnitude sem sinal (`totalCents`).
3. **Linha de pagamento** (`text-sm`), conforme a tabela abaixo.
4. **Composição** (`<dl>` em linhas de 36 px, rótulo à esquerda, valor tabular à direita; título `text-md`/600).
5. **Lançamentos** (título `text-md`/600 com a contagem + link "Ver em Lançamentos →" para `/lancamentos?fatura=<id>`).
6. Rodapé `text-xs` `muted-foreground`: "Importada em 30/09, 14:32" (`lastImportedAt`).

#### Pago × total (tolerância de 10 centavos)

`restante = totalCents − paidCents`. O backend já marca `paid` quando `restante ≤ 10`.

| Situação | Texto (`text-sm`) | Extra |
|---|---|---|
| `paid`, `restante = 0` | "Paga: R$ 3.456,78." | — |
| `paid`, `0 < \|restante\| ≤ 10` (para menos **ou para mais**) | "Paga: R$ 3.456,72 de R$ 3.456,78." | Linha `text-xs` `muted-foreground`: "Diferença de R$ 0,06, dentro da tolerância de arredondamento." (a diferença em magnitude, sem sinal). Nas faturas reais as 3 quitadas pagam 5–7 centavos **a mais**: é arredondamento, não crédito |
| `paid`, `restante < −10` | "Paga: R$ 3.500,00, R$ 43,22 a mais." | `text-xs`: "O excedente vira crédito na próxima fatura." |
| `closed`, `paidCents = 0` | "Nenhum pagamento importado ainda." | Vencida: "Venceu em 08/10. Nenhum pagamento importado ainda." (o pagamento pode existir e só não ter sido importado; nada de alarme) |
| `closed`, parcial | "Pago R$ 500,00 de R$ 3.456,78 · faltam **R$ 2.956,78**." | Barra de progresso: `<svg>` 8 px, trilho `muted`, preenchimento `primary`, `rounded-full`, `role="img"` com `aria-label="14% pago"` |
| `open` | "Fecha em 31/10. O total ainda pode mudar." (data = `periodEnd`) | — |
| `future` | "Parcelas já lançadas. Novas compras entram de 01/11 a 30/11." | — |

O pagamento é **transferência** (conta → cartão): não aparece na composição nem como gasto. Ele aparece na lista de lançamentos da fatura **em que o Nubank o lançou** (a seguinte à que ele paga) como "Pagamento recebido" com ⇄. Para não contradizer o cabeçalho ("Nenhum pagamento importado ainda" na fatura de outubro com um "Pagamento recebido" na lista), a perna do cartão com `lineClass = invoice_payment` mostra, no lugar do rótulo de tipo, "⇄ Pagou a fatura de setembro" (link para ela). A fatura paga é a que tem `periodEnd < data ≤ dueDate + 3` (mesma janela do backend); sem correspondente, fica só "⇄ Transferência".

#### Composição

Linhas **só quando ≠ 0**, exceto "Compras e parcelas" (sempre). Σ das linhas = Total (o contrato garante); se não bater, a UI mostra mesmo assim e loga no console (é bug de backend, não algo para o Yuri resolver).

| Linha | Campo | Ícone | Valor | Nota (`text-xs` `muted-foreground`, abaixo do rótulo) |
|---|---|---|---|---|
| Compras e parcelas | `purchasesCents` | — | `foreground` | — |
| Pix no crédito | `pixCreditCents` | `ArrowLeftRight` | `foreground` | "Vai para a conta; o gasto é o Pix enviado." |
| Encargos (juros, IOF, multa) | `feesCents` | `Percent` em `interest` | `interest` | — |
| Movimento de dívida | `debtMovementCents` | `Layers` | `muted-foreground` | "Parcelamento ou saldo de fatura anterior; não é gasto." |
| Estornos e créditos | `refundsCents` (≤ 0) | — | `−R$ 800,00`, `foreground` | — |
| **Total** | `totalCents` | — | `foreground`/600, borda superior 1 px `border` | — |

Aqui os valores estão **no sentido da fatura** (quanto o Yuri deve): sem sinal, exceto estornos com `−` (subtraem). Não é um gráfico: são 2 a 6 números que somam; uma tabela é mais clara que barras empilhadas.

#### Lançamentos da fatura

- Mesmo componente de linha de [Lançamentos](lancamentos.md), em modo compacto: colunas Data 64 · Descrição · Categoria/Tipo 136 · Valor 112 (a descrição precisa de ≥ 280 px a 1280: é o que diz o que foi a compra; no Marco B o chip trunca o nome da categoria); sem a linha 2 de conta (é tudo do cartão), então a linha tem 48 px.
- Ordem por data decrescente; parcelas com `3/10`; "Pagamento recebido" e "Pix no Crédito" com ⇄ e sem sinal.
- 50 por página, "Mostrar mais". O chip de categoria funciona igual (Marco B), com toast e Desfazer.

## Smartphone 390×844

Sem painel de lista: a tela é o detalhe, e a navegação é ‹ ›.

```
┌────────────────────────────────────┐
│ ▣ YuFin                      ( ◯ ) │
├────────────────────────────────────┤
│ Faturas                            │  h1
│                                    │
│ ┌────────────────────────────────┐ │
│ │ ( ‹ )  Fatura de outubro  ( › )│ │  h2 text-lg/600 centralizado entre os botões
│ │        [▣ Fechada]             │ │  badge centralizado abaixo
│ │ Compras de 01/09 a 30/09       │ │
│ │ vence 08/10/2026               │ │
│ │                                │ │
│ │ R$ 3.456,78                    │ │  text-3xl
│ │ Nenhum pagamento importado     │ │
│ │ ainda.                         │ │
│ │                                │ │
│ │ Composição                     │ │
│ │ Compras e parcelas R$ 2.800,00 │ │
│ │ ⇄ Pix no crédito     R$ 520,00 │ │
│ │   Vai para a conta; o gasto é… │ │
│ │ % Encargos            R$ 36,78 │ │
│ │ ────────────────────────────── │ │
│ │ Total              R$ 3.456,78 │ │
│ └────────────────────────────────┘ │
│ Lançamentos (42)  Ver em Lançam. → │
│ ┌────────────────────────────────┐ │
│ │ Supermercado Dia   −R$ 89,90   │ │  linha 1: descrição · valor
│ │ ( ● Mercado ⌄ ) · 30/09        │ │  linha 2: chip · data
│ ├────────────────────────────────┤ │
│ │ …                              │ │
│ └────────────────────────────────┘ │
├────────────────────────────────────┤
│  ▦ Visão geral  ☰ Lançam.  ▭ Faturas│
└────────────────────────────────────┘
```

- ‹ › trocam a rota (`/faturas/$id`), com `replace: false` (Voltar volta à fatura anterior vista). O foco fica no botão usado.
- Gesto de arrastar para os lados: **não** (conflita com o Voltar do iOS).
- Linha de lançamento no celular: descrição + valor na linha 1; chip/rótulo + " · 30/09" na linha 2 (mínimo 72 px).
- Rótulo "Encargos" sem o parêntese no celular (o `aria-label` mantém o completo).

## Estados

| Estado | O que aparece |
|---|---|
| **Vazio** (nada importado) | h1 + card "Nada importado ainda" (§5.11) |
| **Sem faturas, com conta importada** | h1 + card "Nenhuma fatura importada" + "Mande o CSV da fatura do cartão (Nubank_AAAA-MM-DD.csv) para o Claude Code." + bloco Copiar com "atualiza o YuFin com esta fatura" |
| **Carregando** | Lista com 4 itens de altura reservada (`muted` estático); detalhe com rótulos e "…" nos valores; `aria-busy` |
| **Fatura inexistente** (id inválido ou apagado, 404) | No painel de detalhe: "Essa fatura não existe mais." + link "Ver faturas" (→ `/faturas`). A lista continua |
| **Erro** | Aviso de erro no painel que falhou + "Tentar de novo" |
| **Fatura sem lançamentos** (ex.: futura recém-criada) | Composição com zeros só em "Compras e parcelas"; lista: "Nenhum lançamento nesta fatura ainda." |
| **Fatura reimportada** | Nada especial: "Importada em …" atualiza. As linhas que sumiram do arquivo não aparecem (soft delete) |

## Critérios de revisão (fechamento)

- [ ] 1280×800: lista e detalhe lado a lado; total, status e linha de pagamento visíveis sem rolar; lista fica à vista ao rolar o detalhe.
- [ ] 390×844: ‹ › navegam entre faturas na ordem dos vencimentos; total visível sem rolar.
- [ ] Status sempre com palavra + ícone (nunca só cor); Vencida derivada corretamente.
- [ ] Composição soma o total em todas as 6 faturas reais; Pix no crédito separado de compras.
- [ ] Os 4 pagamentos reais mostram "Paga", inclusive os que diferem de 5 a 7 centavos (com a linha de tolerância).
- [ ] Encargos em magenta com `%`; movimento de dívida em `muted-foreground` com a nota.
- [ ] "Ver em Lançamentos" abre `/lancamentos?fatura=<id>` com o chip da fatura.
- [ ] Claro e escuro; sem erro de console nem de CSP.
