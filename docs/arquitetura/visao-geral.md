# Visão geral da arquitetura

Atualizado em 2026-10-01 (Etapa 05). Mantido pelo agente `arquiteto`. As decisões estruturais ficam nos [ADRs](#10-índice-dos-adrs). Este documento é o mapa.

## 1. Topologia de produção

O YuFin roda como um único serviço no Railway (ADR 0002). Um processo Fastify serve as três superfícies na mesma origem. O Postgres só é acessível pela rede privada. Os detalhes de imagem, papéis e backup estão no ADR 0011.

```
GitHub yjdutra/YuFin (privado) ── push main ──> CI (pnpm check + gitleaks)
                                                   │ verde ("Wait for CI")
                                                   v
Railway project "yu-fin" (Hobby, US East)
├─ service yufin  ← https://<x>.up.railway.app (edge Railway, trustProxy = 1 hop)
│   imagem: node:24 slim (digest) · monorepo + symlinks pnpm · NODE_ENV=production · USER node
│   preDeploy: node apps/api/src/db/migrate.ts   (como dono: migrations + ensureAppRole)
│   boot: config de prod obrigatória + assertLeastPrivilege (como yufin_app)
│   Fastify (apps/api) + helmet (CSP estrita, HSTS) + no-store em /api
│   ├─ /api/*  REST      web: cookie __Host-yufin_session (ADR 0010)
│   ├─ /mcp    MCP HTTP  Claude Code: Bearer (ADR 0008) → tools chamam /api via app.inject
│   └─ /*      SPA       apps/web/dist, fallback index.html
│   agendador in-process (ADR 0017): sync Pluggy 07:00/13:00/19:00 SP ── HTTPS saída ──> api.pluggy.ai
│   healthcheck: /api/health
└─ Postgres  ← só rede privada (TCP proxy removido)
    papéis: postgres (dono, só preDeploy) · yufin_app (DML, sem TRUNCATE/TRIGGER/ownership)
    backup: volume (se o Hobby oferecer) + pg_dump pelo túnel do Yuri, restore testado

Claude Code (máquina do Yuri)
├─ yufin      → produção  (escopo do usuário, ~/.claude.json; token fora do repo)
└─ yufin-dev  → 127.0.0.1:3000/mcp  (.mcp.json do projeto, ${YUFIN_DEV_TOKEN})
```

Em dev:
- A API escuta em `127.0.0.1:3000`, com PGlite em `.data/dev`.
- O Vite escuta em `0.0.0.0:5173`, com proxy de `/api` e `changeOrigin: false`, para o celular acessar pela LAN. O cookie de dev é `yufin_session`, sem `Secure`.
- O Claude Code fala direto com `127.0.0.1:3000/mcp` pela entrada `yufin-dev`.
- Senha e token MCP de dev são diferentes dos de produção.

## 2. Pacotes e dependências

```mermaid
flowchart LR
  subgraph packages
    domain["packages/domain<br/>TS puro, sem I/O<br/>Cents, CivilDate, allocate,<br/>import/ (parsers Nubank), invoice-cycle,<br/>reports/, plan/ (metas, Caixinha),<br/>sync/ (mapeia e adota Pluggy)"]
    contracts["packages/contracts<br/>zod: defineEndpoint,<br/>createApiClient, transports"]
    mcp["packages/mcp<br/>createYufinMcp, defineTool,<br/>verifier, yufinMcpPlugin"]
  end
  subgraph apps
    api["apps/api<br/>Fastify + Drizzle<br/>processo único"]
    web["apps/web<br/>React + Vite (SPA)"]
  end
  zod[(zod)]
  pg[(Postgres / PGlite)]

  contracts --> zod
  mcp --> contracts
  api --> domain
  api --> contracts
  api --> mcp
  web --> contracts
  api --> pg
  api -. HTTPS saída .-> pluggy[(Pluggy API)]
```

Regras do grafo (ADR 0001):

| Pacote | Pode importar | Não pode |
|---|---|---|
| `domain` | nada interno | I/O (rede, banco, fs, relógio implícito) |
| `contracts` | `zod` | `domain`, Fastify, banco |
| `mcp` | `contracts`, SDK MCP | banco, `apps/api`, `domain` |
| `api` | `domain`, `contracts`, `mcp` | — (é o único adaptador com I/O de banco) |
| `web` | `contracts` | `domain` direto (formatação fica na web), `mcp`, `api` |

Pacotes internos são consumidos como fonte TS (`exports: ./src/index.ts`), sem build; só a web tem build (ADR 0001, 0009).

## 3. Fluxo de uma requisição web

```mermaid
sequenceDiagram
  autonumber
  participant B as Navegador (SPA)
  participant C as ApiClient (fetchTransport)
  participant F as Fastify /api
  participant G as auth-gate (onRequest)
  participant R as rota (registerEndpoint)
  participant O as withOperation
  participant DB as Postgres (trigger yufin_audit)

  B->>C: api.call(endpoint, input)
  C->>F: HTTP same-origin (cookie)
  F->>F: CSRF em mutação: Origin == PUBLIC_ORIGIN (403), JSON (415)
  F->>G: onRequest
  G->>DB: sessionCaller: sha256(cookie) → auth_sessions · isSessionValid
  G->>G: caller = {channel:'web', actor:'web#<sessionId>'} ou null
  alt rota não pública e sem caller
    G-->>C: 401 { error }
  end
  G->>R: validação Zod de params/query/body (400 VALIDATION)
  R->>O: mutação? withOperation(db, caller{channel:'web'}, meta, fn)
  O->>DB: BEGIN · INSERT operations · set_config('yufin.op_id', id, true)
  O->>DB: INSERT/UPDATE em tabela de negócio
  DB->>DB: trigger AFTER ROW → audit_log (before/after)
  O->>DB: COMMIT
  R-->>C: resposta serializada pelo schema do endpoint
  C->>C: valida resposta com Zod (ContractError se divergir) · erro → ApiError
  C-->>B: EndpointOutput tipado
```

Leituras não abrem operação. Qualquer erro vira o formato único `{ error: { code, message, details? } }` (ADR 0003). Um 401 `UNAUTHENTICATED` faz a SPA limpar o cache e ir para `/login?motivo=expirada`.

## 4. Fluxo de login web

```mermaid
sequenceDiagram
  autonumber
  participant B as Navegador (/login)
  participant F as Fastify /api/auth/login
  participant T as rate limit + LoginThrottle (memória)
  participant H as semáforo argon2 (2 + fila 4)
  participant DB as Postgres (auth_sessions)

  B->>F: POST {password} · Origin · application/json
  F->>F: CSRF: Origin == PUBLIC_ORIGIN (403) · JSON (415)
  F->>T: 10/min por IP · IP bloqueado?
  alt bloqueado
    T-->>B: 429 TOO_MANY_ATTEMPTS + Retry-After
  end
  F->>F: sem WEB_PASSWORD_HASH → 503 AUTH_NOT_CONFIGURED
  F->>H: verifyPassword (argon2id)
  alt senha errada
    F->>T: throttle.fail(ip) · log warn {ip, reason}
    F-->>B: 401 INVALID_CREDENTIALS
  else ok
    F->>DB: INSERT auth_sessions (token_hash, credential_fp, expires_at)
    F->>T: zera o throttle do IP
    F-->>B: 200 SessionInfo · Set-Cookie __Host-yufin_session (Secure, HttpOnly, SameSite=Strict)
  end
```

O que vale para a sessão (ADR 0010):
- **Expiração:** 30 d absolutos ou 7 d sem uso. `last_seen_at` é atualizado no máximo a cada 5 min.
- **`credential_fp`:** trocar a senha derruba todas as sessões (login só com senha, revisão do ADR 0010).
- **Encerramento:**
  - `POST /api/auth/logout` revoga a sessão atual.
  - `POST /api/auth/sessions/revoke` revoga em lote.
  - A tool MCP `revoke_web_sessions` (escopo `all`) é a saída de emergência para celular perdido.
- **Estado para a SPA:** `GET /api/auth/session` é pública e responde sempre 200 com `SessionState`. O guard do TanStack Router decide a rota a partir dela.

## 5. Fluxo de uma chamada MCP

```mermaid
sequenceDiagram
  autonumber
  participant CC as Claude Code
  participant P as yufinMcpPlugin (/mcp)
  participant V as verify (Bearer)
  participant S as createYufinMcp (por requisição)
  participant A as ApiClient (injectTransport)
  participant G as auth-gate + ALS
  participant R as rota /api
  participant O as withOperation
  participant DB as Postgres (trigger)

  CC->>P: POST /mcp · Authorization: Bearer <token>
  P->>P: onRequest: hostHeaderValidation, originValidation (403)
  P->>V: preHandler: SHA-256 + timingSafeEqual contra até 2 hashes
  alt sem hash configurado
    V-->>CC: 503
  else token ausente/errado/em query
    V-->>CC: 401 WWW-Authenticate: Bearer realm="yufin"
  end
  V->>S: AuthInfo{clientId:'claude-code#…'} · makeApiClient(auth)
  Note over S,A: createInternalApiClient(app, {channel:'mcp', actor: clientId})
  S->>A: tool (ex.: get_status) → api.call(endpoints.status, {})
  A->>G: internalCaller.run(caller, () => app.inject(req))
  G->>G: store do ALS aceita só se '_lightMyRequest' in req.raw
  G->>R: caller = {channel:'mcp'}; validação Zod
  R->>O: mutação? withOperation(db, caller, meta, fn)
  O->>DB: operations(channel='mcp') · set_config · mutação
  DB->>DB: trigger → audit_log
  R-->>A: resposta JSON (inject, sem rede)
  A-->>S: saída validada ou ApiError
  S-->>CC: structuredContent + JSON em texto (ou isError {code,message})
```

Pontos-chave (ADR 0004, 0008):

- O MCP é **cliente da API**: nunca acessa o banco nem duplica regra.
- O canal `mcp` vem da credencial verificada, via `AsyncLocalStorage`; nenhum header externo o produz.
- Stateless: um `McpServer` por requisição, sem sessão.

## 6. Modelo de dados financeiro

Migrations `0005_ledger` (Etapa 03, Marco A, ADR 0012), `0006_categories` (Marco B, ADR 0015), `0007_plan` (Etapa 04, ADR 0016) e `0008_sync` (Etapa 05, ADR 0017). Todas as tabelas têm UUIDv7, centavos em `bigint`, `version`, `deleted_at` e trigger de auditoria (`yufin_attach_audit`), e estão em `UNDOABLE_TABLES` (ADR 0014).

```mermaid
erDiagram
  accounts ||--o{ invoices : "cartão tem"
  accounts ||--o{ transactions : "lançamentos"
  accounts ||--o{ balance_snapshots : "âncora de saldo"
  invoices ||--o{ transactions : "linhas da fatura"
  import_batches ||--o{ transactions : "importou"
  import_batches ||--o{ balance_snapshots : "LEDGERBAL"
  merchants ||--o{ merchant_aliases : "grafias"
  merchants ||--o{ transactions : "entidade"
  merchants |o--o{ merchants : "merged_into"
  categories ||--o{ categories : "pai (2 níveis)"
  categories |o--o{ merchants : "categoria padrão"
  categories ||--o{ category_rules : "regra aponta"
  categories |o--o{ transactions : "categoria efetiva"
  category_rules |o--o{ transactions : "se source = rule"
  categories |o--o{ budgets : "teto de categoria"
  merchants |o--o{ budgets : "teto de entidade"
  accounts ||--o| savings_goals : "meta da conta savings"

  accounts {
    text kind "checking | credit_card | savings"
    text cycle_strategy "só cartão"
    int due_day "só cartão"
  }
  invoices {
    date due_date "UNIQUE (account_id, due_date)"
    date period_start
    date period_end
  }
  import_batches {
    text file_name
    text format "nubank_card_csv | nubank_account_csv | ofx | pluggy"
    text sha256
    jsonb counts "inserted, restored, categorized, merchantsCreated..."
  }
  transactions {
    date date "data civil"
    bigint amount_cents "positivo = entra"
    text kind "regular | transfer | debt_movement"
    uuid transfer_id "só pareamento"
    text line_class "classifyNubankLine"
    text idempotency_key "UNIQUE (account_id, key)"
    text external_source "pluggy | nulo"
    text external_id "UNIQUE parcial (account_id, source, id)"
    text deleted_reason "user | import_replaced | undo"
    uuid merchant_id "entidade"
    uuid category_id "categoria efetiva (gravada)"
    text category_source "manual | system | merchant | rule"
    uuid category_rule_id "só se source = rule"
  }
  balance_snapshots {
    date as_of
    bigint balance_cents
    text source "ofx_ledgerbal | manual | pluggy"
  }
  merchants {
    text display_name "apelido"
    text kind "business | person | government | unknown"
    uuid category_id "categoria padrão"
    text notes
    uuid merged_into_id "origem de merge"
  }
  merchant_aliases {
    text key "UNIQUE, merchantKey do domínio"
  }
  categories {
    text key "chave da taxonomia (seed)"
    text kind "expense | income | transfer | debt | fee"
    text system_key "não nulo = sistema, imutável"
    text color "token cat-1..6 | cat-neutral | interest"
    text icon "lista fechada Lucide"
  }
  category_rules {
    text match_type "equals | prefix | contains"
    text pattern "sobre description_norm"
    text sign "negative | positive | null"
    text account_kind "checking | credit_card | null"
    int priority
  }
  budgets {
    text target_type "category | merchant"
    bigint amount_cents "teto mensal"
    text month_from "AAAA-MM"
    text month_to "AAAA-MM ou nulo = sem fim"
  }
  savings_goals {
    bigint target_cents
    date target_date "opcional"
    jsonb milestones "[{cents, label}]"
  }
  plans {
    text title "uma linha viva"
    text summary
    date started_on
    jsonb rules "string[]"
    jsonb phases "[{title, description, status}]"
  }
```

O que não vira coluna (ADR 0012):
- **Status e total da fatura:** derivados na leitura (`invoiceStatus` e soma das linhas).
- **Transferência:** não tem tabela. São duas linhas com o mesmo `transfer_id`; uma perna `transfer` com `transfer_id` nulo ainda não foi pareada.
- **Gastos e receitas:** saem só de `kind = 'regular'`, pela função pura `monthlySummary`.

Entidades e categorias (ADR 0015):
- **Entidade** = estabelecimento, pessoa ou órgão, com apelido, tipo, categoria padrão e notas. A chave do alias vem de `merchantKey` (domínio): Pix e TED do mesmo favorecido viram `PIX:<NOME>` nas duas contas; estorno e IOF apontam para a entidade da compra. A importação liga cada linha; chave nova cria a entidade sem categoria. `merchants.merge` move aliases e lançamentos para o alvo (origem em soft delete com `merged_into_id`).
- **Categoria efetiva gravada no lançamento**, com precedência **manual > sistema forte (IOF) > entidade > regra > sistema fraco** (`resolveCategory`). Manual nunca é sobrescrita. Só `regular` recebe categoria de usuário; `transfer`/`debt_movement` só a de sistema. Regras são secundárias.
- **Backfill no boot:** `backfillCategorization` liga e categoriza o que veio antes da 0006 (operação `system`; no-op quando não há pendência).
- **Relatórios** (só leitura, domínio puro): `reports.monthly` (`monthlySummary`), `reports.overview` (mês a mês) e `reports.pixCreditCost` (Pix enviado × "Pix no Crédito" do cartão, sobre todas as faturas).

Plano, metas e Caixinha (ADR 0016):
- **Plano** = uma linha viva em `plans`, com campos estruturados (sem markdown). O Claude substitui inteiro (`update_plan`); o histórico é o `audit_log`. A web renderiza texto puro.
- **Teto em vigor no mês** (`resolveBudget`): a linha viva mais específica (menor janela) e, no empate, a mais recente. "A partir de M" fecha a anterior em M−1, sem reescrever meses passados. Gasto = o de `monthlySummary` (só `regular`, estorno abate); categoria pai soma as filhas; teto de entidade é independente do da categoria.
- **Caixinha** = conta `kind = 'savings'`, sem lançamentos próprios. Saldo = último snapshot `manual` − Σ das linhas `line_class = 'reserve'` da conta corrente com data posterior (`savingsBalance`). As linhas `reserve` seguem `transfer`, fora dos gastos.
- **Histórico do plano** é derivado na leitura (gastos, sobra, guardado, custo do Pix no crédito, metas atingidas ou estouradas).
- **Web só leitura** nesta etapa (`/plano` e card na home). Quem edita é o Claude, pelo MCP.
- **MeuPluggy:** o spike local da etapa 04 virou a sincronização da etapa 05 (§8). A Caixinha passa a receber snapshot `pluggy` (soma dos investimentos ativos) a cada sincronização.

Sincronização (ADR 0017):
- **`external_source` + `external_id`** identificam o lançamento no Pluggy. A sync e a importação de arquivo **adotam** a linha da outra origem (data + valor, ordinal; depois tolerância de dias com candidato único) em vez de inserir de novo.
- **Estado** em `settings` (`sync.pluggy`): última execução, resultado, código de erro, próxima execução, `consentExpiresAt`, mapa de contas. O segredo nunca entra no banco.

## 7. Fluxo de importação (canal principal)

O Yuri manda os arquivos no chat do Claude Code local ("atualiza o YuFin com estes extratos"). Não há upload pela web nesta etapa.

```mermaid
sequenceDiagram
  autonumber
  actor Y as Yuri
  participant CC as Claude Code (skill /atualizar-financas)
  participant M as MCP yufin (import_statements)
  participant A as POST /api/imports
  participant D as packages/domain
  participant O as withOperation
  participant DB as Postgres

  Y->>CC: "atualiza com estes arquivos" (CSV/OFX locais)
  CC->>CC: lê cada arquivo local como texto
  CC->>M: import_statements {files: [{fileName, content}] ≤ 12}
  loop um arquivo por chamada (cada um com seu undo)
    M->>A: api.call(imports.create, {fileName, content ≤ 512 KiB, dryRun?})
    A->>D: detecta formato · parse · normalizeDescription · classifyNubankLine · idempotencyKey
    A->>DB: lê chaves existentes da conta/fatura
    A->>D: planInvoiceImport (insere, restaura, atualiza, remove) · reconcileTransfers (±3 d)
    A->>O: withOperation(action 'imports.create', canal mcp)
    O->>DB: import_batches · accounts/invoices (se novos) · transactions · balance_snapshots
    DB->>DB: trigger → audit_log
    A-->>M: contagens + avisos + operationId
  end
  M-->>CC: structuredContent (texto do extrato sanitizado)
  CC->>M: list_invoices / get_invoice: confere totais e pareamentos
  CC-->>Y: resumo + link do dashboard (pergunta só o ambíguo)
```

Reimportar o mesmo arquivo dá "0 novas" (ADR 0013). Errou? `undo_operation` com o `operationId` do arquivo (ADR 0014). No Marco B, a importação já liga entidades e grava a categoria efetiva; a skill segue para `organizar-financas` (`list_merchants` sem categoria → `update_merchant`/`bulk_update_merchants`/`merge_merchants`, ADR 0015).

## 8. Fluxo da sincronização (Pluggy)

Três vezes por dia, sem o Yuri fazer nada. O botão "Atualizar agora" (web) e a tool `sync_now` (MCP) chamam o mesmo `POST /api/sync/run`. Arquivos continuam como reserva (§7).

```mermaid
sequenceDiagram
  autonumber
  participant T as Agendador (main.ts, clock)
  participant S as runPluggySync
  participant P as Pluggy API
  participant D as packages/domain (sync/, import/)
  participant O as withOperation
  participant DB as Postgres

  T->>S: 07/13/19h SP (ou boot + 2 min se > 8 h) · mutex em memória
  S->>P: /auth (API key só em memória) · /items/:id · /accounts
  S->>P: /v2/transactions (cursor, desde última − 10 d; 1ª vez desde 2026-06-01) · /bills · /investments
  alt 401/403, consentimento vencido, 5xx/timeout
    S->>O: sync.status (system): só o código de erro em settings
  end
  S->>D: mapPluggyTransaction (data, sinal, parcela, descrição no padrão Nubank)
  S->>DB: lê linhas da janela (com e sem external_id)
  S->>D: planAdoption · invoiceForPluggyLine · caixinhaBalance
  S->>O: sync.run (canal do caller; agendador = system/pluggy-sync)
  O->>DB: pg_try_advisory_xact_lock (ocupado → SYNC_RUNNING)
  O->>DB: import_batches(pluggy) · adota/insere/atualiza (additive) · linkMerchants · recategorize · reconcileTransfers
  O->>DB: balance_snapshots(pluggy) · accounts.credit_limit_cents · settings sync.pluggy
  DB->>DB: trigger → audit_log
  S-->>T: contagens + avisos + operationId (undo_operation desfaz)
```

Nunca remove por ausência nem usa a "fatura por diff" (só o arquivo de fatura faz isso, e não remove linha com `external_id`). Execução sem mudança grava só o estado.

## 9. Fronteiras

| Fronteira | O que atravessa | Garantia |
|---|---|---|
| Internet → edge Railway → app | HTTPS | `trustProxy` = 1 hop. helmet com CSP estrita, HSTS, `frame-ancestors 'none'`. `no-store` em `/api` (ADR 0011) |
| Internet → `/api` | HTTP JSON | deny-by-default: sem credencial, só rotas `auth: 'public'`. Limite de 1 MiB. Sem Bearer externo |
| Navegador → `/api` (sessão) | cookie `__Host-yufin_session` | Sessão server-side (o banco guarda só o sha256). CSRF: SameSite=Strict + Origin + JSON. Login com rate limit, throttle e disjuntor (ADR 0010) |
| Internet → `/mcp` | MCP Streamable HTTP | Host/Origin (403). Bearer por hash (401). 503 sem hash. Limite de 4 MiB |
| MCP → API | `app.inject` in-process | Caller via ALS, válido só em inject. Contrato Zod nos dois lados |
| API → banco | SQL via Drizzle como `yufin_app` | Mutação só dentro de `withOperation` (senão YF001). `audit_log` append-only (YF002). O papel não tem TRUNCATE/TRIGGER/ownership, verificado no boot. Exceção: `auth_sessions` não é auditada (ADR 0010) |
| preDeploy → banco | DDL como dono | Só migrations + `ensureAppRole`. A credencial do dono fica no ambiente do container (resíduo aceito, ADR 0011) |
| Segredos | env do Railway | Prod ≠ dev. Gerados no terminal do Yuri (`auth:setup` exige TTY). O token MCP de prod fica só em `~/.claude.json`. `PLUGGY_*` saem de `.env.pluggy` (local, fora do git) para o Railway por `pnpm prod:setup pluggy` (`--stdin`) |
| Domínio | funções puras | sem I/O; `Cents` e `CivilDate` com brand; relógio injetado (`clock`) |
| Dados de terceiros (extratos, Etapa 03+) | texto não confiável | guardado bruto; saída estruturada e sanitizada (`sanitizeUntrustedText`); nunca vira instrução |
| App → Pluggy (saída) | HTTPS, `X-API-KEY` de vida curta | Credenciais só em env (`PLUGGY_*`); key em memória; timeout + retry; nada vai a log, erro, resposta ou `audit_log`. Sem webhook de entrada (ADR 0017) |
| Dados do Pluggy | texto não confiável | mesma regra dos extratos: guardado bruto, `sanitizeUntrustedText` no MCP; erro gravado só como código |
| Claude Code → `POST /api/imports` | conteúdo do arquivo como texto JSON | ≤ 512 KiB e ≤ 5 000 linhas por arquivo; OFX sem DOCTYPE/ENTITY; importação idempotente (ADR 0013) |

Invariantes transversais: dinheiro em centavos inteiros, datas civis em `America/Sao_Paulo`, UUIDv7 na app, sinal positivo = entra (ADR 0007). Sem hard delete: `deleted_at` + `version`; undo é uma operação genérica sobre o `audit_log` (ADR 0006, 0014). Só lançamento `regular` entra em gastos e receitas (ADR 0012).

## 10. Índice dos ADRs

| # | Título | Status |
|---|---|---|
| [0001](adr/0001-monorepo-e-layout.md) | Monorepo pnpm + Turborepo, pacotes consumidos como fonte TS | Aceito |
| [0002](adr/0002-servico-unico-railway.md) | Serviço único no Railway servindo /api, /mcp e a SPA | Aceito |
| [0003](adr/0003-contratos-zod-cliente-tipado.md) | Contratos Zod e cliente tipado próprio (`defineEndpoint`) | Aceito |
| [0004](adr/0004-mcp-stateless-in-process.md) | Servidor MCP (SDK v2) stateless, in-process, via inject | Aceito |
| [0005](adr/0005-postgres-drizzle-pglite.md) | PostgreSQL + Drizzle ORM 0.45; PGlite em dev e testes | Aceito |
| [0006](adr/0006-auditoria-por-trigger.md) | Auditoria por trigger, operações, undo e soft delete | Aceito |
| [0007](adr/0007-dinheiro-datas-ids-sinal.md) | Dinheiro em centavos, datas civis, UUIDv7 e convenção de sinal | Aceito |
| [0008](adr/0008-autenticacao-single-user.md) | Autenticação single user e caller interno não forjável | Aceito |
| [0009](adr/0009-toolchain.md) | Toolchain: Node 24 type stripping, TS 7, Biome, Vitest | Aceito |
| [0010](adr/0010-autenticacao-web.md) | Autenticação web: sessão server-side, argon2id, CSRF e anti-força-bruta (revisado: só senha) | Aceito |
| [0011](adr/0011-producao-railway.md) | Produção no Railway: imagem, deploy, papéis do Postgres e backup | Aceito |
| [0012](adr/0012-livro-razao.md) | Livro-razão: lançamentos com `kind`, transferência por pareamento e fatura derivada | Aceito |
| [0013](adr/0013-importacao-idempotente.md) | Importação idempotente: chaves versionadas, fatura por diff e arquivo como texto | Aceito |
| [0014](adr/0014-undo-generico.md) | Undo genérico a partir do `audit_log` | Aceito |
| [0015](adr/0015-entidades-e-categorias.md) | Entidades com apelido, categorias em 2 níveis e categoria efetiva gravada no lançamento | Aceito |
| [0016](adr/0016-plano-metas-caixinha.md) | Plano financeiro estruturado, metas mensais com vigência e Caixinha como conta `savings` | Aceito |
| [0017](adr/0017-sincronizacao-pluggy.md) | Sincronização diária pelo MeuPluggy: adoção por `external_id`, modo aditivo e agendador in-process | Aceito |

Referências: [plano de construção](../plano-de-construcao.md) · [Etapa 01, Anexo A](../etapas/etapa-01.md) · [Etapa 02, Anexo A](../etapas/etapa-02.md) · [Etapa 03](../etapas/etapa-03.md) · [Etapa 04](../etapas/etapa-04.md) · [Etapa 05](../etapas/etapa-05.md) · [estratégia de testes](../processo/estrategia-testes.md) · [deploy](../operacao/deploy.md).
