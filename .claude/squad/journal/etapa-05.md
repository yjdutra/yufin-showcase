# Journal — Etapa 05: Atualização diária automática (MeuPluggy)

Início: 2026-10-01 · Ref git de início: 24abd5f

Cada agente acrescenta uma entrada ao terminar uma tarefa, ANTES da seção do curador. Máximo ~10 linhas por entrada. Não reescreva entradas de outros.

---

## [devops] Railway, prod:setup pluggy e sync.md

- **Feito:** `.railway/railway.ts` (3 variáveis `preserve()`); `scripts/prod-setup.mjs` (passo `pluggy`, `--stdin`, só a última variável dispara o redeploy); `docs/operacao/sync.md`.
- **Decisões:** `pluggy` fica fora do modo "tudo" (depende de `pnpm pluggy:setup` interativo). `preserve()` só protege variáveis existentes, não cria: `railway config apply` NÃO é necessário para criar as variáveis; basta `pnpm prod:setup pluggy`. O apply só serve para o `.ts` ficar coerente com o Railway (hoje as 3 não estão no plano e um `plan` as mostraria como remoção; aplicar depois é opcional e inofensivo).
- **Comando do Yuri:** `pnpm pluggy:setup` e depois `pnpm prod:setup pluggy`. Fazer depois do deploy do código da etapa.
- **Candidatos à memória:** variável nova no Railway = `variable set --stdin`; `preserve()` no `.ts` não cria.

---

## [backend] #2 Contratos da sincronização (prontos para mcp e frontend)

- **Feito:** `packages/contracts/src/endpoints/sync.ts` com `sync.status` (`GET /api/sync/status`, chave `syncStatus`) e `sync.run` (`POST /api/sync/run`, chave `syncRun`, body `{ dryRun? }`), ambos `authenticated`. `SyncErrorCode` em `errors.ts` (`SYNC_DISABLED` 503, `SYNC_RUNNING` 409, `PLUGGY_AUTH_FAILED`/`PLUGGY_CONSENT_REQUIRED`/`PLUGGY_UNAVAILABLE`/`PLUGGY_BAD_RESPONSE` 502, `SYNC_FAILED` 500).
- **Status:** `{ enabled, running, lastRun: { startedAt, finishedAt, status ok|error, trigger schedule|boot|manual, errorCode, counts {inserted, adopted, updated, unchanged, warnings}, operationId } | null, lastSuccessAt, nextRunAt, consentExpiresAt, itemStatus, lastTransactionDate }`. Extras ao pedido: `trigger` e `lastSuccessAt` (para "Atualizado automaticamente às hh:mm" mesmo se a última falhou).
- **Run:** `{ dryRun, startedAt, finishedAt, window {from,to}, counts, warnings[] (≤50; message pode citar texto do extrato → sanitizar no MCP), batchId, operationId }`; `operationId` nulo em dryRun ou quando nada mudou.
- **Enums ampliados:** `BalanceSourceSchema` (`ofx_ledgerbal|manual|pluggy`) em `ledger-shared.ts`, usado em `accounts.ts` e `savings.ts`; `ImportFormatSchema` ganhou `pluggy` (lotes em `imports.list`); o pedido de `imports.create` usa o novo `ImportFileFormatSchema` (sem `pluggy`).
- **Pendência mcp (bloqueia `pnpm check`):** `packages/mcp/src/tools/savings.ts:69` tem `z.enum(['ofx_ledgerbal', 'manual'])` fixo; trocar por `BalanceSourceSchema` de `@yufin/contracts` (senão o typecheck falha e a saída de `get_savings` quebraria com snapshot `pluggy`). `imports` do MCP já herda `pluggy` via `ImportFormatSchema`.
- **Frontend:** mesmo cuidado se houver enum de `source`/`format` fixo na web (não encontrei nenhum).

---

## [arquiteto] Tarefa 1: ADR 0017 e roadmap

- **Feito:** `docs/arquitetura/adr/0017-sincronizacao-pluggy.md`; `docs/arquitetura/visao-geral.md` (topologia com agendador e saída para o Pluggy, `domain/sync/`, colunas `external_*`, novos valores de `format`/`source`, §8 fluxo da sincronização, fronteiras Pluggy, índice); linha 05 "em execução" em `docs/plano-de-construcao.md` §6 e `docs/etapas/README.md`.
- **Decisões (além do plano):** (1) adoção nos **dois sentidos**: a importação de arquivo também adota linha `pluggy` sem `idempotency_key`, senão o arquivo-reserva duplica; (2) 2º passe de adoção por valor + tolerância de dias com candidato único (cobre as sobras do cartão); o que não casar numa fatura já importada vira aviso `possibleDuplicate`; (3) linha adotada mantém data/descrição/categoria do arquivo; só linha de lote `pluggy` é atualizada pela descrição; (4) "fatura por diff" do arquivo não remove linha com `external_id`; (5) canal da operação vem do caller (web/mcp/system), não sempre `system`; (6) `pg_try_advisory_xact_lock` na transação de escrita + mutex em memória (a busca HTTP fica fora da transação; lock ocupado → `SYNC_RUNNING` (409)); (7) falha ou execução sem mudança grava só o estado numa operação `sync.status`; (8) `GET /api/sync/status` sem config → 200 `enabled: false`; só o `POST` dá 503 `SYNC_DISABLED` (alinhado ao contrato já escrito).
- **Pendências:** backend/especialista calibram a tolerância de dias no JSON local (tarefa 8). Pergunta ao orquestrador: undo de uma sync é revertido pela execução seguinte (restaura linhas `undo`); aceitar como está ou criar pausa do agendador?
- **Candidatos à memória:** ADR 0017 = sync Pluggy (adoção por `external_id` nos dois sentidos, sempre aditiva, agendador in-process com advisory lock de transação, corte 2026-06-01, estado em `settings` `sync.pluggy`).

---

## [mcp] #6 get_sync_status, sync_now e skill atualizar-financas

- **Feito:** `packages/mcp/src/tools/sync.ts` (`get_sync_status`, `sync_now`), registrado em `server.ts` (+ linha nas instructions); dicas dos 7 `SyncErrorCode` em `define-tool.ts` (`hintForErrorCode`, com `Object.hasOwn`); `savings.ts` usa `BalanceSourceSchema` (ganhou `pluggy`); `imports.ts` com `adopted` nas contagens e `format: pluggy` descrito em `list_imports`; testes `test/sync-tools.test.ts` (+ listTools em `server.test.ts`, fixture `adopted` em `ledger-tools.test.ts`): 68/68. Skill `atualizar-financas` reescrita (sync primeiro, arquivos como reserva); `docs/arquitetura/mcp-tools.md`.
- **Decisões:** `get_sync_status` deriva `health` (`disabled|running|never_ran|ok|consent_required|error`) + `hint` fixo, para a skill decidir sem interpretar códigos; `consent_required` também por `itemStatus` `LOGIN_ERROR`/`WAITING_USER_INPUT`. `sync_now`: `dryRun` opcional sem `expectedCount` (aditiva e desfazível), `openWorldHint: true`, `destructiveHint: false`; avisos até 20 + `warningsOmitted` do total; descrição avisa que undo é provisório com o agendador ligado (ADR 0017).
- **Pendências:** `pnpm check` geral falha só fora do mcp (biome em `apps/api/src/config.ts`, `apps/api/src/integrations/pluggy/client.ts`, `packages/domain/src/sync/pluggy.ts`, `scripts/pluggy-spike.mjs`; typecheck da api: `services/import.ts` sem `adopted`), tudo de backend/especialista em andamento. mcp, contracts, domain e web tipam limpo.
- **Candidatos à memória:** tool que consulta serviço externo (Pluggy) leva `openWorldHint: true`; status de integração ganha `health` + `hint` derivados no MCP para a skill ramificar.

---

## [frontend] #7 Home: atualização automática, "Atualizar agora", faixa de erro, estado vazio

- **Feito:** `apps/web/src/components/sync.tsx` (novo: `useSyncStatus`, `SyncNowButton`, `SyncUpdatedLine`, `SyncAlert`), `apps/web/src/sync-messages.tsx` (novo: textos por `errorCode`, toast e faixa), `queries.ts` (`syncStatusQuery`, chave `['ledger','sync','status']`), `mutations.tsx` (`useSyncNow`), `format.ts` (`formatInstantRelative`: "hoje/ontem/amanhã/em dd/mm às hh:mm"), `routes/overview.tsx` (linha do cabeçalho e faixa), `components/empty-state.tsx` (primeira sincronização).
- **Decisões:** a linha usa `lastSuccessAt` (não `lastRun.finishedAt`): com a última execução falhando, "Atualizado automaticamente…" segue verdadeira e a faixa explica a falha. Toast sem "Desfazer" (a execução seguinte traria de volta; undo pelo Claude). Recarga do livro-razão centralizada em `useSyncStatus`: `finishedAt` novo → invalida `['ledger']` (menos o próprio status), vale para agendada e manual; a mutação só invalida o status. Polling: 60 s rodando ou antes da 1ª execução, 10 min ligada e parada. Faixa: erro de consentimento/credencial em `error`; demais falhas em `warning` com "Tento de novo às 19:00" (`nextRunAt`); consentimento vencido (`error`) ou vencendo em ≤ 7 dias (`warning`). `restored` conta como "novos" no toast. Botão `aria-disabled` (mantém foco), `-my-3` para o alvo de 44 px sem esticar a linha (por isso hover sublinha, sem fundo).
- **Validação:** `pnpm check` limpo em `apps/web` (Biome + typecheck); o `pnpm check` da raiz falha só em arquivos do backend em andamento (`apps/api/src/services/sync.ts`, `config.ts`, `import-domain.ts`, `integrations/pluggy/client.ts`, `scripts/pluggy-spike.mjs`). Telas conferidas em 1280×800 e 390×844 contra API isolada (PGlite em memória, fixtures sintéticas) com `/api/sync/*` simulado no Playwright (a rota real ainda não existia): sem estouro horizontal.
- **Para o QA/ui-ux:** rota `/` (Visão geral): linha "Atualizado automaticamente…" + "Atualizar agora" (toast "N lançamentos novos"), faixa `section[aria-label="Atualização automática"]`, vazio "Primeira atualização em andamento…"/"em breve". O e2e precisa simular `sync/status` (sem Pluggy) ou cobrir `enabled:false` (comportamento antigo intacto). Os vazios de Lançamentos/Entidades também passam a mostrar a primeira sincronização (mesmo `NothingImported`).
- **Candidatos à memória:** `page.route` do Playwright não intercepta requisições do service worker do PWA: desregistrar e anular `navigator.serviceWorker.register` antes de simular a API; `context.route` registrado num `run_code` anterior não vê estado de chamadas seguintes (cada chamada tem escopo próprio). Mock de resposta tem de passar no contrato Zod atual (campos novos em `counts` quebraram o mock em silêncio: a query cai em erro e a tela usa o fallback).


---

## [especialista-financeiro] #3 Domínio da sincronização Pluggy

- **Feito:** `packages/domain/src/sync/pluggy.ts` (`mapPluggyTransaction(s)`, `pluggyAmountToCents`, `pluggyCivilDate`, `formatNubankDocument`, `invoiceForPluggyLine`, `nominalDueDate`, `caixinhaBalance`) e `sync/adoption.ts` (`planAdoption`), exportados no index; testes `sync/pluggy.test.ts` e `sync/adoption.test.ts` (132 verdes, fixtures sintéticas, propriedade fast-check do valor). `regras-de-negocio.md` §5a + P18/P19; skill `importacao-nubank` (seção Pluggy).
- **Medido no JSON real × CSV (jun–set, só proporções):** conta 100% adotada por conta+data+valor exatos (data convertida para São Paulo); lineClass+kind iguais 100%; `merchantKey` ~92% (diferenças só em empresas pagas por Pix: razão social × nome curto; pessoas 100%). Cartão ~99,6% adotadas (~95% exatas, ~4% por ±1 centavo, o resto parcela redatada e ±1 dia); lineClass+kind 100%; `merchantKey` ~99% (sufixo de marketplace omitido pelo Pluggy); descrição idêntica ~96%; fatura igual à do arquivo 100%. Caixinha: parte dos investimentos ativos.
- **Decisões:** sinal pelo `type` (o cartão manda compra positiva, a conta débito negativo); campo só-data do Pluggy = meia-noite UTC, lido sem conversão (as bills voltariam um dia); Pix no crédito do cartão vem só com o nome em `OPERACOES_CREDITO_CONTRATADAS_CARTAO`; recebida de conta Nubank (banco 260) vira "Transferência Recebida" sem "pelo Pix" (4 de 4); "Resgate de Cashback" vira "Crédito em conta"; CPF do Pluggy é mascarado como no extrato (nunca o completo). Adoção aproximada (±1 centavo, parcela até 45 dias, ±1 dia) só com a mesma `merchantKey`, mesmo sinal e mesma k/N; o Pluggy manda Pix no crédito, limite convertido e IOF 1 centavo acima do CSV em todos os casos.
- **Pendências:** ~0,4% do cartão não adota (séries antigas de pagamento parcelado sem "Pix no Crédito" no título do CSV, P18; um Pix no crédito com data do CSV 7 dias depois) → duplicariam se a sync começar antes da última fatura de arquivo. P19: o `id` de lançamento `PENDING` sobrevive ao `POSTED`? (backend: remover pendente que sumiu do Pluggy). Estorno cuja compra não está no lote fica `Estorno de "compra"` (o backend já roda `linkRelatedLines` sobre o lote; ligar ao histórico do banco seria melhoria).
- **Candidatos à memória:** Pluggy: data do cartão = `billPostDate`; vencimento/fechamento das bills em meia-noite UTC (não converter); valores de Pix no crédito/IOF 1 centavo acima do CSV; adoção da conta 100% exata por data SP + valor.

---

## [backend] #4 Migration, client Pluggy, sync, agendador, rotas, config (+ adiantado o #8)

- **Feito:** `drizzle/0008_sync.sql` (`external_source`/`external_id` + UNIQUE parcial sem filtro de `deleted_at`, CHECKs `pluggy`); `integrations/pluggy/client.ts` (auth com cache 1 h, timeout 30 s, 3 tentativas em rede/429/5xx, reautentica uma vez no 401/403, `/v2/transactions` por cursor, fetch/sleep injetáveis, erro só com código + caminho modelo + status); `PLUGGY_*` em `config.ts` (3 ou nenhuma) e `env.example`; `services/sync.ts` (`runPluggySync`), `sync-domain.ts` (porta + adaptador sobre `@yufin/domain/sync`), `sync-runtime.ts` (mutex, estado, agendador), `routes/sync.ts`; `import.ts` exporta `finishLedgerWrite` (reconcilia + entidades + categoria, usado por arquivo e sync), `resolveAccount`, `resolveInvoice`, `upsertAnchor(source)`. `test/sync-api.test.ts` (10 casos, passam) + regressão de ledger/categories/plan/http/undoable (128 passam).
- **ADR 0017 aplicado:** adoção nos dois sentidos (import de arquivo adota linhas `pluggy` sem chave; contagem `adopted` nova em `ImportCounts`); diff de fatura do arquivo não remove linha com `external_id`; canal do caller (web/mcp; agendador `system`/`pluggy-sync`); trava `pg_try_advisory_xact_lock` só na escrita → 409 `SYNC_RUNNING`; janela = última ok − 10 d, corte 2026-06-01; nada de PATCH no item.
- **Decisões:** (1) estado SEMPRE numa operação `sync.status` separada (também no sucesso), em `NON_UNDOABLE_ACTIONS`: se fosse dentro da `sync.run`, a execução seguinte tocaria a mesma linha de `settings` e bloquearia o undo (UNDO_CONFLICT). (2) Sem mudança ou dryRun → rollback, `operationId`/`batchId` nulos; lote `pluggy` só para a conta que mudou. (3) Adoção numa passada do domínio sobre linhas vivas + apagadas pelo Yuri (essas ganham o vínculo e seguem apagadas); linha adotada só tem o valor atualizado se a diferença passar da tolerância da adoção (1 centavo, arredondamento do Pluggy), com aviso `ADOPTED_AMOUNT_CHANGED`. (4) Lançamentos `PENDING` são pulados (aviso `PLUGGY_PENDING_SKIPPED`; responde à P19 do especialista sem precisar remover pendente sumido). Linha nova do cartão numa fatura que já tem linhas de arquivo → aviso `POSSIBLE_DUPLICATE` (ADR 0017). (5) Snapshots `pluggy` com `import_batch_id` nulo, data = hoje SP. (6) Cartão sem `dueDay` usa `DEFAULT_CARD_CYCLE` (dia 08).
- **Contrato (após o #2):** `SyncCounts` ganhou `restored` e `skippedUserDeleted`; `ImportCounts.adopted`; `SyncErrorCode.SYNC_ACCOUNT_AMBIGUOUS` (409). MCP e web já estão alinhados (check passa).
- **Rotas para o QA:** `GET /api/sync/status` (`sync.status`), `POST /api/sync/run` (`sync.run`); alterada `POST /api/imports` (adoção inversa, `counts.adopted`, diff não remove linha do Pluggy); `GET /api/imports` (formato `pluggy`), `GET /api/accounts` e `/api/savings-goals` (snapshot `source: pluggy`).
- **Pendências:** #8 conferir contra o JSON real local (contagens adotado/inserido e sobras do cartão); investimentos não-Caixinha entrariam na soma (filtrar por tipo se o JSON real mostrar outros); `nextRunAt` sem agendador ligado é o próximo horário fixo calculado.
- **Candidatos à memória:** `changed ||= await f()` NÃO executa `f()` se `changed` já é true (bug pego no teste: snapshot não gravava). `tx.execute` devolve `{ rows }` em pg e PGlite (cast `as unknown as { rows }`). Estado técnico gravado junto de uma operação desfazível bloqueia o undo dela na execução seguinte: gravar em operação própria não desfazível.

---

## [backend] #8 Validação ponta a ponta com os dados reais (local, PGlite em memória)

- **Como:** script descartável no scratchpad: importa 4 OFX da conta + 6 CSV de fatura pela API, roda `runPluggySync` (via `POST /api/sync/run`) com o client real (credenciais lidas em runtime do `.env.pluggy`), em 3 cenários (arquivos → sync; sync no meio → faturas recentes; sync no banco vazio → arquivos). Saída só agregada.
- **Achados e correções:** (1) `/v2/transactions` recusa `pageSize` (HTTP 400): a sync real falhava sempre com `PLUGGY_BAD_RESPONSE` → client pagina só pelo cursor. (2) Os `PENDING` do cartão são a fatura aberta (cerca de um quarto das linhas, inclusive o ciclo recém-fechado sem bill): pular deixava a fatura inteira de fora → agora entram; id que muda ao confirmar é re-ligado pela adoção contra linhas cujo id sumiu da busca; sem par, aviso `PLUGGY_LINE_VANISHED` (nada apagado). (3) 3 Pix no crédito duplicados (P18 e o de 7 dias) → passe 5 no `planAdoption` (par único, ±1 centavo, até 10 dias, chave livre). (4) Caixinha somava um CDB de outro banco (o item tem CDBs de outro emissor) → `isCaixinhaInvestment` pelo CNPJ/nome do emissor.
- **Resultado (após as correções, igual nos 3 cenários):** conta e cartão 100% adotados, só lançamentos novos inseridos; updated/restored/skippedUserDeleted=0; avisos 0. Vivas finais idênticas nos 3 cenários. Novos de out/2026 só na conta; os de out do cartão foram adotados da fatura provisória. Saldo da conta (âncora OFX + lançamentos) × Pluggy: igual (diferença 0). Caixinha presente: sim, só a da Nu Financeira na soma. 2ª e 3ª sync: inserted=0 adopted=0. Reimportar as 6 faturas e os 4 OFX: tudo `unchanged`, sem duplicar; arquivo depois da sync adota 100%.
- **Arquivos:** `apps/api/src/integrations/pluggy/client.ts`, `services/sync.ts`, `sync-domain.ts`, `import-domain.ts`; `packages/domain/src/sync/{adoption,pluggy}.ts` (+ testes), `index.ts`; `apps/api/test/sync-api.test.ts` (+3 casos); `regras-de-negocio.md` §5a; skill `importacao-nubank`. `pnpm check` ok; testes de api relacionados (sync, ledger, categories, plan, ledger-mcp, http, undoable, categories-mcp) e domain/sync passam.
- **Para o especialista:** passe 5 da adoção e `isCaixinhaInvestment` entraram no domain (revisar). ADR 0017 já previa o "2º passe por candidato único"; arquiteto pode citar o passe 5 e os pendentes.
- **Rotas para o QA:** `POST /api/sync/run` (pendentes entram; re-ligação por id trocado; aviso `PLUGGY_LINE_VANISHED`; sem `PLUGGY_PENDING_SKIPPED`), `POST /api/imports` (passe 5 vale também na adoção inversa), `GET /api/accounts`/`/api/savings-goals` (Caixinha só Nu Financeira).
- **Candidatos à memória:** `/v2/transactions` do Pluggy dá 400 com `pageSize`; no cartão, `PENDING` = fatura aberta (não autorização); investimentos do item incluem CDB de outros bancos (filtrar pelo emissor).

## [cybersecurity] Revisão de fechamento da Etapa 05

- **Feito:** revisão do diff `24abd5f..` + working tree (client Pluggy, `sync.ts`/`sync-runtime.ts`, `/api/sync/*`, config, migration 0008, undo, MCP `sync.ts`, web, `prod:setup pluggy`, scripts `pluggy-*`, docs/skills/testes). Sem achado crítico/alto. Atualizado `docs/seguranca/modelo-de-ameacas.md` (ativos, superfície de saída para o Pluggy, ameaça 3, backlog E5-B1).
- **Conferido sem achado:** segredo só em env/memória (erros com código + caminho modelo, `fetch` com erro descartado, `redirect: 'error'`, ConfigError sem valores, nada em `settings`/audit/resposta); base URL constante; item id validado; rotas `authenticated`; mutex + advisory lock; agendador com `catch` total e `unref`; migration 0008 só aditiva; CPF só mascarado; MCP saneia `itemStatus`/códigos/avisos; web sem HTML cru; nenhum UUID real no working tree nem no histórico; `.env.pluggy` ignorado e fora da imagem.
- **Pendências:** E5-B1 (baixo): contagens reais do item em `regras-de-negocio.md:116-118`, `pluggy.ts:684`, `etapa-05.md:10` e neste journal; trocar por proporções antes do commit.
- **Candidatos à memória:** dados reais do Pluggy tendem a vazar como contagens absolutas na seção "Medido" das regras de negócio e em comentários de código; conferir UUIDs (item/client id do Pluggy são UUID v4) no working tree e em `git log -p --all`, descontando snapshots do Drizzle.

---

## [qa] Fechamento da Etapa 05

- **Resultado:** `pnpm test:etapa` VERDE em 53 s (check 4 s, testes 49 s). domain 1113, contracts 12, web 35, mcp 68, api 288 (+20 skip opt-in PG), e2e 15. Linha de base antes dos testes novos: verde, 58 s.
- **Adicionado (API, `apps/api/test/sync-api.test.ts`, +10):** passe 5 "par único" nos dois sentidos (sync sobre fatura CSV: 7 dias/1 centavo adota, dois candidatos insere com `POSSIBLE_DUPLICATE`, 2ª sync sem oscilar; `POST /api/imports` adota a linha do Pluggy); diff de fatura do arquivo tira só a linha exclusiva do arquivo e preserva a adotada e a só-Pluggy (confirmado por mutação: sem `withoutExternal` o teste cai); 401 com client real + fetch falso que ecoa o segredo: nada em erro, status, log (web e agendador), `settings`/`operations`/`audit_log`/`import_batches`; agendador com relógio injetado (it.each: ok há 1 h → 07:00; há 9 h → boot+2 min; horário fixo antes do boot+2 min) com reagendamento e operação `system`/`pluggy-sync`; desligada não agenda; snapshot `pluggy` em `/api/savings-goals`; MCP real → API → sync (`sync_now` canal `mcp`, `get_sync_status` health ok).
- **Adicionado (e2e, `apps/web/e2e/sync.e2e.ts`, +2):** home 390 e 1280 com "Atualizado automaticamente", faixa de consentimento (link meu.pluggy.ai), "Atualizar agora" → toast "2 lançamentos novos." e a faixa some; `/api/sync/*` simulado com mocks validados por `SyncStatusSchema`/`SyncRunResultSchema`; `serviceWorkers: 'block'`; zero erro de console/CSP.
- **Infra:** `apps/web/playwright.config.ts` zera `PLUGGY_*` no env dos servidores de e2e (o webServer herda o env do shell; sem isso um shell com as variáveis ligaria a sync real).
- **Já cobertos antes (backend/mcp):** 1ª sync adota/0 duplicados, 2ª 0 novos, linha alterada, pendente re-ligado + `PLUGGY_LINE_VANISHED`, undo, 409, 503, Caixinha Nu Financeira, snapshot em `/api/accounts`, listTools + `sync_now`→`get_sync_status` com API falsa.
- **Bugs de produto:** nenhum.
- **Lacunas:** log do Fastify em subprocesso (`main.ts` com `PLUGGY_*`) não testado: exigiria rede ao Pluggy ou URL base configurável; trava `pg_try_advisory_xact_lock` entre processos só com Postgres real (o 409 testado é o mutex em memória).
- **Candidatos à memória:** `serviceWorkers: 'block'` no `test.use` resolve o `page.route` cego ao SW do PWA (dispensa desregistrar); `withoutExternal` só importa para linha do arquivo adotada pelo Pluggy (linha só-Pluggy não tem `idempotency_key` e nunca entra no diff); webServer do Playwright herda `process.env`: zerar variáveis de integração externa.

---

## [backend] Ajustes finais: consentExpiresAt e snapshot vigente

- **Feito:** (1) `consentExpiresAt` do Pluggy normalizado ao gravar (`normalizeInstant` em `apps/api/src/services/zoned-time.ts`: com fuso respeitado; sem fuso = hora de São Paulo; só data = 00:00 SP; inválido → `null`), leitura do estado tolerante (`z.unknown().transform`, também em `lastSuccessAt`); `null` observado agora substitui o valor anterior (antes o `??` mantinha a data velha). `zonedInstant` saiu de `sync-runtime.ts` para `zoned-time.ts` (ganhou minuto/segundo/ms). (2) Regra única do snapshot vigente em `apps/api/src/services/balance-snapshots.ts` (`snapshotPrecedence`): data mais recente; mesma data `pluggy` > `ofx_ledgerbal` > `manual`; depois `updated_at`, `id`. Usada em `listAccounts` (ledger-read) e `latestSnapshot` (savings). Antes o desempate era `created_at` (manual gravado depois da sync vencia).
- **Arquivos:** `apps/api/src/services/{zoned-time,balance-snapshots}.ts` (novos), `sync.ts`, `sync-runtime.ts`, `ledger-read.ts`, `savings.ts`; `packages/contracts/src/endpoints/savings.ts` (só comentário, sem mudança de schema); `docs/produto/regras-de-negocio.md` §5a; `apps/api/test/sync-api.test.ts` (+6 casos, fictícios).
- **Rotas para o QA:** `GET /api/sync/status`, `POST /api/sync/run`, `GET /api/accounts`, `GET /api/savings-goals`, `POST /api/accounts/:id/balance`. `pnpm check` ok; sync-api, plan-api e ledger-api passam.
- **Pendência (mcp/skill):** com snapshot `pluggy` do dia, `set_account_balance` manual do mesmo dia é gravado mas não vale; a resposta mostra `anchor.source: 'pluggy'`. A skill `revisar-plano` pode avisar o Yuri disso.
- **Candidato à memória:** snapshot vigente = `snapshotPrecedence()` (nunca ordenar `balance_snapshots` à mão); instante externo passa por `normalizeInstant` antes de sair em `InstantSchema`.

---

## [ui-ux] Revisão visual da sincronização (home, faixa, toast, vazio)

- **Feito:** revisão em 1280×800 e 390×844, claro/escuro, com build e 2 APIs próprias (PGlite em memória, fixtures sintéticas) e `/api/sync/*` simulado por contrato: linha "Atualizado automaticamente" + "Atualizar agora", 9 variantes da faixa, 6 toasts, vazio "em breve/em andamento/falhou" em `/`, `/lancamentos`, `/entidades`, `/faturas`. Sem overflow, sem erro de console além dos 4xx/5xx provocados, contrastes AA (link na faixa 5,7–6,2:1). Spec nova em `docs/ux/telas/visao-geral.md` § "Atualização automática (Etapa 05)" (linha, faixa, toast, vazio, critérios).
- **Desvios:** 0 bloqueante, 0 alto. Médio: linha em 3 linhas no 390 com "·" pendurado; vazio com 1ª execução falha cai em "Nada importado ainda" (fora da home nada avisa a falha); ação principal do vazio é link solto (pedir botão neutro 44). Baixo: anel de foco encosta/cobre o texto vizinho (-ml-2/-my-3); `<code>` sem estilo no aviso de credenciais; "clique" em texto lido no celular; foco vai ao body quando o card do vazio troca; "em andamento" sem indicador visual; link externo sem aviso de nova aba.
- **Pendências:** frontend aplicar os médios (a spec já descreve o desenho); baixos podem ir a backlog.
- **Candidatos à memória:** simular sync na revisão: `page.route('**/api/sync/*')` com `serviceWorkers: 'block'` no contexto e status montado a partir do schema do contrato; `<code>` não tem estilo no design system (sem fonte mono definida).

---

## [frontend] Ajustes da revisão visual da sincronização

- **Feito:** linha da home com "quando" e contagem em itens próprios (`flex-wrap`, "·" só ≥ 640, contagem desce com o botão; 2 linhas no 390), alinhada pela linha de base, botão com `-mb-3` e `gap-y-1` (anel não encosta); vazio "A primeira atualização não deu certo" (texto da faixa por código + Atualizar agora, sem botão em `PLUGGY_AUTH_FAILED`) e a faixa não se repete na home junto do card de falha/em andamento; "Atualizar agora" do vazio como botão neutro 44 com `RefreshCw` 20; `<code>` estilizado; "use Atualizar agora"; foco no h1 quando o card do vazio troca ou some; ícone girando (motion-safe) no "em andamento"; "(abre em nova aba)" sr-only no link. Arquivos: `apps/web/src/components/{sync,empty-state}.tsx`, `apps/web/src/sync-messages.tsx`, `apps/web/src/routes/overview.tsx`.
- **Validação:** `pnpm check` ok; e2e `sync` e `shell` (6/6) com build novo; conferência visual pontual em 390/1280 (script temporário, apagado). Sem processos órfãos.
- **Pendências:** nenhuma.
- **Candidatos à memória:** `inline-flex` com ícone SVG como 1º item tem a linha de base na borda de baixo do ícone; para alinhar por `items-baseline`, pôr ícone e texto num único `<span>` (ícone `inline-block` com `align-[-3px]`).

---

## [curador] Fechamento

- **orquestrador:** entrou preferência (instrução de UI de terceiros só com o confirmado, print cedo, um passo, sem inventar botões), fluxo real do Pluggy e comandos do Yuri, regra de agregado real = dado real, plano real já em produção. Saiu "spike pendente" do MeuPluggy.
- **backend:** `snapshotPrecedence`/`normalizeInstant`, estado técnico em operação própria não desfazível, `tx.execute` rows, armadilhas do Pluggy (pageSize 400, v1 410, PENDING = fatura aberta, CDB de outros emissores, só-data UTC), `changed ||= await f()`, validar integração contra o JSON real.
- **devops:** variável nova = `variable set --stdin` (`preserve()` não cria); pluggy fora do modo "tudo"; `/dev/tty` raw por causa do readline sob pnpm.
- **especialista-financeiro:** regras de mapeamento Pluggy resumidas (detalhe em `regras-de-negocio.md` §5a); contagens absolutas vazam.
- **mcp:** `openWorldHint` em tool externa, `health`+`hint` derivados, enum de contrato fixo em tool quebra.
- **qa:** `serviceWorkers: 'block'`, mock validado pelo schema, webServer herda env, `withoutExternal`.
- **frontend:** recarga centralizada em `useSyncStatus`; linha de base com ícone SVG. **ui-ux:** como simular a sync. **cybersecurity:** agregado/UUID do Pluggy reincidente. **arquiteto:** roadmap 05 feita; estado em operação própria.
- **Descartados:** detalhes de ADR 0017 (documentados), `<code>` sem estilo (já corrigido), snapshots manual sem efeito no dia (documentado em regras §5a), contrato/endpoints da sync (código), numeros de testes (efêmeros), preferências de UI da etapa (já na spec).
- **Recomendações de docs:** (1) incluir o fluxo do painel da Pluggy (Demo > Conectar Conta > MeuPluggy; Item ID na URL) em `docs/operacao/sync.md`; (2) regra "só proporções, nunca contagens absolutas" no CLAUDE.md ao lado de "dados fictícios"; (3) skill `revisar-plano` avisar que `set_account_balance` manual no dia de snapshot `pluggy` não vale; (4) corrigir E5-B1 (`regras-de-negocio.md:116-118`, `pluggy.ts:684`, `etapa-05.md:10`) antes do commit.
