# Regras de negócio (rascunho v0)

Dono: agente `especialista-financeiro`. Versão inicial consolidada da pesquisa de 2026-09-30; §2–§6 revisadas em 2026-10-01 com extratos reais (faturas CSV e conta em CSV/OFX). Cada etapa de domínio refina a seção correspondente. Itens **[a confirmar]** não são verdade até a validação com o Yuri ou com extrato real.

## 1. Fundamentos (D0)

- **Centavos inteiros.** Um parser por formato, com o separador decimal conhecido pelo contexto. Nunca adivinhar ("1.234" é ambíguo).
- Formatos que precisam ser aceitos: `"94,59"`, `"- 385,58"` (espaço após o sinal), `152.37`, `-45.90`, `"1.234,56"`, BOM UTF-8 e `-0`.
- **`Cents`** (implementado na Etapa 01, `packages/domain/src/money.ts`): inteiro seguro (±2^53−1), nunca `-0` (vira `0`). Soma/subtração que sai da faixa lança erro em vez de perder precisão; `sumCents` checa a cada passo.
- **Rateio** de valores (`allocate(total, pesos)`): método do maior resto, com aritmética exata (BigInt).
  - Σ partes = total, sempre. Cada parte difere da fatia ideal em menos de 1 centavo. Peso zero recebe 0.
  - Os centavos que sobram vão para os maiores restos; empate → menor índice. Com pesos iguais o resíduo fica nas **primeiras** parcelas: R$ 1.135,00 em 12× = 4 × 94,59 + 8 × 94,58; R$ 1,00 em 3× = 0,34 + 0,33 + 0,33.
  - Nos dados observados, as séries de parcelas com valores diferentes têm a **1ª parcela 1 centavo maior** e as demais iguais (compatível com o `allocate`). Resíduo de 2 centavos ou mais (todo na 1ª ou espalhado nas primeiras?) ainda não apareceu **[a confirmar, Etapa 07]**; se divergir, a regra da parcela ganha uma estratégia própria e o `allocate` segue genérico.
  - Total negativo é simétrico: `allocate(−t) = −allocate(t)` (um estorno espelha a compra: −1,00 em 3× = −0,34 − 0,33 − 0,33).
  - Erro se algum peso for negativo/não finito ou se nenhum peso for > 0.
- **Juros estimados:** arredondamento half-up por mês.
- **`CivilDate`** (implementado na Etapa 01, `packages/domain/src/civil-date.ts`): string `YYYY-MM-DD` estrita, faixa 0001–9999, aritmética por dia-época inteiro (sem `Date`).
  - Soma de meses com clamp: 31/01 + 1 mês = 28/02 (2026) ou 29/02 (2028). **Não é associativa**: 31/01 +1 +1 = 28/03, mas 31/01 + 2 = 31/03. Séries mensais (parcelas, projeções) somam `k` meses a partir da data-base, nunca encadeiam.
  - `diffDays(a, b) = a − b` em dias corridos (mesmo sinal de `compareCivil(a, b)`).
  - `civilDateAt(instante, fuso = America/Sao_Paulo)` é o único ponto que converte instante → data civil (via Intl; cobre o horário de verão histórico até 2019).

## 2. Entidades (D1)

- **Cartão:** limite, estratégia de ciclo, dia de vencimento. O do Yuri: `calendarMonth`, vencimento **dia 08** (confirmado).
- **Limite disponível** = limite − (fatura aberta + fechadas não pagas + parcelas futuras + saldo parcelado da fatura).
- **Categorias de sistema (imutáveis):**
  - `transferencia`
  - `movimento_divida`: saldo de fatura anterior, crédito e principal do parcelamento de fatura. Não é despesa nem encargo.
  - `encargos.{juros_rotativo, iof, multa, juros_mora, juros_parcelamento, juros_pix_credito, tarifa, iof_internacional}`.
- **Caixinhas/RDB:** guardar ou resgatar dinheiro é **transferência** conta ↔ reserva, nunca receita ou despesa. Nos extratos aparece "Resgate RDB". Na conta corrente também viram `lineClass = 'reserve'` (`kind = transfer`, dica `reserva`): "Aplicação RDB…", "Dinheiro guardado…", "Dinheiro resgatado…", "Aplicação/Depósito (na|em) Caixinha…", "Resgate (da) Caixinha…" e "Caixinha…" no início do título (sentido pelo sinal: saída da conta = guardou). Pix e transferências nominais são reconhecidos antes, então um Pix para "Fulano Caixinha" nunca vira reserva; no cartão essas palavras são compra comum. A chave normalizada não muda (sem efeito nas chaves de idempotência v1). Títulos exatos **[a confirmar]** na próxima importação (P15).

## 3. Ciclo e fatura (D3)

Implementação: `packages/domain/src/invoice-cycle.ts` e `invoice.ts`.

- **Estratégia por cartão** (`invoiceCycleFor(data, cfg)`, `invoicePeriodForDue(vencimento, cfg)`):
  - `calendarMonth`: a fatura que vence no dia D do mês M+1 cobre o **mês civil M inteiro, do dia 1 ao último dia**. Fecha no **último dia do mês** (31, 30, 28 ou 29), não no dia 30. **É a do Yuri, com vencimento dia 08 (confirmado):** a fatura 08-08 tem compras de 07-31; a 09-08, de 08-31.
  - `dueMinusDays(n)`: regra publicada pelo Nubank. Fecha n dias corridos antes do vencimento, e a compra **no dia do fechamento** entra na fatura seguinte. Período = [fechamento anterior, fechamento − 1].
  - **Equivalência:** com vencimento 08 e n = 7, o fechamento é o dia 01 e o período é o mês civil anterior. As duas estratégias dão o mesmo resultado em todos os dias de 2026 a 2030 (teste).
  - Exemplos (`calendarMonth`, dia 08): compra em 31/01/2026 → vence 08/02/2026; 28/02/2026 → 08/03; 29/02/2028 → 08/03/2028; 31/12/2026 → 08/01/2027. Fatura 08/03/2028 = 01/02 a 29/02/2028.
  - Exemplos (`dueMinusDays(7)`, dia 07): fatura 07/09/2026 fecha 31/08 → compra em 31/08 vai para 07/10; fatura 07/03/2026 = 31/01 a 27/02; compra em 31/12/2026 → 07/02/2027 (31/12 é o fechamento da fatura de 07/01).
- **Importação:** a fatura vem do **nome do arquivo** (`Nubank_AAAA-MM-DD.csv` = vencimento; tolera " (1)"), e todas as linhas herdam essa fatura. Os dados reais têm um lançamento tardio (compra do fim do mês numa fatura posterior), o que prova que a data da linha não serve. A função de ciclo vale só para a fatura aberta, lançamentos manuais e projeções.
- **Faturas futuras são provisórias:** o Nubank redata parcelas e Pix no crédito entre exportações (há datas depois de hoje). Reimportar compara e substitui (§4).
- **Totais** (`invoiceTotals`), no sentido da fatura (positivo = devido):
  - total = −Σ linhas, exceto "Pagamento recebido";
  - composição = compras + Pix no crédito/limite convertido + movimento de dívida + encargos + estornos = total;
  - o "Pagamento recebido" que aparece no arquivo da fatura N quita a fatura **N−1**.
  - Exemplo (fixture sintética): compras 1.539,95 + Pix no crédito 2.760,00 + parcelamento de fatura 300,00 + IOF 1,75 − estorno 30,00 = total 4.571,70.
- **Pago × total** (`paymentCoverage`): tolerância de **10 centavos**. Nos dados reais o pagamento vem 5 a 7 centavos acima do total (provável arredondamento do Pix no crédito **[a confirmar com o PDF da fatura]**). Diferença +5/+7 → `paid`; +11 → `overpaid`; −11 → `partial`; 0 pago → `unpaid`.
- **Status** (`invoiceStatus(fatura, today)`): `future` (hoje antes do período), `open` (no período), `paid` (período encerrado e coberto com tolerância, ou nada a pagar), `closed` (o resto).
- **Bordas:** pagamento antecipado; vários pagamentos parciais; pagamento maior que a fatura (saldo credor); fatura zero; fatura só com estornos (total negativo).
- **Parcelamento de Fatura** aparece como linha (`Parcelamento de Fatura (08/Outubro) - 6/6`): vai para `movimento_divida`, nunca despesa. A parcela embute juros que o CSV não separa (Etapa 09).

## 4. Importação (D4)

Formatos e pipeline: skill `importacao-nubank`. Implementação: `packages/domain/src/import/`. ADR 0013.

- **Valores:** vírgula decimal (`"- 1.234,56"`) ou ponto (`-4321.09`), decidido pelo próprio valor; `"1.234"` é rejeitado (ambíguo), nunca lido como 1.234,00. Zero nunca vira `-0`.
- **Sinal:** o CSV do cartão vem invertido (positivo = compra); o parser converte para o domínio. Conta e OFX já vêm no sentido da conta.
- **Conta:** o `Identificador` do CSV **não é único** (88 ids para 130 linhas): a entrada "Valor adicionado na conta por cartão de crédito" e o Pix enviado que ela financia compartilham o id. No OFX essa perna vem com `FITID = <uuid>:reversal`; sem o sufixo, FITID = Identificador e `MEMO` = Descrição em 130 de 130 linhas.
- **Chaves de idempotência v1** (`v1:` + JSON da tupla; ordinal = repetições da tupla no mesmo arquivo):
  - conta (CSV e OFX): `[uuid, sinal, ordinal]` → importar CSV e OFX do mesmo mês dá 0 novas;
  - fatura, linha comum: `[vencimento, data, valor, título canônico, ordinal]` → 4 compras idênticas no mesmo dia (existem nos dados reais) dão 4 lançamentos;
  - fatura, parcela: `[vencimento, título canônico sem sufixo, k, N, valor, ordinal]`, **sem a data** (parcela redatada mantém a identidade e a categoria).
  - Exemplo: `v1:["2026-03-08","2026-02-15",-800,"CAFE EXEMPLO",2]` é a 3ª compra idêntica do dia.
- **Diff** (`planInvoiceImport`): fatura substitui — casou e igual → nada; casou com data/texto diferente → atualiza (categoria fica); nova → insere; sumiu → soft delete `import_replaced`; apagada pelo Yuri (`user`) → não volta; apagada por `import_replaced`/`undo` → restaura. Conta é aditiva (`planAccountImport`): linha ausente = fora do período. Lançamento manual (sem chave) nunca é removido.
- **Saldo da conta:** âncora no `LEDGERBAL`/`DTASOF` do OFX (saldo ao fim do dia, inclusive). A cadeia `saldo(M) = saldo(M−1) + Σ TRNAMT(M)` confere exata de junho a setembro.
- **OFX:** `DTPOSTED` com hora e fuso vira data civil em São Paulo (`20260901020000[0:GMT]` → 31/08). Com hora e sem fuso, usa a data como está **[a confirmar; a norma diz GMT, o Nubank sempre manda o fuso]**. DOCTYPE/ENTITY → recusado.

## 5. Reconciliação (D5)

- **Pagamento de fatura** (`reconcileTransfers`): "Pagamento de fatura" (conta, < 0) × "Pagamento recebido" (cartão, > 0), **mesmo valor absoluto** e até **±3 dias**, o mais próximo primeiro. Se, no menor nível de distância, um lado tem dois candidatos, nada pareia e sai aviso `AMBIGUOUS_TRANSFER`. A perna sem par continua transferência ("aguardando contraparte") e nunca vira despesa. Dados reais: 4 de 4 com valor e data exatos.
  - Exemplos: conta 06/02 × cartão 09/02 → pareia (3 dias); 05/02 × 09/02 → não (4 dias); valor 1 centavo diferente → não; conta 09/02 com cartões 08/02 e 10/02 de mesmo valor → aviso.
- **Pix no crédito / limite convertido:** transferência cartão → conta, não gasto. Na conta, "Valor adicionado na conta por cartão de crédito" é a outra perna; o **gasto real** é o "Transferência enviada pelo Pix" (conta uma vez só). O lado do cartão vem 4% a 14% maior (juros embutidos) e com outra data (Pix dos dias 1–7 aparece no cartão datado de 08 ou 10), então as pernas **não** são pareadas automaticamente. Juros embutidos: Etapa 09. Até lá a fatura mostra o bloco "Pix no crédito" separado.
- **IOF e estorno** (`linkRelatedLines`):
  - `IOF de "X"` → compra de título X com data ≤ IOF (até 31 dias), a mais próxima; uma compra recebe no máximo um IOF. Dados reais: mesmo dia, ~3,5% do valor.
  - `Estorno de "X" (fantasia)` → compra X com data ≤ estorno (até 365 dias, pode estar em fatura anterior) e |valor| ≥ estorno; prefere valor igual. Sem original → aviso e o estorno fica em `estornos`.
  - Título comparado sem acento/caixa e sem sufixo de parcela; empate entre compras de valores diferentes → aviso, sem vínculo.
- **Parcelas:**
  - Reconhecer os títulos " - Parcela k/N" e " - k/N" (1 ≤ k ≤ N; `0/3` e `4/3` não são parcela; `1/1` é parcela única).
  - Um plano = título normalizado + N + valor da parcela (±1 centavo) + k consecutivos.
  - Futuro = (N−k) × o valor observado.
  - Bordas: parcela 1/1, estorno de compra parcelada, antecipação.

## 5a. Sincronização Pluggy (Etapa 05)

Implementação: `packages/domain/src/sync/` (`pluggy.ts`, `adoption.ts`). ADR 0017. Medido com os dados reais de jun–set/2026 (só proporções; exemplos abaixo são fictícios).

- **Valor:** o Pluggy manda número decimal; vira centavos lendo a representação decimal (`String(n)`), sem conta em ponto flutuante (propriedade testada para todo valor com 2 casas). Mais de 2 casas → meio-para-cima e aviso `AMOUNT_PRECISION`.
- **Sinal pelo `type`**, não pelo valor (a conta manda débito negativo; o cartão manda compra positiva): `DEBIT` < 0, `CREDIT` > 0. Compra internacional usa `amountInAccountCurrency` (BRL).
- **Data:** cartão = `creditCardMetadata.billPostDate` (a `date` vem até 1 dia depois); conta = `date` (instante UTC) no fuso de São Paulo. Campo só-data do Pluggy chega como meia-noite UTC (`2026-08-10T00:00:00.000Z` no vencimento da fatura) e é lido como a própria data, nunca convertido (voltaria um dia). Com a conversão, 100% das datas da conta batem com o CSV.
- **Descrição reescrita no padrão do CSV** (`mapPluggyTransaction`), para `classifyNubankLine` e `merchantKey` darem o mesmo resultado:

| Pluggy (`operationType`, texto) | Vira |
|---|---|
| conta, PIX, `Transferência enviada[ pelo Pix]\|NOME` | `Transferência enviada pelo Pix - NOME - <doc>` |
| conta, PIX, `Transferência Recebida\|NOME`, pagador de outro banco | `Transferência recebida pelo Pix - NOME - <doc>` |
| idem, pagador Nubank (banco 260) | `Transferência Recebida - NOME - <doc>` (o CSV não diz "pelo Pix"; 4 de 4) |
| conta, `Valor adicionado na conta por cartão de crédito \| …` | `Valor adicionado na conta por cartão de crédito - …` |
| conta, OUTROS, `Resgate de Cashback` (entrada) | `Crédito em conta` (como no CSV; a categoria do Pluggy vai em `sourceCategory`) |
| conta, `Pagamento de fatura`, `Crédito em conta`, `Resgate RDB` | iguais |
| cartão, OPERACOES_CREDITO_CONTRATADAS_CARTAO, `NOME` | `Pix no Crédito - NOME` |
| idem, `Limite convertido…` / `Parcelamento de Fatura k/N` | título do CSV com ` - k/N` |
| cartão, compra parcelada `LOJA 3/10` | `LOJA - Parcela 3/10` (k/N sempre do metadado, nunca do título) |
| cartão, TARIFA `IOF de compra internacional` | `IOF de "X"`, X = compra em moeda estrangeira do mesmo dia (`mapPluggyTransactions`); sem ela, `IOF de "compra internacional"` |
| cartão, ESTORNO `Estorno de compra` | `Estorno de "X"`, X = compra de mesmo valor mais recente; sem ela, `Estorno de "compra"` |
| sem regra | texto como veio (`cabeça - cauda`) e aviso `UNKNOWN_DESCRIPTION` |

  - `<doc>` no formato do extrato: CPF mascarado (`•••.456.789-••`; o CPF completo do Pluggy nunca é gravado), CNPJ completo. Dá o `docKind` da entidade.
  - Parcela única (1/1) não ganha sufixo **[a confirmar]**; parcela inválida (0/3, 4/3) → sem parcela e aviso.
  - **Medido:** conta → lineClass+kind iguais em 100%, `merchantKey` igual em ~92% (as diferenças são só empresas pagas por Pix: o Pluggy traz a razão social e o CSV o nome curto; pessoas 100%). Cartão → lineClass+kind 100%, `merchantKey` ~99% (o resto: sufixo de marketplace que o Pluggy omite), descrição idêntica ~96%.
- **Fatura** (`invoiceForPluggyLine`): com `billId`, o vencimento real da bill (08, 09 ou 10, por dia útil) vira o **vencimento nominal do ciclo** mais próximo (`dueDay` do cartão; o mesmo do nome do CSV). Deslocamento > 5 dias → aviso. Sem `billId` (fatura aberta) ou bill desconhecida → `invoiceCycleFor(billPostDate)`. Medido: 100% das linhas casadas caem na mesma fatura do arquivo CSV.
  - Exemplos: bill vence 10/08 → fatura 08/08; compra sem bill em 31/12/2026 → fatura 08/01/2027; com `dueDay` 28, bill adiada para 02/03 → fatura 28/02.
- **Adoção** (`planAdoption`): lançamento do Pluggy que já existe (importado por arquivo, sem `external_id`) é adotado em vez de inserido. Passes: (1) exato conta + data + valor, repetidos pareiam pela mesma chave e depois pelo ordinal; (2) mesma data e valor ±1 centavo; (3) parcela k/N igual, valor ±1 centavo, data até 45 dias (redatada); (4) data ±1 dia (compra do dia 30 lançada no dia 1); (5) **par único**: valor ±1 centavo e data até 10 dias, chave livre, só quando cada lado tem exatamente um candidato (mesmo sinal; os dois parcela com a mesma k/N ou nenhum parcela). Os passes 2–4 exigem a mesma chave (`merchantKey`) dos dois lados, mesmo sinal e mesma k/N; o par mais próximo vence. Linha com o mesmo `external_id` → `known`. O chamador inclui as linhas apagadas, para que não voltem.
  - Por que ±1 centavo: o Pluggy manda Pix no crédito, limite convertido e IOF **1 centavo acima** do CSV (em todos os casos observados).
  - **Medido:** conta 100% adotada (todas exatas). Cartão ~99,6% (95% exatas, 4% por ±1 centavo, o resto parcela redatada e ±1 dia). Sobravam ~0,4% (séries antigas de pagamento parcelado cujo título no CSV não tem "Pix no Crédito", P18, e um Pix no crédito com data do CSV 7 dias depois): o passe 5 os adota. Validação ponta a ponta com os dados reais (2026-10-01, tarefa #8): 100% adotados na conta e no cartão, zero duplicatas, nos três sentidos (arquivo antes, sync no meio, sync antes).
- **Pendentes** (`PENDING`): entram como os confirmados. No cartão são as compras da fatura aberta (no item real, cerca de um quarto das linhas, inclusive o ciclo que acabou de fechar e ainda não virou bill); pulá-las atrasaria o gasto do mês até a fatura fechar. Se o id mudar ao confirmar (P19), a linha já ligada cujo id sumiu da busca é re-ligada pelos mesmos passes da adoção; sem par, aviso `PLUGGY_LINE_VANISHED` (nada é apagado).
- **Caixinha** (`caixinhaBalance`): soma de `balance` dos investimentos **da Nu Financeira** (`isCaixinhaInvestment`: raiz do CNPJ do emissor 30.680.829, ou o nome do emissor; sem emissor, conta) que não estão `TOTAL_WITHDRAWAL`. O item real tem CDBs de outro emissor (comprados na plataforma de investimentos), que **não** são Caixinha e ficam fora da soma.
- **Saldo do dia e snapshot vigente** (`snapshotPrecedence`, `apps/api/src/services/balance-snapshots.ts`): a sync grava um snapshot `pluggy` com a data de hoje (conta e Caixinha). Pode haver, na mesma conta, snapshots de origens diferentes. Vale **um** só, pela mesma regra no saldo das contas (`accounts.list`) e no progresso da Caixinha (`savingsGoals.list`): (1) a data mais recente vence, qualquer que seja a origem; (2) na mesma data, `pluggy` > `ofx_ledgerbal` > `manual` (dado do banco é mais confiável que o informado à mão). Ex.: manual de R$ 222,22 e pluggy de R$ 300,00 em 30/09 → vale o pluggy, mesmo que o manual tenha sido gravado depois; manual em 30/09 e pluggy em 29/09 → vale o manual. O manual do mesmo dia continua gravado (auditado) e volta a valer se o pluggy for desfeito.
- **Validade do consentimento** (`consentExpiresAt`): o texto do Pluggy é normalizado ao gravar para instante ISO em UTC: com fuso, respeitado; data e hora sem fuso, hora de São Paulo; só data, 00:00 de São Paulo; inválido → `null` (a leitura do estado também normaliza, então valor antigo fora do formato não quebra o status).

## 6. Classificação (D6)

- **Natureza** (`classifyNubankLine`, ADR 0012): só `regular` entra em gastos e receitas.

| Entidade | Linha | `lineClass` | `kind` | dica de sistema |
|---|---|---|---|---|
| cartão | Pagamento recebido | invoice_payment | transfer | pagamento_fatura |
| cartão | Pix no Crédito - X | pix_credit | transfer | pix_credito |
| cartão | Limite convertido em saldo… | credit_limit_conversion | transfer | limite_convertido |
| cartão | IOF de "X" | iof | regular | iof_internacional |
| cartão | Estorno de "X" | refund | regular | estorno |
| cartão | Parcelamento de Fatura | invoice_installment | debt_movement | parcelamento_fatura |
| conta | Pagamento de fatura | invoice_payment | transfer | pagamento_fatura |
| conta | Valor adicionado na conta por cartão de crédito | pix_credit_deposit | transfer | pix_credito |
| conta | Resgate RDB | reserve | transfer | reserva |
| conta | Crédito em conta | account_credit | regular, **a classificar** | — |
| conta | Pix/transferência enviada ou recebida | pix_sent… | regular | — |

- **"Crédito em conta" não é receita por padrão:** fica *a classificar* (`needsReview`) e o Claude pergunta ao Yuri. Os grandes podem ser a outra perna do "Limite convertido em saldo" (o lado do cartão vem ~11% maior); os pequenos são desconhecidos **[a confirmar]**.
- Linha de um tipo que não pertence à entidade do arquivo vira compra/outra regular, nunca transferência por engano.
- **Normalização** (`normalizeDescription` → `{key, kind, counterparty?, docKind?, platform?, installment?, ref?}`), base das regras de categoria e da chave de idempotência:
  1. sufixo de parcela extraído; sem acento, maiúsculas, espaços colapsados;
  2. linhas estruturadas: Pix no crédito (`PIX NO CREDITO <NOME>`), Pix da conta (`PIX <NOME>`, ancorado no CPF mascarado/CNPJ porque o nome do banco às vezes contém " - "; documento, banco e agência descartados; `docKind` cpf/cnpj guardado), `IOF <X>`, `ESTORNO <X>`;
  3. compras: prefixo de gateway descartado (`DL MP PG EBN PB EC ZIG IG MTD JIM.COM` + `*`; significado das siglas **[a confirmar]**); prefixo de plataforma guardado e mantido na chave com o nome canônico (`Ifd*X` → `IFOOD X`, `MERCADOLIVRE`, `SHOPEE`, `AMAZON`, `99FOOD`);
  4. tira documentos, 8 dígitos colados no início (MEI), números com 5+ dígitos e alfanuméricos com 4+ dígitos (pedidos); pontuação vira espaço;
  5. constantes: `PAGAMENTO RECEBIDO`, `PAGAMENTO DE FATURA`, `CREDITO EM CONTA`, `LIMITE CONVERTIDO EM SALDO`, `PARCELAMENTO DE FATURA`, `RESGATE RDB`…; vazio → `SEM DESCRICAO`.
  - Propriedades testadas: idempotente (`n(n(x)) = n(x)`), invariante a acento/caixa/espaços, sufixo de parcela não altera o resto, nunca vazia.
  - Mudar a normalização muda as chaves v1: exige `v2` (ADR 0013).
- Regras de categoria ordenadas, primeira que casar vence, sobre a chave (`equals | prefix | contains`). Uma correção manual gera uma regra nova e nunca é sobrescrita por regra.
- O classificador de encargos usa lista configurável. Títulos de juros rotativos, multa e mora ainda não apareceram nos extratos (o Yuri pagou integral de junho a setembro) **[a confirmar]**.
- Linha não reconhecida vai para o relatório como "não classificada". Nunca descartar.

## 6a. Categorias, regras e entidades (Etapa 03, Marco B)

Implementação: `packages/domain/src/categories/` e `src/merchants/`.

- **Taxonomia** (`CATEGORY_TAXONOMY`, seed da migration 0006): 2 níveis, chave estável (`moradia.aluguel`), `kind` (`expense | income | transfer | debt | fee`), `isEssential`, `color` (chave de token) e `icon` (lista fechada do Lucide, `CATEGORY_ICONS`).
  - Grupos de gasto: Moradia, Alimentação (inclui **Marmita e refeição do dia a dia**), Transporte, Saúde, Contas e assinaturas, Compras, Lazer, Educação, Cuidados pessoais, Pessoas e família, Pets, Impostos e taxas, **Dívidas** (P13: pagamento de dívida/empréstimo em outro banco é gasto), Outros.
  - Receitas: **Salário** (P12), **Cashback** (P11), Reembolsos, Rendimentos, Outras.
  - Sistema (`systemKey`, fora do seletor): `transferencia.*`, `movimento_divida.*`, `encargos.*`, `estornos` (estorno sem compra original), `a_classificar` (visto pelo Claude, esperando o Yuri; nos relatórios conta como sem categoria).
  - Cores: gastos alternam `cat-1…cat-5`; receitas `cat-6`; Outros e sistema `cat-neutral`; encargos `interest`. Filhas herdam a cor do grupo.
  - Essenciais seguem a P8 (aluguel, condomínio, contas de casa, mercado, marmita, farmácia, consultas, plano, combustível, transporte público, celular, impostos) **[a confirmar]**.
  - Dica de sistema da importação → categoria: `systemCategoryKeyForHint` (ex.: `iof_internacional` → `encargos.iof_internacional`; `estorno` → `estornos` só sem original).
- **Regras** (`matchRule`): sobre `normalizeDescription(d).key`; `equals`, `prefix` (em fronteira de palavra: "ZOOM" casa "ZOOM TRIP", não "ZOOMRIDES") ou `contains`; filtros opcionais de conta e sinal (zero não casa sinal nenhum). Ordem: `priority` crescente → equals, prefix, contains → padrão mais longo → id; a primeira vence. `suggestGroupKey(d)` = chave normalizada, que vira padrão `equals` ao "lembrar para os parecidos".
- **Entidades** (`merchantKey(descricao, conta)`): o Yuri dá apelido e categoria padrão a cada estabelecimento, pessoa ou órgão.
  - Pix e transferências nominais, nas duas pontas ("Pix no Crédito - X" no cartão; "Transferência enviada/recebida [pelo Pix] - X - doc" na conta): `PIX:<NOME>`.
  - Estorno de "X" → entidade de X. IOF de "X" → entidade de X, mas é linha de sistema (categoria vem da dica, não da entidade).
  - Demais: a chave normalizada. Linhas de sistema (pagamento de fatura, limite convertido, "Valor adicionado…", parcelamento de fatura, reserva, "Crédito em conta") não criam entidade.
  - Tipo (`inferMerchantKind`): órgão público por nome (Receita Federal, Prefeitura, Detran…) → CPF → pessoa; CNPJ → empresa; compra no cartão → empresa; Pix com termo de empresa (LTDA, PAGAMENTOS…) → empresa; Pix com 2–6 palavras só de letras → pessoa (média); resto → empresa (baixa).
  - Merges (`suggestMerchantMerges`): nota 0–1 por nome compacto igual (sem meses, sufixos societários, numerais), cobertura de palavras (prefixo com ≥ 4 letras conta; palavras genéricas pesam 0,3) e prefixo comum. Pix × Pix com 1º nome diferente fica em 0,5. Nos dados reais, com corte 0,6, saem 15 grupos plausíveis (variações de app de transporte, de streaming, de assinatura com o mês no nome, nome truncado, Pix × compra da mesma empresa); dois nomes que só começam igual ficam no limite (0,6) **[a confirmar com o Yuri]**. Nada é juntado sozinho.

## 7. Algoritmos de inteligência

Todos devolvem `{ result, assumptions[], steps[], warnings[] }` e recebem `today`.

**A. Auditoria de juros** (histórico mínimo: 1 fatura; tendência com 3–6)
- Encargos somados por fatura e por subtipo.
- Taxa implícita = encargos de N+1 ÷ saldo financiado de N.
- Atribuição proporcional ao que é essencial no cartão. Operações com taxa própria (Pix no crédito, boleto no cartão) recebem 100% dos seus encargos.
- Audita o que foi cobrado; não recalcula o que o Nubank cobraria.

**B. Gastos fixos** (mínimo 3 meses; estável com 6; recorrências anuais com 13)
- Grupos por descrição normalizada ou contraparte.
- É recorrente se aparece em ≥3 dos últimos 4 ciclos com intervalo de 25–35 dias.
- Fixo se o valor varia até ±15%. Consumo variável se o coeficiente de variação é ≤40% numa categoria de consumo.
- A marcação manual prevalece. Com 2 meses, só gera "candidato".

**C. Projeção** (parcelas: já; variável: 3 ciclos)
- Fatura projetada em faixa p25, mediana e p75 = parcelas + recorrentes + variável + encargos.
- Caixa mês a mês, com alerta para o mês em que "vai precisar de crédito".

**D. Plano de saída do crédito**
- **O degrau da transição:** no mês em que um fixo migra do cartão para o débito, ele é pago duas vezes (na fatura do mês anterior e no débito do mês corrente). A reserva de transição ≈ Σ dos fixos que vão migrar, e a migração pode ser faseada.
- Simulação mês a mês. A sobra é alocada nesta ordem:
  1. Nunca usar rotativo; se não fechar, comparar o CET do parcelamento de fatura.
  2. Nenhum parcelamento novo.
  3. Avalanche na dívida mais cara.
  4. Reserva para migrar o próximo fixo (os que têm taxa própria migram primeiro).
  5. Colchão.
- Cenários conservador, moderado e agressivo.
- Saídas:
  - reserva mensal;
  - mês de migração de cada fixo;
  - mês de independência do crédito;
  - economia de juros em relação à linha de base.
- Se nenhum cenário for viável: calcular o corte mínimo viável por busca binária.

**E. Resumo mensal** (`monthlySummary`, `overview`; Etapa 03)
- Competência = data do lançamento. Só `kind = regular`; categoria `transfer`/`debt` também fica de fora.
- Gastos = Σ(−valor) em categorias `expense`/`fee` + saídas sem categoria. Estorno abate a categoria (a própria, ou a da compra ligada se não tiver).
- Receitas = Σ valor em categorias `income`. Entrada sem categoria fica **pendente** (não é receita sem decisão).
- Resultado = receitas − gastos. Encargos = parte `fee` dos gastos, informada à parte.
- Σ grupos de gasto + sem categoria = gastos (exato; testado com fast-check). Maiores entidades: gastos sem encargos, pelo apelido ou pela `merchantKey`.
- Exemplo: aluguel 1.500,00 + mercado 80,00 + restaurante 20,00 + IOF 2,10 = gastos 1.602,10 (encargos 2,10); salário 5.000,00 + cashback 25,00 = receitas 5.025,00; resultado 3.422,90.

**F. Custo do Pix no crédito** (`pixCreditCost`; Etapa 03)
- Principal = Pix enviado na conta com a perna "Valor adicionado na conta por cartão de crédito" do mesmo dia e valor. Pix sem essa perna saiu do saldo.
- Total no cartão = Σ parcelas de "Pix no Crédito - <nome>" (série: mesma chave, mesmo N, k consecutivos, ±1 centavo), incluindo as futuras; parcela não importada é estimada pelo valor das outras.
- Casamento: mesmo favorecido (igual ou prefixo ≥ 10 letras, porque o Nubank trunca), 1ª parcela de 0 a 31 dias depois do Pix (+31 por parcela anterior faltante), total ≥ principal e acréscimo ≤ 25% + 10% por parcela extra. Guloso: menor distância, depois menor total (com a mesma data no cartão, o Pix mais próximo leva o menor custo).
- Custo = total − principal; % em pontos-base sobre o principal (sem anualizar). Agregados por mês (data do Pix) e por favorecido; não casados à parte.
- Limite convertido: "Crédito em conta" × "Limite convertido em saldo[ - k/N]", janela de 35 dias, mesmo teto. Sem nome, é o casamento menos seguro **[a confirmar]**.
- Dados reais (jun–set/2026): **todos** os Pix no crédito casados (e todas as séries do cartão), assim como os limites convertidos. Pix parcelado tem a 1ª parcela datada até ~25 dias depois do Pix.
- Exemplo: Pix de 900,00 pago em 3 × 393,34/393,33/393,33 = 1.180,00 → custo 280,00 (31,11%).

**G. Metas e Caixinha** (`packages/domain/src/plan/`; Etapa 04, ADR 0016)

- **Teto em vigor no mês M** (`resolveBudgets`): um por alvo (`category:<id>` ou `merchant:<id>`). Vale a linha com `monthFrom ≤ M ≤ monthTo` (`null` = sem fim). Com mais de uma: a mais específica (intervalo fechado mais curto; aberto perde para qualquer fechado), depois `monthFrom` mais recente, depois o menor `id`.
  - Exemplo: lazer R$ 300 de set a out + R$ 350 a partir de nov + R$ 500 só em dez → out = 300; nov = 350; dez = 500; jan = 350.
- **Gasto do alvo** (`budgetSpentCents` sobre `monthlySummary` do mês): categoria pai = total do grupo (filhas + lançamento direto no pai); filha = a filha; entidade = `expensesByMerchant` (todas as entidades identificadas, sem corte; sem encargos, como em "maiores entidades"). Só `regular`, estorno abate, sem transferência, Caixinha nem movimento de dívida. Teto de entidade e teto da categoria dela são independentes.
- **Status** (`budgetStatus`; limiares configuráveis):
  - Mês corrente: esperado = teto × dia ÷ diasNoMês, ao centavo mais próximo (meio para cima); o dia de hoje conta como decorrido (dia 1 = teto/dias; último dia = teto).
    1. `over` se gasto ≥ 100% do teto (teto zero só estoura com gasto > 0);
    2. `attention` se gasto ≥ 80% do teto;
    3. `attention` pelo ritmo se gasto > esperado, **a partir do dia 5** e com diferença ≥ **5% do teto** (sem alarme no começo do mês nem por centavos);
    4. `ok`.
  - Mês fechado: `over` se gasto > teto; senão `achieved` (gastar exatamente o teto é meta atingida). Esperado = teto.
  - Mês futuro: `upcoming` (esperado 0).
  - `usedRatio` = max(0, gasto) ÷ teto (teto zero: 1 se gastou, senão 0). `remainingCents` = teto − gasto (negativo = estourou nesse valor). `reason` explica em português.
  - Exemplo (setembro, 30 dias, teto R$ 300,00): dia 10 com R$ 120,00 → esperado R$ 100,00, diferença R$ 20,00 ≥ R$ 15,00 → atenção; dia 10 com R$ 110,00 → ok; dia 3 com R$ 200,00 → ok (carência), dia 3 com R$ 240,00 → atenção (80%).
- **Caixinha** (`savingsProgress`):
  - Fluxo = linha `reserve` da conta no sinal da Caixinha (`reserveFlowCents`: saída da conta = guardou > 0).
  - Saldo = último snapshot + Σ fluxos com data **depois** da do snapshot (snapshot = saldo ao fim do dia, como o `LEDGERBAL`) **[a confirmar]**; sem snapshot, Σ de todos os fluxos. Fluxo depois de `today` não entra. Rendimento só entra com novo snapshot.
  - Marcos em ordem crescente: alcançados (≤ saldo) e o próximo, com quanto falta.
  - Média = Σ fluxos dos 3 meses fechados antes do mês de `today` ÷ 3 (mês sem fluxo = 0; meio centavo para longe do zero). Conta fluxos de antes do snapshot (mede o hábito).
  - Previsão = mês corrente + ⌈falta ÷ média⌉ (conservador: o mês corrente não conta como cheio). Média ≤ 0 → sem previsão; > 600 meses → sem previsão; meta atingida → mês corrente. `explanation[]` traz premissas e passos.
  - Exemplo: meta R$ 8.000,00, saldo R$ 2.000,00, guardou R$ 6.000,00 nos 3 últimos meses fechados → média R$ 2.000,00 → faltam R$ 6.000,00 → 3 meses → em outubro, previsão para janeiro.
- **Quanto ainda posso gastar** (Etapa 06): por meta, *pode gastar* = teto − gasto; *por dia* = ⌊pode gastar ÷ dias que faltam (contando hoje)⌋, só no mês corrente e com pode gastar > 0. O gasto se divide em *parcelas antigas* (parcela k/N com k ≥ 2 de compra passada, `committedCents`) e *compras novas* (à vista, 1/1 e 1/N). Estorno com k ≥ 2 abate parcelas antigas; sem parcela, abate compras novas.
  - *Livre nos limites* = soma dos pode gastar positivos só das metas de categoria; com teto no pai e numa filha, conta só o do pai. Metas de entidade não entram (contariam duas vezes).
  - *Sem limite* = gasto do mês nas categorias de despesa não cobertas por teto (nem pelo pai); encargos, transferências e Caixinha fora; o gasto sem categoria aparece à parte.
  - Gasto exatamente no teto no mês corrente: status `over`, exibido como "No teto".
  - Exemplo: teto R$ 400,00, parcelas antigas R$ 320,00, compras novas R$ 30,00, dia 12 de 31 → pode gastar R$ 50,00, ≈ R$ 2,50/dia.

## 8. Referências do contrato Nubank (conferir)

- Mora de 1% a.m. e multa de 2%. O rotativo capitaliza diariamente (base 30) e pode ser parcelado automaticamente no vencimento seguinte.
- Pix no crédito: até 12x, com juros + IOF (0,38% + 0,0082% ao dia), limite de R$ 15 mil por ciclo.

## Perguntas

| # | Pergunta | Default até resposta | Até a etapa |
|---|---|---|---|
| P1 | ~~Dia de vencimento? Em qual fatura caiu uma compra feita no dia 30 ou 31?~~ **Respondida (extratos, 2026-10-01):** vencimento dia 08, fatura = mês civil anterior inteiro. | — | — |
| P2 | Como paga a fatura (integral, mínimo, parcial)? Tem parcelamento de fatura ativo? Caiu no rotativo nos últimos 6 meses? **Extratos:** integral de jun a set; o parcelamento de fatura terminou (6/6 em jun). | modelar os três casos | 05 |
| P3 | Como o aluguel vai para o cartão (Pix no crédito, boleto, direto)? À vista ou parcelado? Valor e dia? | — | 09 |
| P4 | Outros produtos: cartões adicionais ou virtuais, outro banco, caixinhas/RDB, NuInvest, empréstimos? | conta + 1 cartão + caixinha como Reserva | 03 |
| P5 | Renda fixa ou variável? Dia do pagamento? Líquido? 13º e férias? | fixa, informada manualmente | 07 |
| P6 | Tem reserva hoje? Quanto? | 0 | 10 |
| P7 | Limite total e limite disponível do cartão hoje? | — | 05 |
| P8 | Lista de essenciais: aluguel, condomínio, energia, água, gás, internet, celular, mercado, farmácia, transporte. Confirma? | essa lista | 06 |
| P9 | Meta do plano: prazo? Aceita corte no variável? Tem renda extra possível? | cenários 0/15/30% | 10 |
| P10 | Usa saque no crédito, antecipação de parcelas ou "pagar boleto com cartão"? | não | 09 |
| P11 | ~~Os "Crédito em conta" de valor pequeno são o quê?~~ **Respondida (2026-10-01):** cashback mensal de valor pequeno → receita "Cashback". Os grandes seguem como contraparte do "limite convertido em saldo" (transferência). | receita (Cashback) | 03 |
| P12 | ~~A entrada mensal fixa por Pix é salário?~~ **Respondida (2026-10-01):** sim, é o salário → receita "Salário". | receita (Salário) | 03 |
| P13 | ~~Manda Pix para contas suas em outro banco?~~ **Respondida (2026-10-01):** Pix para conta própria em outro banco que paga uma dívida com aquele banco → despesa "Dívidas" (não é transferência). Pix pelo crédito é caso central. | despesa (Dívidas) | 03 |
| P15 | Como a Caixinha aparece no CSV/OFX da conta hoje ("Aplicação RDB", "Dinheiro guardado", nome da caixinha)? | variações da §2 como reserva | 04 |
| P16 | O saldo informado da Caixinha já inclui o que foi guardado no mesmo dia? | sim (fluxo do mesmo dia não soma) | 04 |
| P17 | Gastar exatamente o teto: no mês corrente é "estourou" (acabou) e no fechado é "atingida". Faz sentido? | assim | 04 |
| P14 | Pode exportar o PDF de uma fatura? Explica os 5–7 centavos entre o total e o pagamento. | tolerância 10 centavos | 04 |
| P18 | Havia pagamentos parcelados no cartão em que o título da fatura era só o nome da empresa (sem "Pix no Crédito"), por exemplo um boleto pago no cartão? O Pluggy marca esses como Pix no crédito. | tratar como Pix no crédito | 05 |
| P19 | (Técnica, 2ª sincronização) Lançamento `PENDING` do cartão mantém o mesmo `id` quando vira `POSTED`? Se não, o pendente precisa sumir quando some do Pluggy. | o backend remove pendentes que não voltaram | 05 |

## Amostras

- **Recebidas em 2026-10-01** (em `docs/extratos/`, fora do git): 6 faturas CSV (vencimentos 08/07 a 08/12/2026) e 4 meses de conta (jun–set) em CSV, OFX e PDF. Validaram §3–§6.
- Ainda faltam, para a Etapa 07: o **PDF de uma fatura** (explica os 5–7 centavos e os encargos embutidos) e, quando houver, uma fatura com pagamento parcial, rotativo ou multa.
- Tudo com o nome original do arquivo, sem abrir no Excel. Os originais ficam fora do git; fixtures são **sintéticas** em `packages/domain/test/fixtures/nubank/` (nunca cópia de extrato real).
