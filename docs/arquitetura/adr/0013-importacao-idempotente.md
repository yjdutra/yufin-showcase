# ADR 0013 — Importação idempotente: chaves versionadas, fatura por diff e arquivo como texto

Status: **Aceito**, 2026-10-01 · Etapa 03

## Contexto

O Yuri manda os extratos no chat do Claude Code, que os importa pelo MCP. O mesmo mês chega em CSV e em OFX; a mesma fatura é reexportada enquanto está aberta ou futura (e o Nubank redata as parcelas futuras); existem 4 compras idênticas no mesmo dia nos dados reais. Reimportar nunca pode duplicar, e o que o Yuri apagou não pode voltar.

## Decisão

- **Chave** = `v1:` + `JSON.stringify` da tupla (sem ambiguidade de separador; legível no banco). Gerada por `idempotencyKey` no domínio. **Ordinal** = posição da linha entre as linhas do mesmo arquivo com a mesma tupla (0, 1, 2...).
  - **Conta (CSV e OFX):** `[uuid, sinal, ordinal]`. O uuid é o "Identificador" do CSV ou o FITID do OFX **sem o sufixo `:reversal`**; o sinal separa o lançamento do seu estorno. Assim, CSV e OFX do mesmo mês geram as mesmas chaves.
  - **Fatura, linha comum:** `[vencimento, data, valor, título canônico, ordinal]`. Título canônico = `normalizeDescription` (idempotente: `n(n(x)) = n(x)`).
  - **Fatura, parcela:** `[vencimento, título sem o sufixo de parcela, k, N, valor, ordinal]`, **sem a data**, porque o Nubank redata as parcelas futuras.
- UNIQUE `(account_id, idempotency_key)` **sem** filtro de `deleted_at`: uma chave que reaparece encontra a linha antiga em vez de criar outra. Lançamento manual tem chave nula.
- **Qual fatura:** vem do nome do arquivo (`Nubank_AAAA-MM-DD.csv` = vencimento; tolera " (1)"; `dueDate` explícito se o nome não trouxer), nunca da data da linha. O formato (`nubank_card_csv | nubank_account_csv | ofx`) é detectado pelo conteúdo, nunca pela extensão.
- **Arquivo de conta é aditivo:** só insere ou restaura; linha ausente significa "fora do período".
- **Arquivo de fatura substitui por diff**, dentro da fatura `(cartão, vencimento)`, só entre linhas importadas:
  - casou → mantém a linha (e a categoria); atualiza o que a chave não cobre (ex.: a data da parcela);
  - nova → insere;
  - sumiu do arquivo → soft delete com `deleted_reason = 'import_replaced'`.
- **Linha apagada pelo usuário não volta:** `DELETE` grava `deleted_reason = 'user'`; a reimportação a conta como `skippedUserDeleted`. Linha com outro motivo (`import_replaced`, `undo`) é restaurada.
- **Arquivo como texto JSON:** `POST /api/imports {fileName, content, format?, accountId?, dueDate?, dryRun?}`, um arquivo por chamada, `content` ≤ **512 KiB** e ≤ 5 000 linhas. O Claude Code lê o arquivo local e o MCP `import_statements` (até 12 arquivos) chama a API uma vez por arquivo. Cada arquivo é uma operação (`imports.create`) com seu `import_batches` e seu undo. O conteúdo não é guardado; só `sha256`, formato, período, contagens (`inserted`, `restored`, `updated`, `unchanged`, `removed`, `skippedUserDeleted`, `reconciled`) e avisos.
- Na mesma operação, `reconcileTransfers` pareia as pernas de transferência ainda soltas das duas contas (pagamento de fatura: valor igual e ±3 dias; Pix no crédito: valores diferentes, critério no domínio; dois candidatos → aviso, sem parear) e grava o `LEDGERBAL` do OFX em `balance_snapshots`.

## Alternativas descartadas

- **Chave por hash do conteúdo da linha**: quebra com a parcela redatada e com 4 linhas idênticas.
- **Fatura sempre aditiva**: linhas provisórias que sumiram ficariam para sempre.
- **Multipart/upload**: o canal é o Claude Code; JSON reaproveita o contrato Zod e o `inject`. Um upload web futuro usa o mesmo endpoint.

## Consequências

- Mudar `normalizeDescription` ou a tupla exige `v2:` e uma migração das chaves; `v1` nunca muda de significado.
- O ordinal depende da ordem do arquivo; ele só importa entre linhas idênticas, então a troca de ordem não muda o resultado.
- `deleted_reason` (`user | import_replaced | undo`) entra em `transactions`; o undo genérico grava `undo` (ADR 0014).
- Texto do extrato é dado não confiável: guardado bruto, devolvido ao MCP por `sanitizeUntrustedText`.
