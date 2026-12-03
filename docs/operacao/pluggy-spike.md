# Teste do MeuPluggy (spike local)

Scripts locais para decidir se a etapa 05 é a sincronização automática. Não tocam em produção, API ou web.

## Pré-requisitos (Yuri)

1. Conta em meu.pluggy.ai, com o Nubank conectado.
2. Aplicação em dashboard.pluggy.ai (gera Client ID e Client Secret).
3. Uma conexão (item) com o conector "MeuPluggy": gera o item ID.

## Rodar

```
pnpm pluggy:setup    # pergunta Client ID, Secret (sem eco) e item ID; valida; diz "ok, conectado: N contas"
pnpm pluggy:spike    # baixa e compara; item ID opcional: pnpm pluggy:spike <itemId>
```

## O que grava e onde

- `.env.pluggy` (raiz, modo 0600): credenciais. Fora do git e do Docker (`.env.*`). Nunca é impresso.
- `docs/extratos/pluggy/*.json`: JSON cru (item, contas, transações por conta, faturas, investimentos). Fora do git (`docs/extratos/`).

## O que imprime (só agregados)

- Status do item e data da última atualização; nº de contas e se há saldo/limite (sim/não).
- Por conta corrente e por cartão, por mês: nº e soma no Pluggy vs. nos CSV locais; casados por (data, valor) e por (data ±1 dia, valor); sobras de cada lado.
- Cartão: quantos lançamentos parecem Pix/limite convertido (contagem por categoria do Pluggy) e tipos de lançamento.
- Faturas: quantas, quantas com total, vencimento e fechamento.
- Investimentos (Caixinha): quantidade, saldo presente (sim/não), data mais recente.

Período baixado: 2026-06-01 até hoje. A comparação usa os CSV de `docs/extratos` (conta e fatura), via `parseStatement` do domínio. Exemplo de saída (fictício): `2026-08 |   42  -R$ 1234,00 |   41  -R$ 1200,00 |  40 | 1 | 1 | 0`.

## Erros

401/403: confira Client ID/Secret e rode `pnpm pluggy:setup` de novo. Há timeout de 30 s e 3 tentativas (rede, 429, 5xx). Mensagens de erro nunca incluem headers nem chaves.

## Notas da API

`POST /auth` devolve `apiKey` (header `X-API-KEY`). O `GET /transactions` (paginado) foi marcado como obsoleto pela Pluggy até 2026-12-31 (substituto `/v2/transactions`, por cursor): ok para o teste, migrar se a etapa 05 seguir.
