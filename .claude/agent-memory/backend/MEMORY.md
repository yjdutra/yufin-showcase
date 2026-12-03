# Memória — backend

<!-- Mantida exclusivamente pelo agente curador. Limite: ~150 linhas. Uma linha por fato, com data (AAAA-MM-DD) quando relevante. -->

## Preferências do Yuri

- Prefere TypeScript em toda a stack. Comunicação em português. (2026-09-30)
- Otimizar tempo e processamento: testes, revisão de segurança e curadoria só no fechamento de etapa. (2026-09-30)
- Decisão de produto: segurança mínima suficiente (login só senha, sem TOTP/lockdown); não reintroduzir camadas de endurecimento sem pedido. (2026-09-30)

## Convenções descobertas

- Query e params chegam como string: schemas de contrato não-string usam `z.coerce.*`/`z.stringbool()`; o client de contracts envia a entrada crua e só aceita query escalar. (2026-09-30)
- Erro PG no Drizzle 0.45 vem embrulhado em `DrizzleQueryError`: o código está em `err.cause.code`. (2026-09-30)
- Auth-gate decide pelo padrão da rota (`routeOptions.url`), nunca pela URL crua (o router decodifica `%61pi`). (2026-09-30)
- O registro `endpoints` de contracts é plano (a API itera `Object.values`); chave = camelCase do id (`auth.login` → `authLogin`). (2026-10-01)
- Tabela fora da auditoria por trigger exige ADR e entrada em `UNAUDITED_TABLES` (hoje só `auth_sessions`, ADR 0010). (2026-10-01)
- Extratos reais em `docs/extratos/` (fora do git/Docker). Fatura de cartão CSV `date,title,amount`: valor com vírgula decimal ("8,46"), positivo = gasto, arquivo `Nubank_AAAA-MM-DD.csv` com data = vencimento. Conta CSV `Data,Valor,Identificador,Descrição`: dd/mm/aaaa, ponto decimal, Identificador UUID estável (= FITID do OFX, serve de chave de idempotência). Há também OFX e PDF. (2026-10-01)
- Seed em migration auditada: `INSERT INTO operations` + `set_config('yufin.op_id', id, true)` antes do INSERT e reset no fim (o migrator roda tudo numa transação); `yufin_attach_audit` antes do seed; ação de seed entra em `NON_UNDOABLE_ACTIONS`. (2026-10-01)
- dryRun = rodar o caminho real dentro de `withOperation` e lançar sentinela para rollback. `withOperation` com `undoOf` exige alvo existente (FK `undo_of`): checar 404 fora da transação. (2026-10-01)
- Categoria efetiva é denormalizada em `transactions`: todo caminho de escrita (importação, update de kind, link/unlink de transferência) chama `recategorize` sob `lockLedger` (mesmo advisory lock da importação). Precedência manual > sistema forte > entidade > regra > sistema fraco (ADR 0015). (2026-10-01)
- Chave de alias de entidade é `merchantKey` do domain, não `normalizeDescription().key` (difere em Pix, estorno e IOF). (2026-10-01)
- PGlite suporta `jsonb_populate_record`, `FOR UPDATE`, `pg_advisory_xact_lock`, `jsonb_to_recordset` e `clone()` (~0,4 s). (2026-10-01)
- CSV de fatura sem nome `Nubank_AAAA-MM-DD.csv` precisa de `dueDate` no pedido (senão 422 `IMPORT_DUE_DATE_REQUIRED`). (2026-10-01)
- Script descartável no scratchpad resolve pacotes com symlink `node_modules` → `apps/api/node_modules`. (2026-10-01)

- Conta semeada por migration (Caixinha, operação de sistema `accounts.seedSavings` em `NON_UNDOABLE_ACTIONS`) aparece em todo `accountsList` e a operação em `operations.list`; conta `savings` não tem transação (usar `statementKindColumn`/`asStatementKind` nas consultas de lançamentos). (2026-10-01)
- Saldo da Caixinha é calculado (âncora + fluxos `reserve` da corrente até hoje, `listAccounts` recebe `today`); `savingsProgress` do domain faz o mesmo corte. (2026-10-01)
- Snapshot de saldo vigente = `snapshotPrecedence()` (`balance-snapshots.ts`): data mais recente, depois `pluggy` > `ofx_ledgerbal` > `manual`; nunca ordenar `balance_snapshots` à mão. Instante externo passa por `normalizeInstant` (`zoned-time.ts`) antes de sair em `InstantSchema`. (2026-10-01)
- Estado técnico gravado junto de operação desfazível bloqueia o undo dela na execução seguinte: gravar em operação própria em `NON_UNDOABLE_ACTIONS` (ex. `sync.status`). (2026-10-01)
- `tx.execute` devolve `{ rows }` em pg e PGlite (cast `as unknown as { rows }`). (2026-10-01)

## Armadilhas conhecidas

- Mudança de regra de contrato/serviço sem checar o ADR gera divergência (o `setBudget` apagava pontuais contra o ADR 0016, achado do QA): reler o ADR ao implementar. (2026-10-01)

- Identificador da conta Nubank não é único: a perna "Valor adicionado…" e o Pix enviado podem compartilhar id (no OFX, FITID `<uuid>:reversal`); não usá-lo sozinho como chave. (2026-10-01)
- `app.inject()` do Fastify 5 é thenable preguiçoso: o ALS só propaga se o `.then()` for chamado dentro do `als.run`. (2026-09-30)
- Nunca escrever `--> statement-breakpoint` dentro de comentário SQL: o migrator divide o arquivo nele. (2026-09-30)
- `BEFORE UPDATE/DELETE` por linha não pega TRUNCATE: precisa de trigger `BEFORE TRUNCATE ... FOR EACH STATEMENT`. `CREATE OR REPLACE FUNCTION` sem `SET` zera o search_path; repetir `SET search_path = public, pg_temp`. TRUNCATE de tabela com FK falha com 0A000 antes do trigger. (2026-09-30)
- O pino loga `req.url` com a query: segredo na query vaza para o log. Só `/api/*` mantém query; o resto usa `redactUrlForLog`. Retrabalho do fechamento. (2026-09-30)
- Config de entrada (ALLOWED_HOSTS etc.) virando URL sem validar antes aceita lixo (`https://x` virou host `https`). Validar formato antes; o SDK MCP compara com `new URL('http://'+Host).hostname`, então a lista fica na forma canônica WHATWG. Retrabalho do fechamento. (2026-09-30)
- Toda rota nova em `/api` entra sozinha no teste deny-by-default (via OpenAPI): declarar `config.auth` certo. (2026-09-30)
- Fastify 5.12: `trustProxy` numérico = não confia em nada (fail-closed, um balde só de rate limit); usar função por hop (`trustProxyFor`). (2026-10-01)
- `@fastify/rate-limit` lança o retorno do `errorResponseBuilder`: devolver um `ApiError`. Agrupa IPv6 em /64; código próprio por IP precisa fazer o mesmo (`throttleKeyFor`). (2026-10-01)
- Base64 PHC estrito: o reencode tem de bater (`'B'.repeat(43)` não é hash válido). `crypto.argon2` nativo do Node 24 basta (sem `@node-rs/argon2`). (2026-10-01)
- Origin/CSRF só vale para requisição de rede: `inject` é isento, teste de Origin precisa de `listen`. `inject({ remoteAddress })` isola baldes de rate limit/throttle por teste. (2026-10-01)
- `delete process.env.X` não limpa `/proc/self/environ`; `src/boot/scrub-env.ts` reexecuta com `process.execve` (opcional nos tipos: `process.execve?.bind(process)`) e tira `--env-file*` do `execArgv`, senão o `.env` recarrega. (2026-10-01)
- Postgres aceita `ALTER ROLE … PASSWORD 'SCRAM-SHA-256$…'` pré-calculado (texto puro não chega ao servidor). `ALTER DEFAULT PRIVILEGES` só vale para objetos criados pelo papel que o executou (o dono das migrations). `pg_has_role(current_user, oid, 'MEMBER')` inclui papéis herdados. PGlite não tem papéis: testes de papel usam `pnpm --filter @yufin/api test:pg` (Docker, opt-in). (2026-10-01)
- O preDeploy do Railway chama `loadConfig` completo: em prod exige TODAS as variáveis, não só as de migração. (2026-10-01)
- `auth:setup --railway` usa `railway variable set KEY --stdin --service X --skip-deploys`, que precisa rodar no cwd do `railway link` (raiz do repo), não em `apps/api`. (2026-10-01)
- Pluggy: `/v2/transactions` dá 400 com `pageSize` (só cursor `after`) e `/transactions` v1 dá 410; no cartão `PENDING` = fatura aberta (não autorização), pular deixa a fatura de fora; investimentos do item incluem CDB de outros emissores (filtrar pelo emissor, `isCaixinhaInvestment`); campo só-data vem como meia-noite UTC (não converter). (2026-10-01)
- `changed ||= await f()` NÃO executa `f()` se `changed` já é true (snapshot da sync não gravava). (2026-10-01)
- Validar integração externa contra o JSON real local (script no scratchpad, saída só agregada) antes de fechar: o client passou nos testes com fake e falhava sempre no Pluggy real (pageSize). (2026-10-01)
- `summaryTransactions` (`services/reports.ts`) só repassa ao domínio o que o select traz: campo novo de `SummaryTransaction` precisa entrar no select (a parcela faltava e `committedCents` saía 0). (2026-10-01)

## Decisões vigentes

- Etapa 03: `undo_operation` seta `operations.undone_by` exatamente uma vez, na mesma transação; o 2º undo falha no banco com YF002, mapear para `ALREADY_UNDONE`. (2026-09-30)
- App roda no papel `yufin_app` (sem TRUNCATE/ALTER/DROP, não dono; o dono contorna triggers com DISABLE TRIGGER); migrate roda como dono via `MIGRATION_DATABASE_URL` e `assertLeastPrivilege` valida no boot em prod. (2026-10-01)
- Login web só com senha (`{ password }`; campo extra no corpo é ignorado); throttle só por IP, teto 15 min, sem disjuntor. `revoke` de sessões passa por `withOperation` sem audit_log; `others` com caller mcp = 400 `BAD_REQUEST`. (2026-10-01)
