# Etapa 06: Limites visíveis ("quanto ainda posso gastar")

**Status:** concluída em 2026-10-01 (ref de início `e462402`).

**Entregue:**
- **Home:** card "Quanto ainda posso gastar", com todos os limites, "pode gastar" em destaque, "≈ por dia", parcelas antigas listradas na barra, total "Livre nos limites" e rodapé "Sem limite".
- **Plano:** as mesmas linhas e a seção `#sem-limite`.
- **API** `budgets.status` com os campos novos; **MCP** `get_budget_status` atualizado; skill `revisar-plano` responde "quanto posso gastar em X".
- **Gates:** testes verdes; segurança sem achado bloqueante (E6-B1 corrigido); revisão visual sem bloqueante (médios corrigidos: "No teto" e rolagem até `#sem-limite`).

**Dívidas:**
- Rodapé do card na home cruza a dobra em 1280×800 com 5 limites (troca aceita na spec).
- e2e do mês futuro na home e do "Ver os N limites" com mais de 5 metas.

## Contexto

O Yuri quer **mais visibilidade dos limites**: o que está definido e quanto ainda pode gastar em cada coisa.

**Hoje:**
- A tela Plano mostra, por meta, "gasto de teto", uma barra e "restam X". O "disponível" não tem destaque, e não existe "por dia".
- O card da home só aparece quando alguma meta está em atenção ou estourada.

**Descoberta com os dados reais de outubro:** logo no dia 1, a maior parte do teto de uma categoria já estava consumida, e era toda de **parcelas de compras antigas**. Parece "gasto do mês", mas é dívida já comprometida. Sem separar uma coisa da outra, o Yuri não sabe quanto está realmente livre.

**Critério de pronto:** o Yuri abre a home (ou o Plano) e vê, para cada limite:
- quanto está definido;
- quanto já foi, separando **parcelas antigas** de **compras novas**;
- **quanto ainda pode gastar**, com destaque;
- **quanto dá por dia** até o fim do mês.

Também vê o total livre nos limites e o que gastou em categorias **sem limite**.

O Claude responde a "quanto posso gastar em lazer?" com os mesmos números.

## Desenho

**Desktop:**
```
Quanto ainda posso gastar · outubro (dia 12 de 31)          Livre nos limites: R$ 500
┌──────────────────────────────────────────────────────────────────────────────┐
│ Lazer              teto R$ 300   ████████░░░░░░░░│░░   pode gastar R$ 180    │
│                                  já foi R$ 120                ≈ R$ 9/dia     │
│ Compras            teto R$ 400   ▨▨▨▨▨▨▨▨▨▨▨▨▨▨█░│░░   pode gastar R$ 50     │
│                                  R$ 320 parcelas + R$ 30 novas ≈ R$ 2/dia    │
│ …                                                                            │
│ Sem limite: Mercado R$ 600 · Farmácia R$ 80 · Aluguel R$ 1.200 …    [ver]    │
└──────────────────────────────────────────────────────────────────────────────┘
```
(▨ = parcelas de compras antigas, com textura e tom diferentes, nunca só pela cor; │ = ritmo de hoje)

**Celular (390):** um card por limite. Em cima, nome e "pode gastar R$ X", grande. Embaixo, a barra e "≈ R$ Y/dia · já foi R$ Z".

**Onde fica:**
- **Home:** o card "Metas do mês" vira **"Quanto ainda posso gastar"**, com **todos** os limites, não só os alertas. Fica na mesma posição. Os estourados continuam no topo, com o status em palavra + ícone.
- **Plano:** cada linha de meta ganha os mesmos números, mais a lista "Sem limite".
- **Sem rota nova:** a barra inferior do celular já está no máximo de 4 abas.

**Regras dos números** (domínio, puros):
- **Disponível** = teto − gasto. Se passou do teto, mostra "R$ X acima do teto".
- **Por dia** = disponível ÷ dias que faltam, contando hoje. Só no mês corrente e só quando o disponível é maior que zero.
- **Parcelas antigas** = lançamentos de parcela k/N com k ≥ 2 no mês. A 1ª parcela conta como compra nova.
- **Livre nos limites** = soma dos disponíveis positivos. Metas de entidade não entram na soma: a entidade já está dentro da categoria, e somar contaria o gasto duas vezes.
- **Sem limite** = gasto do mês nas categorias de despesa (nível filha) sem teto, em ordem decrescente. Transferências, Caixinha e pagamento de fatura ficam fora, como já é hoje.

## Tarefas

| # | Agente | Entrega | Dep. |
|---|---|---|---|
| 1 | especialista-financeiro | `packages/domain/src/plan/budgets.ts`: `perDayCents` e `committedCents` (parcelas k≥2) no status; `uncappedSpending(summary, budgets)`. `monthlySummary` ganha subtotal de parcelas por categoria e por entidade. Testes de fronteira: dia 1, último dia, estouro, parcela 1/N × k/N | — |
| 2 | backend | Contrato `budgets.status`: item ganha `committedCents`, `newSpentCents`, `perDayCents\|null`, `daysLeft`; resposta ganha `freeTotalCents` e `uncapped[]`. `summaryTransactions` (`apps/api/src/services/reports.ts`) passa a ler `installmentNumber/Count` | 1 (assinaturas) |
| 3 | ui-ux | Spec curta em `docs/ux/telas/plano.md` + `visao-geral.md`: card "Quanto ainda posso gastar", textura da parte "parcelas" no `BudgetMeter` (§5.14) e lista "Sem limite" | — |
| 4 | frontend | `components/budget.tsx` (`BudgetMeter` com segmento de parcelas, `BudgetRow` com "pode gastar" em destaque e "por dia"), card da home em `routes/overview.tsx`, Plano em `routes/plan.tsx` | 2, 3 |
| 5 | mcp | `get_budget_status` com os campos novos, montados campo a campo; skill `revisar-plano` responde "quanto posso gastar em X" | 2 |
| G | qa + cybersecurity (rápido) + ui-ux → curador | Fechamento e deploy | 1–5 |

Durante a execução, só `pnpm check`. Exemplos e testes só com dados fictícios (o desenho acima também é fictício).

## Testes de fechamento
- **Domínio:**
  - por dia no dia 1, no último dia e com estouro (null);
  - parcela 1/N conta como nova e k/N como parcela antiga;
  - "livre nos limites" ignora metas de entidade e disponíveis negativos;
  - "sem limite" exclui categorias com teto e transferências.
- **API:** `budgets.status` com parcelas sintéticas e um mês fechado (por dia = null).
- **MCP:** `listTools` + `get_budget_status` com os campos novos.
- **e2e:** home e Plano em 1280 e 390, sem erro de console nem de CSP; o card mostra todos os limites.

## Segurança
Nada de superfície nova (só leitura). Os rótulos de entidade e categoria continuam saneados no MCP.

## Ao aprovar
1. Gravar este plano em `docs/etapas/etapa-06.md`.
2. Renumerar o roadmap:

   | Antes | Agora |
   |---|---|
   | 06 Faturas | 07 Faturas |
   | 07 Gastos fixos | 08 Gastos fixos |
   | 08 Juros | 09 Juros |
   | 09 Projeção | 10 Projeção |
   | 10 Polimento | 11 Polimento |

3. Criar o journal com a ref `e462402`.
4. Disparar as tarefas 1 e 3 em paralelo, e depois a 2.
