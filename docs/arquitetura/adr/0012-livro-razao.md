# ADR 0012 — Livro-razão: lançamentos com `kind`, transferência por pareamento e fatura derivada

Status: **Aceito**, 2026-10-01 · Etapa 03

## Contexto

A Etapa 03 traz os primeiros dados reais: conta corrente e cartão Nubank. Precisamos de um modelo que some gastos sem dupla contagem (pagamento de fatura, Pix no crédito e parcelamento de fatura não são gasto), que aceite uma perna de transferência chegando antes da outra (extratos importados em momentos diferentes) e que não guarde estado que pode ficar inconsistente com os lançamentos.

## Decisão

- **Tabelas** (migration `0005_ledger`; todas com UUIDv7, centavos em `bigint`, `version`, `deleted_at` e `yufin_attach_audit`):
  - `accounts(kind checking|credit_card, name, institution, is_primary, cycle_strategy?, cycle_days?, due_day?, credit_limit_cents?)`. Ciclo e vencimento só no cartão. A 1ª importação cria a conta e o cartão; com mais de um do mesmo tipo, a importação exige `accountId`.
  - `invoices(account_id, due_date, period_start, period_end)`, UNIQUE `(account_id, due_date)`. **Sem coluna de status nem de total.**
  - `transactions(account_id, invoice_id?, import_batch_id?, date, amount_cents, description_raw, description_norm, kind, transfer_id?, line_class, installment_number?, installment_count?, related_transaction_id?, idempotency_key?, deleted_reason?)`. Sinal pelo ADR 0007 (positivo = entra na conta/cartão).
  - `balance_snapshots(account_id, as_of, balance_cents, source ofx_ledgerbal|manual, import_batch_id?)`.
- **`kind`** decide a contabilidade: `regular` (compra, receita, estorno, encargo) entra em gastos e receitas; `transfer` (pagamento de fatura, Pix no crédito ↔ "Valor adicionado na conta", "Limite convertido em saldo") e `debt_movement` (parcelamento de fatura, saldo anterior) **nunca** entram. Os três entram no saldo da conta e no total da fatura. A fórmula fica numa função pura do domínio (`monthlySummary`).
- **`line_class`**: rótulo estável vindo de `classifyNubankLine` (`purchase`, `refund`, `iof`, `invoice_payment`, `pix_credit`, `invoice_installment`, ...). Sustenta a composição da fatura (compras × Pix no crédito × encargos) no Marco A, antes de existirem categorias.
- **Transferência = duas linhas com o mesmo `transfer_id`.** Sem tabela `transfers` e sem FK: `transfer_id` só marca o par. `kind = 'transfer'` com `transfer_id` nulo é uma perna ainda não pareada (aviso, não erro). CHECK: `transfer_id` não nulo implica `kind = 'transfer'`. As invariantes do par (2 linhas, contas diferentes, sinais opostos) ficam no serviço (`link_transfer`, reconciliação na importação) e em teste. Os valores podem divergir: o Pix no crédito vem 4–14% maior no cartão (juros embutidos, separados na Etapa 06).
- **`related_transaction_id`**: liga `IOF de "X"` e `Estorno de "X"` à compra X, quando identificável.
- **Status da fatura derivado** por `invoiceStatus(invoice, today, pagamentos)` no domínio: Futura (antes de `period_start`), Aberta (dentro do período), Paga (pagamentos pareados na janela até `due_date` + 3 d cobrem o total com tolerância de 10 centavos), Fechada (o resto). Total = soma das linhas da fatura, calculada na leitura.
- **Saldo da conta** = âncora no `balance_snapshots` mais próximo (LEDGERBAL do OFX) ± os lançamentos entre a âncora e a data pedida.

## Alternativas descartadas

- **Tabela `transfers` com FK das pernas**: um join a mais em toda leitura e não resolve a perna órfã, que precisa de `kind` de qualquer forma.
- **Status e total da fatura em coluna**: estado que diverge a cada importação, undo ou edição.
- **Classificar só por categoria**: as categorias chegam no Marco B, e `kind` não pode depender de algo que o usuário troca à mão.

## Consequências

- Gastos e receitas saem só de `regular` (estorno abate a categoria da compra); transferência e movimento de dívida ficam fora por construção.
- Desfazer um pareamento é um UPDATE em duas linhas (`unlink_transfer`), reversível pelo undo genérico (ADR 0014).
- Até a Etapa 06, os juros embutidos no Pix no crédito ficam fora dos gastos (subcontagem conhecida, mostrada no bloco "Pix no crédito" da fatura).
- Índices parciais `WHERE deleted_at IS NULL` em `(account_id, date)`, `(invoice_id)` e `(transfer_id)`.

## Revisão (Marco B, 2026-10-01)

- `transactions` ganhou `merchant_id`, `category_id`, `category_source` (`manual|system|merchant|rule`, quatro valores: `system` cobre o IOF, que não tem entidade) e `category_rule_id`. Entidades, categorias e a precedência da categoria efetiva estão no [ADR 0015](0015-entidades-e-categorias.md).
- Continua valendo: `kind` decide a contabilidade, e a categoria não muda isso. Lançamento que não é `regular` só recebe categoria de sistema (informativa).
