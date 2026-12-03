# ADR 0007 — Dinheiro em centavos, datas civis, UUIDv7 e convenção de sinal

Status: **Aceito**, 2026-09-30 · Etapa 01

## Contexto

Regras inegociáveis do YuFin: dinheiro nunca em float; datas de lançamento são datas civis em `America/Sao_Paulo`; importação idempotente e ordenável. Precisamos de representações únicas do banco até a web.

## Decisão

- **Dinheiro:** `Cents = number & brand`, inteiro seguro (`Number.isSafeInteger`); `cents(n)` rejeita float, NaN e valores inseguros e normaliza `-0` para `0`. Operações `addCents`, `subCents`, `negateCents`, `sumCents` checam overflow. `allocate(total, weights)` faz rateio pelo maior resto (Σ = total, desempate pelo menor índice). No banco: `bigint` com `mode: 'number'` no Drizzle. Moeda única BRL. Parser de texto BRL/Nubank fica para a Etapa 04; conversão de reais digitados no MCP, para a 03.
- **Datas civis:** `CivilDate = string & brand` no formato `YYYY-MM-DD`; aritmética por dia-época inteiro (sem `Date` para somar dias); `addMonths` com clamp no fim do mês; `civilDateAt(instant, 'America/Sao_Paulo')` via `Intl` define "hoje". No banco: `date` com `mode: 'string'`. Timestamps técnicos (`created_at`) seguem `timestamptz`.
- **Identificadores:** UUIDv7 gerado na aplicação (`uuid` 14, `v7()`), ordenável por tempo. `IdSchema = z.uuidv7()`.
- **Sinal:** positivo = dinheiro entra na entidade; negativo = sai. Adaptadores de importação convertem cada formato para essa convenção.
- Contratos usam primitivos Zod (`z.int()`, `z.iso.date()`); os brands são aplicados no domínio e nas bordas da API.

## Alternativas descartadas

- **`numeric`/decimal ou float**: float perde precisão; decimal exige lib e conversões em todas as camadas.
- **`Date`/`timestamptz` para datas de lançamento**: meia-noite UTC desloca o dia em São Paulo.
- **UUID v4 ou `serial`**: v4 não ordena; serial vaza contagem e exige round-trip ao banco.
- **`uuidv7()` nativo do PG 18**: não garantido no Postgres do Railway (ADR 0005).

## Consequências

- Nenhum cálculo de dinheiro usa `number` cru: sempre `Cents` e suas funções. Limite de ±2^53 centavos é folgado.
- Testes de propriedade (fast-check) cobrem soma, rateio e aritmética de datas; bordas: 29/02 em 2026 × 2028, 31/01 + 1 mês, virada de ano, 02:59Z/03:00Z em SP.
- A web formata valores e datas só na apresentação; nunca reconverte para float.
- Competência de fatura será sempre calculada pela função única `invoiceCycleFor` (Etapa 03), sobre `CivilDate`.
