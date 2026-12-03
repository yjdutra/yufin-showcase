# Estratégia de testes

Objetivo: **provar que funciona com o menor custo de tempo e processamento**. Testes rodam no fechamento de cada etapa (`/fechar-etapa`), não a cada tarefa.

## Princípios

1. **O domínio carrega o peso.** As regras que podem dar prejuízo real (ciclo de fatura, transferência conta→cartão, parcelamentos, juros, saldo consolidado, parsers Nubank) vivem em `packages/domain` como funções puras. É aí que se concentra a cobertura: testes unitários rápidos, sem banco, sem rede, milissegundos cada.
2. **As bordas só provam o encaixe.** API, MCP e web recebem testes de *fumaça/contrato*: poucos casos que atravessam a camada inteira e confirmam que o fio está ligado. Não repetem a matriz de casos do domínio.
3. **Só o que mudou.** A suíte de fechamento roda apenas os pacotes afetados pelo diff da etapa (Turborepo `--filter=...[<ref-inicio-etapa>]`). A suíte completa roda só antes de deploy.
4. **Fixtures pequenas e reais.** Um punhado de linhas anonimizadas de extratos Nubank reais em `packages/domain/test/fixtures/`, nunca arquivos inteiros.
5. **Sem serviços externos em teste.** Banco via PGlite (Postgres em processo) ou schema isolado; nada de Docker obrigatório para rodar a suíte.

## Camadas e orçamento de tempo

| Camada | Ferramenta | O que cobre | Meta de tempo |
|---|---|---|---|
| Estática | `tsc --noEmit`, ESLint | Tipos e contratos Zod compartilhados | < 20 s |
| Domínio (unit) | Vitest | Regras financeiras, parsers, cálculos; inclui testes de propriedade (fast-check) para invariantes de dinheiro | < 10 s |
| API (contrato) | Vitest + `app.inject` / PGlite | 1 caminho feliz + 1 erro por rota nova; migrations sobem do zero | < 30 s |
| MCP (contrato) | Vitest + cliente MCP em memória | `listTools` bate com o esperado; 1 chamada por tool nova com schema válido | < 15 s |
| Web (fumaça) | Playwright, viewport 390×844 | 1 roteiro por tela nova: carrega, mostra dado, sem erro no console | < 60 s |

Tempo alvo do fechamento de etapa: **< 3 minutos**.

## Invariantes que todo teste de domínio protege

- Dinheiro é inteiro em centavos; nunca `number` com casas decimais.
- Soma de uma transferência entre entidades é zero no consolidado (pagamento de fatura não é despesa).
- A função de ciclo (por estratégia: `calendarMonth` e `dueMinusDays`) atribui cada data a exatamente uma fatura, sem lacunas nem sobreposição. Casos de borda: fevereiro, dia 31, dia do fechamento, virada de ano, fuso `America/Sao_Paulo`.
- Toda mutação gera operação auditada e `undo_operation` restaura o estado anterior.
- Parcelamento de N vezes gera N lançamentos cuja soma é igual ao total (resíduo de arredondamento na primeira ou na última parcela, conforme regra documentada).
- Importar o mesmo extrato duas vezes não duplica transações (idempotência).

## Scripts (a criar na Etapa 01)

| Script | Uso |
|---|---|
| `pnpm check` | typecheck + lint dos pacotes afetados (uso livre durante a execução) |
| `pnpm test:etapa` | suíte de fechamento: estática + unit + contrato dos pacotes afetados + fumaça web das telas afetadas |
| `pnpm test:full` | tudo, antes de deploy |
