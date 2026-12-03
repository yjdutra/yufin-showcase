# Etapa 01 — Fundação do monorepo

Status: **concluída** (2026-09-30) · Início: 2026-09-30 · Ref git de início: b3b32f6 · Plano aprovado pelo Yuri em 2026-09-30

## Contexto

Primeira etapa de código do YuFin (roadmap em `docs/plano-de-construcao.md` §6). O objetivo é deixar o esqueleto das três superfícies funcionando de ponta a ponta, sem funcionalidade de negócio ainda:
- tooling;
- domínio base (dinheiro e datas);
- contratos tipados;
- API com auditoria por trigger;
- MCP em `/mcp`;
- shell da web.

Todas as etapas seguintes constroem em cima disso.

**Critério de pronto:**
- `pnpm dev` sobe tudo.
- O Claude Code local chama a tool `get_status` do MCP, e a resposta traz a versão, o banco ok e `caller.channel = "mcp"`.
- A página abre no celular pela LAN.
- A auditoria por trigger está funcionando.

Desenho técnico: agente `arquiteto` (2026-09-30), versões conferidas com `npm view`. Na execução, o desenho completo (assinaturas, SQL, config) é gravado em `docs/etapas/etapa-01.md` para os agentes consultarem.

## Decisões desta etapa

| Tema | Decisão |
|---|---|
| Pacotes internos | Consumidos como **fonte TS** (`exports: ./src/index.ts`), sem build. O Node 24 roda `.ts` nativamente (type stripping), sem tsx. Só a web tem build. Regras: `erasableSyntaxOnly`, `verbatimModuleSyntax`, imports com a extensão `.ts` |
| TypeScript | **7.0.2**, só para typecheck; Biome 2.5.14 para lint e formatação. Fallback: TS 6.0.3 + ESLint (ADR 0009) |
| LSP | `npm i -g typescript@6.0.3` (via nvm, sem sudo), só para o plugin de LSP *(decisão do Yuri)* |
| Versões | Fixadas no `catalog:` do `pnpm-workspace.yaml`, com `minimumReleaseAge` de 1 dia (defesa de supply chain) |
| Principais | zod 4.6.5 · fastify 5.12.5 + fastify-type-provider-zod 7.0.0 (+ os peers @fastify/swagger e openapi-types) · drizzle-orm 0.45.3 / drizzle-kit 0.31.11 · pg 8.23.0 · @electric-sql/pglite 0.5.8 · @modelcontextprotocol/server 2.2.0 + node 2.1.0 + fastify 2.0.0 (+ client 2.2.0 nos testes) · vitest 5.0.2 · fast-check 4.10.2 · react 19.3 · vite 8.3.1 · @tanstack/react-router 1.170 / react-query 5.104 · tailwindcss 4.3.3 · vite-plugin-pwa 1.3.0 · @playwright/test 1.63 · uuid 14 (v7) · turbo 2.11.5 |
| Token MCP de dev | `.claude/settings.local.json` → `env.YUFIN_TOKEN` (fora do git). O servidor guarda só o hash (`MCP_TOKEN_SHA256`). `pnpm mcp:token` gera o par *(decisão do Yuri)* |
| Dev na LAN | Só o Vite (0.0.0.0:5173, com proxy de `/api`) fica exposto. A API fica em 127.0.0.1:3000, e o Claude Code fala com ela direto em `/mcp`. `pnpm serve` (build + API em 0.0.0.0) testa o shell servido pela própria API |
| `/mcp` sem hash configurado | Responde **503**, nunca fica aberto. A auth web completa (senha + TOTP) é da Etapa 02 |
| Adiado | Parser de texto BRL/Nubank (04), conversão de reais digitados no MCP (03), shadcn e design system (03), gitleaks e CI (02) |

## Desenho-chave (resumo)

- **domain.**
  - `Cents` é um inteiro seguro com brand, com `cents`, `addCents`, `subCents`, `negateCents` e `sumCents`.
  - `allocate(total, weights)` faz rateio pelo maior resto.
  - `CivilDate` é uma string `YYYY-MM-DD` com brand. Funções: `parseCivilDate`, `civilDate`, `addDays`, `addMonths` (com clamp no fim do mês), `diffDays`, `compareCivil`, `daysInMonth` e `civilDateAt(instant, 'America/Sao_Paulo')`.
- **contracts.**
  - `defineEndpoint({id, method, path, params?, query?, body?, response, auth: 'public'|'authenticated', summary})`.
  - `createApiClient(transport).call(endpoint, input)` valida a resposta com Zod e converte o corpo de erro em `ApiError`.
  - Transportes `fetchTransport` e `injectTransport`. Endpoints `system.health` (público) e `system.status` (autenticado).
  - `contracts` depende só do zod, não do domain.
- **api.**
  - `buildApp({config, db, clock})` e `registerEndpoint(app, endpoint, handler)`.
  - Formato único de erro; `loadConfig` com Zod.
  - `openDb`: `pg` quando existe `DATABASE_URL`; senão PGlite em `.data/dev`.
  - `runMigrations` programático, em pg e PGlite.
  - Logger com redact de `authorization` e `cookie`.
  - SPA via `@fastify/static` com fallback para `index.html` (nunca para `/api` ou `/mcp`).
- **Auditoria.**
  - Tabelas `operations`, `audit_log` e `settings`.
  - Função plpgsql `yufin_audit()` exige `current_setting('yufin.op_id')`; sem ela, erro YF001.
  - `yufin_attach_audit(tabela)` é chamado explicitamente em cada migration nova.
  - `audit_log` é append-only (erro YF002).
  - `withOperation(db, caller, meta, fn)` abre a transação, grava a operação e faz `set_config` local.
- **Caller interno não forjável.**
  - O MCP chama a API com `app.inject` dentro de um `AsyncLocalStorage.run(caller)`. O `auth-gate` só aceita a store em requisições do inject (`_lightMyRequest`).
  - Não há header envolvido, então requisição externa nunca obtém o canal `mcp`.
  - `/api` é deny-by-default.
- **mcp.**
  - `createYufinMcp({api, version})` registra as tools. `defineTool` sempre devolve `structuredContent` + JSON em texto, e converte `ApiError` em `isError`.
  - `createMcpCredentialVerifier(hashes)`: Bearer só no header, SHA-256, `timingSafeEqual`, até 2 hashes.
  - `yufinMcpPlugin`: `createMcpHandler` stateless (`legacy: 'stateless'`) + `toNodeHandler`, com `hostHeaderValidation`/`originValidation` (403).
  - Tool `get_status` chama `/api/status` via inject.
- **web.** React 19 + Vite 8 + TanStack Router em code-based (sem gerador) + Query + Tailwind 4 + manifest PWA. A home mostra "YuFin" e o status do `/api/health`.

## Tarefas (ondas)

| # | Onda | Agente | Entrega | Dep. |
|---|---|---|---|---|
| T1 | 0 | devops | Raiz: `package.json` (packageManager pnpm 12.8.1, engines node 24), `pnpm-workspace.yaml` com catalog, `turbo.json`, `biome.json`, `tsconfig.base.json`, `vitest.config.ts`, `.nvmrc`, scripts. Esqueleto dos 5 pacotes. **Instala todas as dependências de uma vez** (evita disputa de lockfile). Resultado: `pnpm check` verde no vazio | — |
| T2 | 1 | especialista-financeiro | `packages/domain` (Money, allocate, CivilDate) + testes de especificação | T1 |
| T3 | 1 | backend | `packages/contracts` | T1 |
| T4 | 1 | arquiteto | ADRs 0001–0009 + `docs/arquitetura/visao-geral.md` | — |
| T5 | 2 | frontend | `apps/web` (shell) | T3 |
| T6 | 2 | backend | `apps/api`: config, db, migrations + trigger, `withOperation`, `registerEndpoint`, auth-gate, caller interno, rotas health/status, SPA e main. **Primeiro passo:** smoke de migrate + trigger no PGlite | T2, T3 |
| T7 | 2 | mcp | `packages/mcp` + `.mcp.json` + script `mcp:token` | T3 |
| T8 | 3 | backend | `mcp-wiring.ts` (monta `/mcp` na API, `makeApiClient` → caller interno) + `env.example` final. **Primeiro passo:** validar a propagação do ALS pelo inject | T6, T7 |
| T9 | 3 | devops | `docs/operacao/dev-local.md` (token, `.env`, LAN, `db:reset`) + proposta da seção Comandos do CLAUDE.md | T1 |
| T10 | 4 | orquestrador | Aceite manual. Gerar o token de dev, gravar `YUFIN_TOKEN` no `settings.local.json` e o hash no `.env`, instalar TS 6.0.3 global para o LSP | T8 |

Agentes paralelos dentro de uma mesma onda não mexem nos mesmos arquivos. Cada agente roda só `pnpm check` no seu pacote e registra a entrada no journal `.claude/squad/journal/etapa-01.md`.

## Scripts

| Script | O que faz |
|---|---|
| `check` | `biome check . && turbo run typecheck` (cache do turbo; aceita `--filter`) |
| `test:etapa` | `scripts/test-etapa.mjs`: pega a ref do journal (ou de `ETAPA_REF`), roda `pnpm check` e depois `turbo run test test:e2e --filter=...[ref]` |
| `test:full` | Tudo |
| `dev` | turbo com api + web |
| `serve` | Build da web + API em 0.0.0.0 |
| `db:generate`, `db:migrate`, `db:reset` | Banco |
| `mcp:token` | Gera o token e o hash |

## Fechamento (`/fechar-etapa 01`)

**QA:** os testes abaixo, meta de menos de 60 s.
- **Domain:**
  - `cents` rejeita float, NaN e valores inseguros, e normaliza -0. Propriedades de `sumCents` e de `allocate` (Σ = total).
  - `CivilDate`: 29/02 em 2026 × 2028; `addMonths` de 31/01; virada de ano; `diffDays`/`addDays` como propriedade; `civilDateAt` na borda 02:59Z/03:00Z.
- **Contracts:** path, query, parse, `ApiError`, `ContractError`.
- **API (PGlite em memória):**
  - migrations do zero;
  - toda tabela auditável tem trigger;
  - `withOperation`: grava auditoria; mutação fora dele dá YF001; UPDATE em `audit_log` dá YF002; rollback não deixa operação órfã;
  - health 200;
  - **deny-by-default** percorrendo todas as rotas, inclusive com header forjado `x-yufin-channel: mcp`;
  - 404 JSON e fallback da SPA;
  - `loadConfig` em produção sem `DATABASE_URL` falha.
- **MCP:**
  - `listTools` = `['get_status']` com `outputSchema`; `structuredContent` válido; `isError`;
  - verificador aceita 2 hashes e rejeita entrada malformada;
  - **ponta a ponta via HTTP** com o client oficial: ok com canal `mcp`; 401 sem token; 401 com token errado; 403 com Origin inválida; token em query não autentica.
- **Web:** Playwright em 390×844 contra `pnpm serve`: carrega, sem erro no console, com o manifest.

**cybersecurity:**
- caller interno via ALS e o uso de `inject`;
- verificador do Bearer (tempo constante, sem log do token, só header);
- Host/Origin e o 503 sem hash;
- exposição na LAN;
- redact nos logs e error handler sem stack nem SQL;
- trigger (`search_path`, não `SECURITY DEFINER`, append-only);
- fallback da SPA;
- segredos fora do git;
- `pnpm audit --prod`;
- limites de corpo (1 MiB na API, 4 MiB no MCP).

**ui-ux:** não entra; a revisão visual começa na 03, quando houver design system.

## Riscos acompanhados

1. Drizzle 0.45 × PGlite 0.5 (PG 18). O smoke no início da T6 cobre; fallback: PGlite 0.4.6.
2. ALS × `app.inject`. Validado no início da T8; fallback: segredo aleatório por processo em header (ADR 0008).
3. Type stripping × `pnpm deploy` (arquivos em `node_modules`) só afeta o Dockerfile da Etapa 02: bundle da API ou cópia com symlinks.
4. Turbo `--filter=...[ref]` precisa enxergar mudanças ainda não commitadas. O QA confirma na primeira execução.
5. O LSP pode escolher o TS 7 do workspace em vez do global 6.0.3. Conferido na T10; ajustar a configuração do plugin se necessário.

## Verificação ponta a ponta (T10)

1. `pnpm install && pnpm check` verde.
2. `pnpm mcp:token` → hash no `.env`, token no `.claude/settings.local.json`.
3. `pnpm dev` → `curl 127.0.0.1:3000/api/health` responde `{"status":"ok"}`, e `curl 127.0.0.1:3000/api/status` responde 401.
4. Reiniciar o Claude Code → `claude mcp list` mostra o yufin conectado → a tool `get_status` devolve a versão, `db.driver = "pglite"`, `caller.channel = "mcp"` e a data de hoje em São Paulo.
5. O celular na mesma rede abre `http://192.168.1.x:5173` e vê o shell com health ok.
6. `pnpm serve` → `http://<ip>:3000` serve a SPA.
7. `/fechar-etapa 01`: QA, segurança, curador e commit.


## Resultado do fechamento (2026-09-30)

- **Entregue:** monorepo (pnpm 12 + Turborepo, TS 7 + Biome), domain (Money, allocate, CivilDate), contracts (`defineEndpoint` + client fetch/inject), API Fastify com auditoria por trigger (migrations 0000–0002), `/mcp` com `get_status`, shell da web PWA, ADRs 0001–0009, guia de dev local, modelo de ameaças.
- **Aceite do Yuri:** web no celular via LAN ✅ · `get_status` pelo Claude Code com canal `mcp` ✅.
- **Testes:** `pnpm test:etapa` verde — 344 testes (domain 233, contracts 12, mcp 27, api 70 + ...) + 2 e2e Playwright em 390×844, ~8–10 s.
- **Segurança:** A1 (alto, Vite servia `.claude/` na LAN), A2 (médio, proxy `/api/../mcp`), A3 (baixo, TRUNCATE/adulteração da auditoria), A4 (baixo, deny de `.env`), A5 (baixo, symlinks do pnpm) — **todos corrigidos e verificados**; token de dev rotacionado. Bug do QA (`ALLOWED_HOSTS`) corrigido.
- **Dívidas / próximas etapas:** Etapa 02 — papéis Postgres (app sem TRUNCATE/ALTER; hoje o dono contorna triggers), `PUBLIC_ORIGIN` + `trustProxy`, `NODE_ENV=production` fixo na imagem, Dockerfile sem `pnpm deploy` (type stripping × node_modules); Etapa 03 — `undo_operation` mapeando YF002 → `ALREADY_UNDONE`, design system (shadcn, tokens, ícone PNG iOS); `PUBLIC_ORIGIN` restrito a `scheme://host[:porta]` se virar CORS/cookie/redirect; lacunas de teste listadas pelo QA no journal.

---

# Anexo A — Desenho técnico detalhado (arquiteto, 2026-09-30)

Referência para os agentes executores. Em caso de conflito com o resumo acima, este anexo detalha; decisões novas vão para ADR.

## A.1 Regras de pacote (fonte TS, sem build)

- `"type": "module"`, `"exports": { ".": "./src/index.ts" }`, sem `dist` (exceto `apps/web`).
- tsconfig base: `target es2024`, `module`/`moduleResolution` `nodenext`, `strict`, `noUncheckedIndexedAccess`, `verbatimModuleSyntax`, `erasableSyntaxOnly`, `allowImportingTsExtensions`, `noEmit`, `skipLibCheck`, `"types": ["node"]` (TS 7: `types` default é `[]`; `baseUrl` removido).
- Imports relativos **com extensão `.ts`**. Sem enum/namespace. Sem `paths` em pacotes Node (usar `exports`/`imports`).
- Rodar TS: `node --watch src/main.ts` (type stripping nativo do Node 24). drizzle-kit usa seu próprio esbuild.
- Armadilha (Etapa 02): Node recusa stripping de `.ts` com realpath dentro de `node_modules` — `pnpm deploy` injeta pacotes lá. No Dockerfile: copiar monorepo com symlinks do pnpm ou bundlar a API.
- Grafo: `domain` (folha) ← `api`; `contracts` (só zod) ← `mcp`, `api`, `web`; `mcp` ← `api`.

## A.2 Versões adicionais / notas

- `fastify-type-provider-zod@7.0.0` exige peers `@fastify/swagger@9.9.0` e `openapi-types@12.1.3` explícitos.
- `@modelcontextprotocol/node@2.1.0` fornece `toNodeHandler` (peer `hono` opcional). `@modelcontextprotocol/fastify@2.0.0` só para `hostHeaderValidation`/`originValidation`.
- `@vitejs/plugin-react@6.1.1` (exige Vite 8). `@types/node@24.19.0`. `pino-pretty@13.1.3` (dev). `@types/pg@8.23.1`.
- Se a versão mais recente saiu hoje, fixar a anterior (`minimumReleaseAge`). Confirmar os nomes das chaves no pnpm 12 (`minimumReleaseAge`, allowlist de build scripts / `pnpm approve-builds`).

## A.3 Árvore

```
/  package.json · pnpm-workspace.yaml (catalog) · turbo.json · biome.json · tsconfig.base.json · vitest.config.ts (projects) · .nvmrc · env.example · .mcp.json · scripts/test-etapa.mjs
packages/domain/src/     index.ts · money.ts · allocate.ts · civil-date.ts   (testes ao lado)
packages/contracts/src/  index.ts · endpoint.ts · client.ts · errors.ts · primitives.ts · transports/{fetch,inject}.ts · endpoints/{system,index}.ts
packages/mcp/src/        index.ts · server.ts · define-tool.ts · tools/system.ts · http/verify-credential.ts · http/plugin.ts
packages/mcp/scripts/    new-token.ts
apps/api/                drizzle.config.ts · drizzle/0000_init.sql · drizzle/0001_audit.sql (custom) · drizzle/meta/
apps/api/src/            main.ts · app.ts · config.ts · logger.ts · db/{client,migrate,with-operation,ids}.ts · db/schema/{index,system}.ts
                         http/{register-endpoint,error-handler,auth-gate,internal-caller,spa}.ts · routes/system.ts · mcp-wiring.ts
apps/web/                vite.config.ts · index.html · public/icon.svg · src/{main.tsx,router.tsx,api.ts,routes/home.tsx,styles.css}
docs/arquitetura/        visao-geral.md · adr/0001…0009 ; docs/operacao/dev-local.md
```
QA cria no fechamento: `apps/web/playwright.config.ts`, `apps/web/e2e/`, `apps/api/test/helpers/`, `packages/mcp/test/helpers/`.

## A.4 Domain

```ts
export type Cents = number & { readonly __brand: 'Cents' };
export function cents(n: number): Cents;            // throws se !Number.isSafeInteger; -0 → 0
export function isCents(n: unknown): n is Cents;
export function addCents(a: Cents, b: Cents): Cents; // checa overflow seguro
export function subCents(a: Cents, b: Cents): Cents;
export function negateCents(a: Cents): Cents;
export function sumCents(xs: Iterable<Cents>): Cents;
export function allocate(total: Cents, weights: readonly number[]): Cents[]; // maior resto; desempate menor índice; Σ = total; pesos ≥0, ao menos um >0

export type CivilDate = string & { readonly __brand: 'CivilDate' };
export const SAO_PAULO = 'America/Sao_Paulo';
export function parseCivilDate(s: string): CivilDate;
export function isCivilDate(s: unknown): s is CivilDate;
export function civilDate(y: number, m: number, d: number): CivilDate;
export function toParts(d: CivilDate): { year: number; month: number; day: number };
export function addDays(d: CivilDate, n: number): CivilDate;
export function addMonths(d: CivilDate, n: number): CivilDate;   // clamp fim de mês
export function daysInMonth(year: number, month: number): number;
export function diffDays(a: CivilDate, b: CivilDate): number;
export function compareCivil(a: CivilDate, b: CivilDate): -1 | 0 | 1;
export function civilDateAt(instant: Date, timeZone?: string): CivilDate; // Intl; default SP
```
Aritmética por dia-época inteiro (sem `Date` para somar dias).

## A.5 Contracts

```ts
export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
export type EndpointAuth = 'public' | 'authenticated';
export interface Endpoint<P, Q, B, R extends z.ZodType> {
  id: string; method: HttpMethod; path: `/api/${string}`;   // ':param'
  params?: P; query?: Q; body?: B; response: R;
  successStatus?: 200 | 201 | 204; auth: EndpointAuth; summary: string;
}
export function defineEndpoint<const E extends AnyEndpoint>(e: E): E;
export type EndpointInput<E>;   // params/query/body obrigatórios quando o schema existe
export type EndpointOutput<E> = z.output<E['response']>;
export const ApiErrorBody = z.object({ error: z.object({ code: z.string(), message: z.string(), details: z.unknown().optional() }) });
export class ApiError extends Error { status: number; code: string; details?: unknown }
export class ContractError extends Error {}
export interface TransportRequest { method: HttpMethod; path: string; query?: Record<string, string>; body?: unknown }
export interface Transport { send(req: TransportRequest): Promise<{ status: number; body: unknown }> }
export interface ApiClient { call<E extends AnyEndpoint>(e: E, input: EndpointInput<E>): Promise<EndpointOutput<E>> }
export function createApiClient(transport: Transport): ApiClient;
export function fetchTransport(o?: { baseUrl?: string; fetch?: typeof fetch }): Transport;  // credentials 'same-origin'
export type InjectFn = (r: { method: string; url: string; payload?: unknown; headers?: Record<string, string> }) => Promise<{ statusCode: number; body: string }>;
export function injectTransport(inject: InjectFn): Transport;
// primitives
export const CentsSchema = z.int(); export const CivilDateSchema = z.iso.date();
export const IdSchema = z.uuidv7(); export const ChannelSchema = z.enum(['web','mcp','cli','system']);
// endpoints/system.ts
health: GET /api/health, public → { status: 'ok' }
status: GET /api/status, authenticated → StatusSchema = { app:{name,version,commit?,env}, db:{driver:'pg'|'pglite', migrationsApplied:int, lastMigration:string|null}, time:{now: iso datetime, today: CivilDate, timeZone}, caller:{channel} }
export const endpoints = { health, status } as const;
```
Sem `transform` em schemas de resposta (type-provider-zod 7 serializa via encode; MCP precisa de JSON Schema). Chamada: `api.call(endpoints.status, {})`.

## A.6 API

```ts
export function registerEndpoint<E>(app, e: E, handler: (input: {params,query,body}, ctx: { caller: Caller | null; req }) => Promise<EndpointOutput<E>>): void;
// withTypeProvider<ZodTypeProvider>().route({ method, url: e.path, schema: { params, querystring, body, response: { [status]: e.response } }, config: { auth: e.auth, endpointId: e.id }, handler })
```
- `setErrorHandler`: validação → 400 `VALIDATION`; `ApiError` → seu status; resto → 500 `INTERNAL` (sem stack/SQL); 404 em `/api/*` → JSON `NOT_FOUND`.
- Config (`loadConfig(env)` pura, Zod): `NODE_ENV`, `HOST` (127.0.0.1), `PORT` (3000), `LOG_LEVEL`, `DATABASE_URL` (obrigatória em production), `PGLITE_DIR` (default `<raiz>/.data/dev`, resolvido via `import.meta.url`), `MCP_TOKEN_SHA256` (1–2 hex64 por vírgula; obrigatória em production; ausente em dev → `/mcp` 503), `PUBLIC_ORIGIN`, `ALLOWED_HOSTS` (CSV), `WEB_DIST`, `RAILWAY_GIT_COMMIT_SHA?`.
- `openDb(cfg) → { db, driver: 'pg'|'pglite', close() }`; `runMigrations(handle)` com `drizzle-orm/node-postgres/migrator` ou `drizzle-orm/pglite/migrator`, `migrationsFolder: apps/api/drizzle`. Com PGlite, migra no boot. SIGTERM fecha o PGlite (evita corromper).
- Logger pino: `redact: ['req.headers.authorization','req.headers.cookie']`, sem corpo.
- Limite de corpo 1 MiB (API); 4 MiB no handler MCP.
- SPA: `@fastify/static` (`root: WEB_DIST`, `wildcard: false`, `/assets/*` immutable); `setNotFoundHandler`: GET fora de `/api` e `/mcp` com Accept html → `index.html` no-cache; resto → 404 JSON. Rotas case-sensitive.

### Banco e auditoria

```
operations: id uuid pk (v7 app) · channel text check (web,mcp,cli,system) · actor text · action text · request_id text null
            · undo_of uuid null → operations · undone_by uuid null → operations · created_at timestamptz default now()
audit_log:  id bigint identity pk · op_id uuid not null → operations · table_name text · row_id text
            · action text check (insert,update,delete) · before jsonb null · after jsonb null · created_at timestamptz default now()
            · índices (op_id), (table_name,row_id)
settings:   key text pk · value jsonb · version int default 1 · updated_at timestamptz · deleted_at timestamptz null  [auditada]
```

`drizzle-kit generate --custom --name audit` → `0001_audit.sql`. **`--> statement-breakpoint` entre cada comando é obrigatório** (PGlite usa protocolo estendido).

```sql
CREATE FUNCTION yufin_audit() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE op uuid; pk text := coalesce(TG_ARGV[0], 'id'); b jsonb; a jsonb;
BEGIN
  op := nullif(current_setting('yufin.op_id', true), '')::uuid;
  IF op IS NULL THEN
    RAISE EXCEPTION 'mutação em % sem operação no contexto', TG_TABLE_NAME USING ERRCODE = 'YF001';
  END IF;
  IF TG_OP <> 'INSERT' THEN b := to_jsonb(OLD); END IF;
  IF TG_OP <> 'DELETE' THEN a := to_jsonb(NEW); END IF;
  IF TG_OP = 'UPDATE' AND a = b THEN RETURN NEW; END IF;
  INSERT INTO audit_log(op_id, table_name, row_id, action, before, after)
    VALUES (op, TG_TABLE_NAME, coalesce(a, b) ->> pk, lower(TG_OP), b, a);
  RETURN coalesce(NEW, OLD);
END $$;
--> statement-breakpoint
CREATE FUNCTION yufin_attach_audit(tbl regclass, pk text DEFAULT 'id') RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE format('CREATE TRIGGER audit_row AFTER INSERT OR UPDATE OR DELETE ON %s FOR EACH ROW EXECUTE FUNCTION yufin_audit(%L)', tbl, pk);
END $$;
--> statement-breakpoint
CREATE FUNCTION yufin_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION '% é append-only', TG_TABLE_NAME USING ERRCODE = 'YF002'; END $$;
--> statement-breakpoint
CREATE TRIGGER audit_log_append_only BEFORE UPDATE OR DELETE ON audit_log FOR EACH ROW EXECUTE FUNCTION yufin_append_only();
--> statement-breakpoint
SELECT yufin_attach_audit('settings', 'key');
```

- Convenção: toda tabela nova recebe `SELECT yufin_attach_audit('<tabela>');` na migration gerada. Event triggers **não** disparam no PGlite — não usar.
- Não usar recursos só do PG18 (ex.: `uuidv7()` nativo); ids via `uuid.v7()` na app.

```ts
export type Caller = { channel: 'web' | 'mcp' | 'cli' | 'system'; actor: string };
export interface OperationMeta { action: string; requestId?: string; undoOf?: string }
export async function withOperation<T>(db: Db, caller: Caller, meta: OperationMeta, fn: (tx: Tx, opId: string) => Promise<T>): Promise<{ result: T; operationId: string }>;
// db.transaction: insert operations → select set_config('yufin.op_id', $id, true) → fn(tx)
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;
```

### Caller interno (ADR 0008)

```ts
// apps/api/src/http/internal-caller.ts (não exportado para fora da api)
const internalCaller = new AsyncLocalStorage<Caller>();
export function createInternalApiClient(app: FastifyInstance, caller: Caller): ApiClient {
  return createApiClient(injectTransport((r) => internalCaller.run(caller, () => app.inject(r))));
}
// auth-gate (onRequest): caller = (internalCaller.getStore() && '_lightMyRequest' in req.raw) ? store : sessionCaller(req) /* 02 */ ?? null
// rota /api com config.auth !== 'public' e sem caller → 401
```
Única origem da store: `makeApiClient`, chamado só após o `verify` do Bearer. Fallback documentado: header com segredo aleatório por processo (32 bytes, só memória).

## A.7 MCP

```ts
export function createYufinMcp(deps: { api: ApiClient; version: string }): McpServer;
export function defineTool<I, O>(server, name, cfg: { title; description; inputSchema; outputSchema; annotations }, run: (args: I, api: ApiClient) => Promise<O>): void;
// → { structuredContent: o, content: [{ type: 'text', text: JSON.stringify(o) }] }; ApiError → isError com {code,message}
export function createMcpCredentialVerifier(sha256Hex: readonly string[]): (authorization: string | undefined) => AuthInfo | null;
// "Bearer <token>", token ≥43 chars base64url; sha256 + timingSafeEqual contra TODOS; AuthInfo { token:'[redacted]', clientId:'claude-code#<8 hex do hash>', scopes:['yufin:all'] }
export const yufinMcpPlugin: FastifyPluginAsync<{
  verify: ReturnType<typeof createMcpCredentialVerifier> | null;   // null → 503
  allowedHosts: string[]; allowedOrigins: string[]; version: string;
  makeApiClient: (auth: AuthInfo) => ApiClient;
}>;
```
```ts
const handler = createMcpHandler(({ authInfo }) => createYufinMcp({ api: opts.makeApiClient(authInfo!), version }), { legacy: 'stateless' });
const node = toNodeHandler(handler);
app.route({ method: ['GET','POST','DELETE'], url: '/mcp', config: { auth: 'mcp' },
  onRequest: [hostHeaderValidation(allowedHosts), originValidation(allowedOrigins)],
  preHandler: bearer,   // 401 + WWW-Authenticate: Bearer realm="yufin"; query string ignorada
  handler: async (req, reply) => { reply.hijack(); (req.raw as any).auth = req.mcpAuth; await node(req.raw, reply.raw, req.body); } });
```
- `get_status`: `inputSchema z.object({})`, `outputSchema StatusSchema`, `annotations { readOnlyHint: true, idempotentHint: true }`, executa `api.call(endpoints.status, {})`.
- Na API: `makeApiClient = (auth) => createInternalApiClient(app, { channel: 'mcp', actor: auth.clientId })`.
- `pnpm mcp:token` imprime `YUFIN_TOKEN=…` e `MCP_TOKEN_SHA256=…` uma única vez.

## A.8 Web e dev

- `pnpm dev` = `turbo run dev --filter=@yufin/api --filter=@yufin/web`. API: `node --env-file-if-exists=../../.env --watch src/main.ts` em 127.0.0.1:3000. Vite: `server.host: true`, 5173 `strictPort`, proxy só `/api` → 127.0.0.1:3000. Claude Code → 3000 direto.
- `pnpm serve` = build web + `HOST=0.0.0.0` API servindo `WEB_DIST`.
- TanStack Router code-based (sem gerador). Tailwind 4 + dark mode básico. `vite-plugin-pwa` só manifest + `navigateFallbackDenylist: [/^\/api/, /^\/mcp/]` (SW não registra em http na LAN — esperado).

## A.9 turbo.json

- `typecheck`: `dependsOn ["^typecheck"]`, cache on (pacotes-fonte: mudar domain invalida api).
- `test`: `cache: false`. `test:e2e`: `dependsOn ["build"]`, `cache: false`. `build`: `outputs ["dist/**"]`. `dev`: `persistent`, `cache: false`.

## A.10 ADRs (resumo para T4)

- 0001 Monorepo pnpm+Turborepo; pacotes como fonte TS; catalog. Descartado: build por pacote, Nx, polyrepo.
- 0002 Serviço único Railway (/api, /mcp, SPA; mesma origem; Postgres privado). Descartado: 3 serviços.
- 0003 `defineEndpoint` + `createApiClient` (fetch/inject) + `registerEndpoint`; erro único. Descartado: oRPC, ts-rest, codegen OpenAPI.
- 0004 MCP SDK v2 stateless in-process (`createMcpHandler` + `toNodeHandler`, tools via inject). Descartado: processo separado, acesso direto ao banco.
- 0005 Postgres + Drizzle 0.45 core + migrator programático; PGlite dev/teste; statement-breakpoint; nada PG18-only. Descartado: Prisma, Kysely, Docker no dev.
- 0006 Auditoria por trigger (`operations`/`audit_log`, `yufin.op_id`, `withOperation`, attach explícito, append-only, soft delete + version, undo na 03). Descartado: auditoria na app, event triggers, CDC.
- 0007 Cents (safe int brand; bigint mode number), CivilDate (string brand; `date` mode string; hoje em SP), UUIDv7 na app, sinal + = entra. Descartado: numeric/float, Date/timestamptz, uuid v4/serial, uuidv7() PG18.
- 0008 Auth single user: Bearer hash SHA-256 (até 2), timing-safe, `verifyMcpCredential`; `/api` deny-by-default; caller interno via ALS; web senha+TOTP+sessão na 02. Descartado: header interno, JWT, OAuth agora.
- 0009 Toolchain: Node 24 type stripping; TS 7.0 só typecheck; Biome 2; Vitest 5 + fast-check; Playwright; catalog + minimumReleaseAge. Fallback: TS 6.0.3 + ESLint. Descartado: tsx em runtime. TS 7 não tem tsserver → LSP usa TS 6.0.3 global.
