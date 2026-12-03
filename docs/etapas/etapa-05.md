# Etapa 05: Atualização diária automática (MeuPluggy / Open Finance)

**Status:** concluída em 2026-10-01 (ref de início `24abd5f`).

## Entregue

- **Sincronização automática** com o MeuPluggy às 07:00, 13:00 e 19:00 (São Paulo), e uma vez depois do boot se a última passou de 8 h. Sempre aditiva e desfazível (ADR 0017).
- **Adoção nos dois sentidos:** o que já veio por arquivo não duplica, e arquivo mandado depois também não. A validação local com os dados reais deu 100% de adoção na conta e no cartão, zero duplicatas, e saldo da conta igual ao do banco.
- **Saldos:** conta corrente e Caixinha (só a da Nu Financeira) via snapshot `pluggy`, com precedência sobre o manual no mesmo dia; limite do cartão.
- **Web:** "Atualizado automaticamente…", botão "Atualizar agora", faixa de erro ou consentimento, vazios da primeira atualização.
- **MCP:** `get_sync_status` e `sync_now`; a skill `atualizar-financas` sincroniza primeiro e usa arquivos como reserva.
- **Infra:** `pnpm prod:setup pluggy` grava a chave no Railway.
- **Gates:** `pnpm test:etapa` verde; segurança sem crítico/alto (E5-B1 corrigido antes do commit); revisão visual sem bloqueante (médios e baixos corrigidos).

## Dívidas

- Desfazer uma sincronização com o agendador ligado: a próxima execução traz as linhas de volta. Para tirar de vez, usar `delete_transaction`.
- CDB de outro banco fica fora da Caixinha, à espera da confirmação do Yuri.
- A faixa de consentimento vencido usa a variante erro (vermelha); avaliar âmbar.
- O vazio com a sincronização desligada não convida a conectar o MeuPluggy.
- A trava entre processos (`pg_try_advisory_xact_lock`) só foi testada com o mutex em memória.

## Contexto

O Yuri hoje atualiza o YuFin mandando os extratos no chat. Ele quer que os gastos entrem sozinhos, todo dia ("no momento essa é a feature de mais interesse").

O teste do MeuPluggy na etapa 04 aprovou o caminho. Ele mediu (jun–set/2026, Pluggy × CSV):
- **Conta corrente:** 100% dos lançamentos casam por valor.
- **Cartão:** 94% casam exatamente por data + valor, usando `creditCardMetadata.billPostDate`. As sobras são Pix no crédito, encargos, IOF e estornos.
- **Faturas:** vêm com total, vencimento e fechamento.
- **Caixinha:** aparece em `/investments`, como CDBs com saldo.

As credenciais já estão em `.env.pluggy` (local), e o item MeuPluggy está `UPDATED`.

**Diferenças descobertas no teste (dados reais, só no padrão):**

| | No Pluggy | No CSV |
|---|---|---|
| Descrição da conta | `"Transferência enviada\|NOME"`, mais `operationType` (PIX, TRANSFERENCIA_MESMA_INSTITUICAO, OUTROS…) | `"Transferência enviada pelo Pix - NOME - …"` |
| Descrição do cartão | Igual em ~88% | — |
| Data do cartão | `billPostDate` | data da linha |
| Fatura | `billId` em ~74% das linhas; o resto é a fatura aberta | nome do arquivo |

- `/v2/transactions` funciona por cursor; o `/transactions` v1 já responde 410.

**Critério de pronto**
- **Sem o Yuri fazer nada**, o YuFin busca no Pluggy 3 vezes por dia. Grava os lançamentos novos sem duplicar o histórico já importado por CSV/OFX. Aplica as entidades e categorias. Atualiza o saldo da conta, o saldo da Caixinha e o limite do cartão.
- **Na web:** "Atualizado automaticamente às hh:mm", um botão **"Atualizar agora"** e um aviso claro se a conexão cair ("renove a autorização no MeuPluggy").
- **Pelo Claude:** "atualiza" passa a sincronizar e organizar o que veio de novo. Mandar arquivos continua funcionando como reserva.
- **Desfazer:** cada sincronização pode ser desfeita, como uma importação.

## Desenho técnico

### Banco (migration `0008_sync`)
- **`transactions`:**
  - colunas `external_source` (`'pluggy'` | null) e `external_id`;
  - UNIQUE parcial `(account_id, external_source, external_id) WHERE external_id IS NOT NULL`.
- **Novos valores nos CHECKs:**
  - `import_batches.format`: `'pluggy'`;
  - `balance_snapshots.source`: `'pluggy'`.
- **Estado da sincronização:** chave em `settings`. Guarda a última execução, o resultado, o erro (código, nunca texto cru), a próxima execução e o `consentExpiresAt` do item, se vier.

### Domínio (`packages/domain/src/sync/pluggy.ts`, puro)
- **`mapPluggyTransaction(tx, accountKind)`** devolve um `RawEntry` compatível com o pipeline:
  - **Data:** no cartão, `billPostDate`; na conta, `date` no fuso de São Paulo.
  - **Sinal:** pelo `type` (DEBIT ou CREDIT).
  - **Parcela:** `installmentNumber` e `totalInstallments`.
  - **Descrição:** reescrita para o padrão do Nubank, para que `classifyNubankLine` e `merchantKey` (`PIX:<NOME>`) continuem funcionando e as entidades já apelidadas casem. Exemplo: `"Transferência enviada|X"` + PIX vira `"Transferência enviada pelo Pix - X"`.
  - Sem regra conhecida, mantém a descrição e devolve um aviso.
- **`planAdoption(incoming, existing)`:** casa lançamento do Pluggy sem `external_id` com uma linha já importada por CSV/OFX, pelo par conta + data + valor, com ordinal para valores repetidos. A linha casada é **adotada**: recebe o `external_id` e não é inserida de novo. Isso evita duplicar o histórico.
- **`invoiceForPluggyLine(line, bills, cardConfig)`:**
  - com `billId`: usa o vencimento da bill, casado com a fatura do mesmo ciclo (o vencimento pode cair no dia 08, 09 ou 10);
  - sem `billId`: fatura aberta, por `invoiceCycleFor(billPostDate)` (`packages/domain/src/invoice-cycle.ts`).
- **`caixinhaBalance(investments)`:** soma dos investimentos ativos.
- **Fixtures sintéticas**, só no formato. O especialista analisa localmente o JSON real (`docs/extratos/pluggy/`) e registra **apenas proporções** no journal.

### API
- **`apps/api/src/integrations/pluggy/client.ts`:** auth, `/accounts`, `/v2/transactions` (cursor), `/bills`, `/investments`, `/items/:id`. Usa timeout, retry e nunca loga a chave. Aproveita a lógica de `scripts/pluggy-lib.mjs`.
- **`apps/api/src/services/sync.ts`, `runPluggySync(db, deps)`:**
  1. trava (`pg_advisory_lock`) para não rodar duas vezes ao mesmo tempo;
  2. busca desde a última sincronização − 10 dias de sobreposição (na primeira, desde a ref de corte `2026-06-01`);
  3. mapeia, adota, faz upsert por `external_id` (atualiza se o valor ou a descrição mudou);
  4. usa sempre o modo **`additive`** (nunca "fatura por diff");
  5. reaproveita `applyImport` em `apps/api/src/services/import.ts`, exportando ou separando o trecho pós-parse: `reconcileTransfers`, `linkMerchants`, `recategorize`;
  6. grava snapshots `pluggy` (saldo da conta corrente e da Caixinha) e o `creditLimitCents` do cartão;
  7. registra uma operação (`channel: system`, `actor: pluggy-sync`, desfazível) e um `import_batches` (`format: pluggy`).
- **Agendador** em `apps/api/src/main.ts` (ou hook em `buildApp` com `onClose`):
  - roda às 07:00, 13:00 e 19:00 de São Paulo, e uma vez 2 minutos depois do boot se a última sincronização tiver mais de 8 h;
  - só liga quando `PLUGGY_*` estão configuradas;
  - usa o `deps.clock` injetável, para teste.
- **Config:** `PLUGGY_CLIENT_ID`, `PLUGGY_CLIENT_SECRET` e `PLUGGY_ITEM_ID`, opcionais, em `apps/api/src/config.ts`. Sem elas, a sincronização fica "desligada" (503).
- **Endpoints** (contratos em `packages/contracts/src/endpoints/sync.ts`):
  - `GET /api/sync/status`;
  - `POST /api/sync/run` (`dryRun`; devolve as contagens e o `operationId`).

### MCP e skills
- **Tools:** `get_sync_status` e `sync_now`. As saídas são montadas campo a campo, e o texto vindo do Pluggy passa por `sanitizeUntrustedText`.
- **Skill `atualizar-financas`:** com a sincronização ativa, "atualiza" chama `sync_now`, organiza as entidades novas e mostra as metas. Arquivos continuam como reserva.

### Web
- **Home:** a linha de atualização vira "Atualizado automaticamente hoje às 13:02", com o botão "Atualizar agora". O botão só dispara a sincronização: a web segue só leitura para os dados.
- **Faixa de erro**, quando a última sincronização falhou ou o consentimento venceu. Exemplo: "A conexão com o Nubank expirou: renove em meu.pluggy.ai".
- **Estado vazio:** "Conecte o MeuPluggy" ou "mande os extratos".

### Infra
- **`.railway/railway.ts`:** as 3 variáveis novas como `preserve()`.
- **`scripts/prod-setup.mjs`:** passo `pluggy`, que lê `.env.pluggy` e grava as 3 variáveis no Railway via `--stdin`. É um comando só para o Yuri.

## Tarefas

| # | Onda | Agente | Entrega | Dep. |
|---|---|---|---|---|
| 1 | 0 | arquiteto | ADR 0017: adoção por `external_id`, modo `additive`, agendador in-process com trava, corte em 2026-06-01, reserva por arquivo; roadmap | — |
| 2 | 0 | backend | Contratos `sync.ts` primeiro | — |
| 3 | 1 | especialista-financeiro | `packages/domain/src/sync/*` + testes; análise local das sobras do cartão, só proporções | — |
| 4 | 1 | backend | Migration 0008, client Pluggy, `sync.ts`, agendador, rotas, config | 2 |
| 5 | 1 | devops | Railway IaC + `prod:setup pluggy` + `docs/operacao/sync.md` | — |
| 6 | 2 | mcp | `sync_now`, `get_sync_status`, skill `atualizar-financas` | 2 |
| 7 | 2 | frontend | Linha de atualização, "Atualizar agora", faixa de erro, estado vazio | 2 |
| 8 | 2 | backend | Integrar o domínio (3) ao `sync.ts` e conferir contra o JSON real local (contagens) | 3, 4 |
| G | 3 | qa + cybersecurity + ui-ux → curador | Fechamento, deploy, primeira sincronização em produção | 1–8 |

Durante a execução, só `pnpm check`. Exemplos e fixtures só com dados fictícios.

## Testes de fechamento
- **Domínio:**
  - reescrita de descrição com `classifyNubankLine` e `merchantKey` iguais aos do CSV equivalente (fixtures sintéticas);
  - data pela `billPostDate`, sinal pelo `type`, parcelas;
  - adoção com valores repetidos no mesmo dia;
  - fatura por `billId` com o vencimento deslocado para o dia 10, e fatura aberta sem `billId`;
  - soma da Caixinha ignora investimentos resgatados.
- **API (PGlite + fetch falso):**
  - primeira sincronização sobre um histórico CSV: 0 duplicados, tudo adotado;
  - segunda sincronização: 0 novos;
  - lançamento alterado é atualizado;
  - undo da sincronização;
  - trava contra execução concorrente;
  - 401 do Pluggy vira status de erro, sem vazar o segredo;
  - agendador com relógio injetado.
- **MCP:** `listTools` + `sync_now` → `get_sync_status`.
- **e2e:** home com "Atualizado automaticamente", botão e faixa de erro, em 1280 e 390.

## Segurança (revisão rápida)
- `PLUGGY_CLIENT_SECRET` só em variável de ambiente; nunca em log, erro, resposta nem audit.
- Sem webhook de entrada, portanto sem superfície nova.
- Texto do Pluggy é dado não confiável: sanitizar no MCP.
- `POST /api/sync/run` exige autenticação.
- Nenhum dado real em fixtures ou docs.

## O que o Yuri faz
1. Aprovar este plano.
2. Depois do deploy, rodar **um comando**: `pnpm prod:setup pluggy`. Ele grava a chave no Railway sem mostrá-la.
3. Abrir o YuFin e ver "Atualizado automaticamente".

Junto com o deploy, o Claude carrega o plano financeiro da etapa 04. O saldo da Caixinha passa a vir sozinho.

## Ao aprovar
1. Gravar este plano em `docs/etapas/etapa-05.md`.
2. Criar o journal `etapa-05.md` com a ref `24abd5f`.
3. Disparar a Onda 0 e as tarefas sem dependência da Onda 1 (3, 5) em paralelo.
