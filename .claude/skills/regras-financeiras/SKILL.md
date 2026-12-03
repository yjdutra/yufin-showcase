---
name: regras-financeiras
description: Regras de negócio financeiras do YuFin (Nubank) — dinheiro em centavos, ciclo de fatura (estratégia configurável por cartão), pagamento de fatura como transferência, parcelamentos, juros, saldo consolidado, orçamentos, gastos fixos e plano de saída do crédito. Use ao escrever ou revisar qualquer código que calcule saldo, fatura, parcela, juros, orçamento ou projeção, ou ao modelar transações, contas e cartões.
---

# Regras financeiras do YuFin

Fonte primária: `docs/produto/narrativa.md`. Quando esta skill e a narrativa divergirem, a narrativa vence e esta skill deve ser corrigida (avise o orquestrador).

Regras marcadas **[a confirmar]** ainda não foram validadas com o Yuri ou com dados reais. Não as trate como verdade: implemente de forma configurável e registre a dúvida no journal.

## 1. Dinheiro e datas

- Valores em **centavos inteiros** (`number` inteiro seguro ou `bigint` no banco). Proibido float para dinheiro. Converter strings "1.234,56" / "-45.90" com parser dedicado, nunca `parseFloat`.
- Moeda única: BRL.
- Datas de lançamento são **datas civis** (`YYYY-MM-DD`), fuso `America/Sao_Paulo`. Não armazenar como timestamp UTC meia-noite (desloca o dia).
- Sinal: convenção única no domínio — **positivo = entra dinheiro na entidade, negativo = sai**. Adaptadores de import convertem o sinal de cada formato para essa convenção.

## 2. Entidades

- **Conta corrente**: saldo = saldo inicial + Σ lançamentos. Tipos: receita, despesa, rendimento, transferência.
- **Cartão de crédito**: múltiplos cartões suportados; um é o principal. Atributos: limite total, estratégia de ciclo e dia de vencimento (padrão: **dia 08**).
- Limite disponível = limite total − (fatura aberta + faturas fechadas não pagas + parcelas futuras já comprometidas).

## 3. Ciclo de fatura

- O ciclo é uma **estratégia configurável por cartão**, implementada numa função única e testada (`invoiceCycleFor`, `invoicePeriodForDue` em `packages/domain/src/invoice-cycle.ts`):
  - `calendarMonth` (**o padrão**, confirmado com faturas reais em 2026-10-01): a fatura que vence no dia 08 do mês M+1 cobre o **mês civil M inteiro, do dia 1 ao último dia** (31, 30, 28 ou 29). Fecha no **último dia do mês**, não no dia 30; o novo ciclo começa no dia 01.
  - `dueMinusDays(n)`: a regra publicada pelo Nubank. O fechamento cai n dias corridos antes do vencimento, e **a compra feita no dia do fechamento entra na fatura seguinte**. Com vencimento dia 08 e n = 7 o fechamento é o dia 01, e as duas estratégias coincidem (testado dia a dia de 2026 a 2030). Com vencimento dia 07, o fechamento oscila entre 30 e 31 (28 ou 29 em fevereiro).
- **Na importação, a fatura vem do arquivo exportado** (`Nubank_AAAA-MM-DD.csv` = vencimento), não da data da linha: há lançamento tardio (compra do fim do mês numa fatura posterior). A função de ciclo só é usada na fatura aberta, em lançamentos manuais e em projeções.
- Faturas futuras são provisórias: o Nubank redata parcelas entre exportações. Reimportar a mesma fatura compara e substitui (ADR 0013).
- Nenhum código calcula a competência por conta própria: sempre pela função única.

## 4. Pagamento de fatura = transferência

- Pagamento sai da conta corrente e entra no cartão: **duas pernas de uma mesma transferência** (mesmo `transferId`), valores opostos.
- No consolidado (patrimônio, gastos do mês) a transferência soma zero e **não** aparece como despesa. As despesas reais são as compras no cartão.
- Pagamento parcial: o residual permanece devido e gera juros rotativos no ciclo seguinte.
- Import: o extrato da conta traz "Pagamento de fatura"; o do cartão traz "Pagamento recebido" (no arquivo da fatura N, quitando a fatura N−1). O reconciliador casa os dois lados (valor igual, ±3 dias, o mais próximo; dois candidatos → aviso, sem parear) em uma transferência. Nos dados reais casam 4 de 4 com valor e data exatos.
- Pago × total da fatura: **tolerância de 10 centavos** (o pagamento real vem 5 a 7 centavos acima do total; provável arredondamento).

## 4a. Pix no crédito e limite convertido = transferência

- "Pix no Crédito - <nome>" e "Limite convertido em saldo" no cartão são **transferência cartão → conta, não gasto**. Na conta, "Valor adicionado na conta por cartão de crédito" é a outra perna. O **gasto real** é o "Transferência enviada pelo Pix" da conta (conta uma vez só).
- O lado do cartão vem 4% a 14% maior (juros embutidos) e com datas diferentes: as pernas não somam zero e não são pareadas automaticamente. A separação desses juros fica para a etapa de juros (09); até lá, a fatura mostra o bloco "Pix no crédito" separado para o total bater.
- "Crédito em conta" **não** é receita por padrão: fica *a classificar* e o Claude pergunta ao Yuri (pode ser a perna do limite convertido, cashback ou devolução **[a confirmar]**).

## 5. Parcelamentos

- Compra em N parcelas = 1 compra-mãe + N parcelas, uma por ciclo consecutivo.
- Σ parcelas = total exato. Resíduo de arredondamento na **primeira** parcela **[a confirmar com fatura real]**.
- Parcelas futuras comprometem limite e aparecem em projeções.

## 6. Juros e encargos (auditoria)

- Categorias de sistema: `transferencia`, `movimento_divida` (saldo de fatura anterior e parcelamento de fatura — **não** é despesa nem encargo) e `encargos.*`.
- Classes de encargo a identificar: juros rotativos, juros de parcelamento de fatura, IOF, multa por atraso, encargos de saque/antecipação.
- Confirmado nos extratos reais: `IOF de "X"` → `encargos.iof_internacional`, ligado à compra X (mesmo dia, título idêntico); `Estorno de "X" (…)` abate a categoria da compra X; `Parcelamento de Fatura (…) - k/N` → `movimento_divida` (a parcela embute juros que o CSV não separa).
- Toda transação de encargo recebe categoria de sistema `encargos` com subtipo; a auditoria soma por período e por causa.
- "Despesa essencial no crédito" = despesa de categoria marcada como essencial (aluguel, contas de consumo) paga no cartão. A auditoria mostra quanto de encargo é atribuível a esse uso.

## 7. Categorias, metas (tetos), Caixinha e gastos fixos

- Categoria → subcategoria (2 níveis) + tags livres.
- **Metas mensais (tetos)** por **categoria** ou por **entidade** (`packages/domain/src/plan/budgets.ts`; ADR 0016). Detalhes e exemplos: `docs/produto/regras-de-negocio.md` §7.G.
  - Vigência `monthFrom..monthTo` (`null` = sem fim). "A partir de novembro" fecha a linha anterior em outubro e cria outra; "só em dezembro" = linha de um mês. Teto em vigor (`resolveBudgets`): a linha mais específica (fechada mais curta; aberta perde), depois a de início mais recente, depois o menor id.
  - Gasto do alvo (`budgetSpentCents` sobre `monthlySummary`): só `regular`, estorno abate, sem transferência, Caixinha nem movimento de dívida; mês pela data. Categoria pai soma as filhas. Entidade usa `expensesByMerchant` (todas, sem corte, sem encargos). Teto de entidade e da categoria dela são independentes (um gasto conta nos dois).
  - Status (`budgetStatus`, limiares configuráveis): mês corrente → `over` com ≥ 100%; `attention` com ≥ 80% **ou** acima do ritmo (esperado = teto × dia ÷ diasNoMês), mas o ritmo só alerta a partir do dia 5 e com diferença ≥ 5% do teto; senão `ok`. Mês fechado → `achieved` (gasto ≤ teto) ou `over`. Mês futuro → `upcoming`. Sempre com `reason` em português.
- **Caixinha (colchão)** (`packages/domain/src/plan/savings.ts`): conta `savings`; meta em centavos com **marcos** `[{cents, label}]`.
  - Linhas da conta com `lineClass = 'reserve'` (RDB, "Dinheiro guardado/resgatado", "Aplicação/Resgate Caixinha", "Caixinha…") são **transferência**, nunca gasto. Sinal da Caixinha: saída da conta = guardou (`reserveFlowCents`).
  - Saldo = último snapshot informado + fluxos **depois** da data dele (sem snapshot: soma dos fluxos). Rendimento só entra com novo snapshot.
  - `savingsProgress` devolve saldo, % da meta, marcos alcançados, próximo marco e quanto falta, média líquida dos 3 últimos meses fechados e previsão (mês corrente + ⌈falta ÷ média⌉; média ≤ 0 → sem previsão), com `explanation[]` para o Claude repassar.
- Gasto fixo/recorrente: detectado por descrição normalizada + valor semelhante + periodicidade mensal; pode ser marcado manualmente. Histórico mês a mês e % sobre a renda.

## 8. Plano de saída do crédito

Meta: parar de depender da fatura do mês seguinte, passando despesas fixas para o débito.

Entradas: renda líquida mensal, gastos fixos, fatura atual e futura (parcelas), saldo em conta, juros incorridos.
Saídas mínimas: quanto reservar por mês, em quantos meses os fixos cabem no débito, economia de juros projetada, cenários (conservador/agressivo).

Os algoritmos são responsabilidade do agente `especialista-financeiro` e ficam documentados em `docs/produto/regras-de-negocio.md` quando definidos.
