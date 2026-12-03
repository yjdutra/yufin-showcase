---
name: importacao-nubank
description: Formatos de exportação do Nubank (CSV e OFX de conta corrente e fatura de cartão) e como importá-los no YuFin de forma idempotente e reconciliada. Use ao escrever, testar ou depurar parsers de extrato, deduplicação de importação ou reconciliação de pagamento de fatura.
---

# Importação de extratos Nubank

Os formatos abaixo foram **confirmados com extratos reais em 2026-10-01** (faturas CSV e meses de conta em CSV/OFX). **O Nubank muda formatos sem aviso:** se um arquivo novo falhar, confira o cabeçalho antes de mexer no parser. Amostras de teste são **sintéticas** (nomes FULANO, documentos fictícios) em `packages/domain/test/fixtures/nubank/`. Nunca copie conteúdo real para fixture, código, docs ou memória.

Implementação: `packages/domain/src/import/` (exportada por `@yufin/domain`). Regras de negócio: `docs/produto/regras-de-negocio.md` §4–§5.

## Formatos

### Cartão de crédito — CSV (uma fatura por arquivo)

```
date,title,amount
2026-02-28,Padaria Exemplo,"12,50"
2026-02-01,Loja Exemplo - Parcela 3/10,"100,00"
2026-02-09,Pagamento recebido,"- 2.500,00"
```

- Nome `Nubank_AAAA-MM-DD.csv`: a data é o **vencimento** da fatura (tolera `Nubank_AAAA-MM-DD (1).csv`). Todas as linhas pertencem a essa fatura, **nunca** pela data da linha (há lançamento tardio: compra do dia 30 numa fatura posterior). Sem o padrão no nome, a API exige `dueDate`.
- Data ISO; pode ser futura nas faturas provisórias (o Nubank redata parcelas futuras entre exportações).
- Valor com vírgula decimal, entre aspas, milhar com ponto e negativo com espaço (`"- 1.234,56"`). Formato antigo com ponto (`152.37`) e coluna `category`: aceitos, colunas pelo nome. Parser RFC 4180 (aspas dobradas em `IOF de ""X""`), BOM, CRLF/LF.
- **Sinal: positivo = compra.** O parser inverte para o domínio (compra < 0; pagamento/estorno > 0).
- Parcela no título: ` - Parcela k/N` ou ` - k/N` (1 ≤ k ≤ N; `0/3` e `4/3` não são parcela).
- Linhas especiais (classificação em `classifyNubankLine`):

| Título | Natureza | Dica de sistema |
|---|---|---|
| `Pagamento recebido` | transferência (conta → cartão) | `pagamento_fatura` |
| `Pix no Crédito - <nome>[ - k/N]` | transferência (cartão → conta) | `pix_credito` |
| `Limite convertido em saldo na sua conta do Nubank[ - k/N]` | transferência (cartão → conta) | `limite_convertido` |
| `IOF de "X"` | encargo (regular) ligado à compra X | `iof_internacional` |
| `Estorno de "X" (<fantasia>)` | regular, abate a compra X | `estorno` |
| `Parcelamento de Fatura (…) - k/N` | `movimento_divida` (não é gasto) | `parcelamento_fatura` |

### Conta corrente — CSV

```
Data,Valor,Identificador,Descrição
05/02/2026,1000.00,0a1b…0002,Valor adicionado na conta por cartão de crédito - Valor adicionado para Pix no Crédito
05/02/2026,-1000.00,0a1b…0002,Transferência enviada pelo Pix - FULANO DE TAL - •••.123.456-•• - BANCO (0001) Agência: 1 Conta: 1-0
```

- Data `DD/MM/AAAA`; valor com ponto decimal e sinal no sentido da conta (vírgula também aceita, decidida pelo próprio valor). Nome `NU_<conta>_01SET2026_30SET2026.csv` dá o período.
- **`Identificador` não é único:** a entrada "Valor adicionado na conta por cartão de crédito" e o Pix enviado que ela financia compartilham o mesmo id (sinais opostos).
- Não traz saldo: a âncora é o `LEDGERBAL` do OFX.
- "Crédito em conta" **não** é receita por padrão: fica *a classificar* (`needsReview`) e o Claude pergunta ao Yuri. "Resgate RDB" é transferência da reserva.

### OFX (conta)

- SGML 1.x (Nubank fecha as tags) ou XML 2.x; o parser aceita folhas com e sem fechamento. Recusa `<!DOCTYPE`/`<!ENTITY` (sem XXE), limite de tamanho, de linhas e de profundidade; decodifica só as entidades básicas.
- `MEMO` = `Descrição` do CSV; `TRNAMT` = `Valor`. `FITID` = `Identificador`, exceto na perna do Pix enviado que compartilha id: lá vem `<uuid>:reversal`. **Tirar o `:reversal`** torna CSV e OFX equivalentes.
- `DTPOSTED` `AAAAMMDDhhmmss[-3:BRT]` → data civil em America/Sao_Paulo.
- `LEDGERBAL/BALAMT` + `DTASOF` = saldo ao fim do dia (âncora). A cadeia `saldo(M) = saldo(M−1) + Σ TRNAMT(M)` confere exata nos dados reais.
- OFX de cartão (`CCSTMTRS`) é recusado por enquanto: a fatura vem do CSV.

## Pipeline

1. **Detectar** o formato pelo conteúdo (`detectStatementFormat`), nunca pela extensão.
2. **Parsear** (`parseStatement`) para `RawEntry { index, line, date, amountCents, description, externalId?, installment? }`, já no sinal do domínio.
3. **Chave de idempotência v1** (`idempotencyKeys`, ADR 0013), `v1:` + JSON da tupla, ordinal = repetição da tupla no mesmo arquivo:
   - conta (CSV e OFX): `[uuid, sinal, ordinal]`;
   - fatura, linha comum: `[vencimento, data, valor, título canônico, ordinal]`;
   - fatura, parcela: `[vencimento, título canônico sem sufixo, k, N, valor, ordinal]` (sem data).
4. **Classificar** (`classifyNubankLine`): `lineClass`, `kind` (`regular|transfer|debt_movement`), dica de sistema.
5. **Diff** (`planInvoiceImport` / `planAccountImport`): fatura substitui (casou → mantém categoria e atualiza data; sumiu → soft delete `import_replaced`; apagada pelo Yuri não volta); conta é aditiva.
6. **Reconciliar** (`reconcileTransfers`): "Pagamento de fatura" (conta) × "Pagamento recebido" (cartão), mesmo valor, ±3 dias, o mais próximo; empate → aviso, sem parear. `linkRelatedLines` liga IOF e estorno à compra. O Pix no crédito não é pareado (valores diferem); o `kind = transfer` já evita a dupla contagem.
7. **Relatório** com contagens (`inserted`, `restored`, `updated`, `unchanged`, `removed`, `skippedUserDeleted`, `reconciled`) e avisos.

A importação existe via API e via tool MCP (o Claude Code lê o arquivo local e manda o conteúdo).

## Pluggy (sincronização diária, etapa 05)

Implementação pura em `packages/domain/src/sync/` (regras e proporções medidas: `regras-de-negocio.md` §5a).

- `mapPluggyTransactions(txs, 'checking'|'credit_card')` transforma cada lançamento do Pluggy num `RawEntry` compatível, com a **descrição reescrita no padrão do CSV**. Assim, `classifyNubankLine`, `merchantKey` e as regras de categoria funcionam sem mudança.
  - Conta: `"Transferência enviada|NOME"` vira `"Transferência enviada pelo Pix - NOME - <doc>"`. Uma transferência recebida de conta Nubank vira `"Transferência Recebida - …"`. `"Resgate de Cashback"` vira `"Crédito em conta"`.
  - Cartão: o Pix no crédito chega só com o nome (`OPERACOES_CREDITO_CONTRATADAS_CARTAO`) e vira `"Pix no Crédito - NOME"`. Parcelas usam k/N do metadado. IOF e estorno são ligados à compra dentro do lote.
- Data do cartão = `billPostDate`; data da conta = instante em São Paulo. Campos só-data (meia-noite UTC) **não** são convertidos.
- Sinal pelo `type` (DEBIT/CREDIT), nunca pelo sinal do `amount`.
- Fatura: `invoiceForPluggyLine`. O vencimento real da bill (09 ou 10) vira o vencimento nominal (08). Sem bill, usa `invoiceCycleFor(billPostDate)`.
- Primeira sincronização sobre histórico de arquivo: `planAdoption` adota as linhas existentes, em vez de duplicar. Passe exato e, com a mesma `merchantKey`, ±1 centavo (o Pluggy arredonda o Pix no crédito e o IOF 1 centavo acima), parcela redatada e ±1 dia; por fim, par único (±1 centavo, até 10 dias, chave livre).
- Lançamentos `PENDING` (no cartão, a fatura aberta) entram; id que muda ao confirmar é re-ligado. Caixinha = investimentos da Nu Financeira (`isCaixinhaInvestment`); CDB de outro banco fica fora.
- `/v2/transactions` recusa `pageSize` (HTTP 400): paginar só pelo cursor `after`.
- Sem regra conhecida: mantém o texto e devolve o aviso `UNKNOWN_DESCRIPTION`. Padrão novo do Pluggy entra aqui, com teste.
