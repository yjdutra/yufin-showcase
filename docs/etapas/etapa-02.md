# Etapa 02 — No ar no Railway + acesso

Status: **concluída** (2026-10-01) · Início: 2026-09-30 · Ref git de início: dcc9870 · Plano aprovado pelo Yuri em 2026-09-30

> **Revisão de escopo (2026-09-30, durante a T11):** segurança mínima suficiente para um app de uso individual; simplificar o que estava travando a entrega.
> - Login web **só com senha**: TOTP, anti-replay e disjuntor/lockdown de 24 h foram removidos (ADR 0010, seção de revisão).
> - Segredos de produção configurados por **um comando** (`pnpm prod:setup`), que grava no Railway e registra o MCP `yufin` no Claude Code com o token no header. Chaveiro/`headersHelper` dispensados.
> - T12 (sondas ao vivo) reduzida a um smoke test (health, 401 sem credencial, login). Rotação da senha do `postgres` exposta na transcrição: backlog (banco sem acesso público).
> - Onde o texto abaixo citar TOTP, chaveiro ou sondas completas, vale esta revisão.

## Contexto

A Etapa 01 entregou o esqueleto rodando em dev. A Etapa 02 coloca o YuFin **na internet**, no projeto Railway `yu-fin` (hoje vazio), com o deploy automático a partir do repo privado `yjdutra/YuFin`. Ela também fecha as dívidas de segurança da 01, porque a partir daqui o app fica exposto publicamente.

**Critério de pronto**
- **Login no celular.** Na URL pública, você entra com senha + código do app autenticador, vê a home com `canal: web`, `env: production` e o commit atual, e o botão "Sair" funciona.
- **MCP de produção.** O `yufin` responde no Claude Code (`get_status` → `driver=pg`, `env=production`, `channel=mcp`).
- **Backup.** Um `pg_dump` de produção é restaurado com sucesso num Postgres descartável.
- **Segurança.** As sondas ao vivo passam: cabeçalhos, 401 sem credencial, 429 no login, banco sem acesso público e papel do app sem poder de TRUNCATE/ALTER.
- **CI.** Fica verde no GitHub, e o Railway só faz deploy depois disso ("Wait for CI").

Desenho: agentes `arquiteto`, `devops` e `ui-ux` (2026-09-30). Na execução, o desenho completo vai para `docs/etapas/etapa-02.md`.

## Decisões

| Tema | Decisão |
|---|---|
| Acesso ao MCP *(Yuri)* | Duas entradas. **`yufin` = produção**, no escopo do *usuário* (`~/.claude.json`): o token de prod fica fora do repo e dos arquivos que os agentes leem. **`yufin-dev` = local**, no `.mcp.json` do projeto, com `${YUFIN_DEV_TOKEN}`. Os agentes de desenvolvimento usam só o dev. Senha, TOTP e token MCP de prod são separados dos de dev |
| Backup *(Yuri: plano Hobby)* | Ativa o que o painel do Hobby permitir (backups de volume). O backup **garantido** é um `pg_dump` pela CLI (túnel `railway connect`), restaurado num Postgres descartável via Docker local e registrado no `deploy.md`. Backup off-site automático fica na Etapa 12 |
| Sessão *(Yuri)* | 30 dias absolutos ou 7 dias sem uso. Revogável. Trocar a senha ou o TOTP derruba todas as sessões |
| Ordem *(Yuri)* | **QA + cybersecurity antes do primeiro deploy público.** Depois do deploy: sondas ao vivo, curador, commit final |
| Login | Uma tela, um envio: senha + código de 6 dígitos juntos e erro genérico (não diz qual errou). Compatível com gerenciador de senhas (`current-password`, `one-time-code`, campo `username` oculto) |
| Hash / TOTP | argon2id **nativo do Node** (`crypto.argon2`, formato PHC; fallback `@node-rs/argon2`). `otpauth` 9.5.2 com SHA1, 6 dígitos e 30 s. Anti-replay por `totp_step` único |
| Sessão (técnico) | Tabela `auth_sessions` (token guardado só como sha256). Cookie `__Host-yufin_session` em prod (`Secure; HttpOnly; SameSite=Strict`) e `yufin_session` em dev (http na LAN) |
| CSRF | SameSite=Strict + `Origin` obrigatório e igual a `PUBLIC_ORIGIN` nas mutações + corpo JSON obrigatório. O proxy do Vite passa a usar `changeOrigin: false` |
| Força bruta | `@fastify/rate-limit` (10/min por IP no login) + bloqueio progressivo por IP (a partir de 5 falhas; teto de 15 min) + disjuntor global (50 falhas/h → 15 min) + limite de argon2 simultâneos. Fica em memória, então reiniciar o serviço destrava |
| MCP | Tool nova `revoke_web_sessions` (celular perdido → o Claude derruba as sessões web). O MCP não faz login |
| Endurecimento | `@fastify/helmet` (CSP estrita `default-src 'self'`; HSTS e upgrade só em prod), `trustProxy` = 1 hop (Railway), `PUBLIC_ORIGIN` só origem https, `NODE_ENV=production` fixo na imagem, `Cache-Control: no-store` em `/api` |
| Papéis do Postgres | O app conecta como **`yufin_app`** (não é superusuário nem dono das tabelas, sem TRUNCATE nem TRIGGER). As migrations rodam como `postgres` no preDeploy (`MIGRATION_DATABASE_URL`), via `ensureAppRole` idempotente. Na subida, o app falha se o papel tiver privilégio demais ou se faltar migration. Isso fecha o resíduo do A3 |
| Imagem | Dockerfile multi-stage `node:24.21.0-bookworm-slim` (fixada por digest), copiando o monorepo com os symlinks do pnpm (sem `pnpm deploy` e sem bundle), usuário `node`, `.dockerignore` restritivo. `railway.json`: Dockerfile, preDeploy `node apps/api/src/db/migrate.ts`, healthcheck `/api/health`, `watchPatterns` (docs não disparam deploy) |
| CI | `.github/workflows/ci.yml`: Node 24, `pnpm install --frozen-lockfile`, `pnpm check`, gitleaks (Actions fixadas por SHA) |
| UI | Tokens mínimos já nesta etapa, no padrão de nomes do shadcn: paleta com significado financeiro (despesa sem vermelho, juros em magenta, acento índigo diferente do roxo Nubank), claro e escuro, IBM Plex Sans **servida pelo próprio app** (CSP). Guard de rotas no TanStack Router, sem flash de conteúdo protegido. Menu de conta com "Sair" |
| Domínio / região | `*.up.railway.app` agora; domínio próprio depois. Região US East (menor latência para o Brasil) |
| Fora da etapa | `railway setup agent` (MCP do Railway contornaria os denys de CLI). Migração do `railway.json` para IaC `.railway/` (prazo do Railway: dez/2026) vira pendência registrada |

## Tarefas (ondas)

| # | Onda | Agente | Entrega | Dep. |
|---|---|---|---|---|
| T1 | 0 | devops | Instala todas as dependências novas de uma vez (`@fastify/cookie`, `helmet`, `rate-limit`, `otpauth`, `uqr`, fonte `@fontsource-variable/ibm-plex-sans`), scripts `auth:setup` e `secrets-scan` no `check`, `.gitleaks.toml` | — |
| T2 | 1 | arquiteto | ADR 0010 (auth web), ADR 0011 (produção no Railway, papéis, backup); uma linha nos ADRs 0006 e 0008; visão geral | — |
| T3 | 1 | backend | Contratos `auth.*` (login, logout, session, revokeSessions) + códigos de erro | T1 |
| T4 | 1 | devops | `Dockerfile`, `.dockerignore`, `railway.json`, `ci.yml`, rascunho de `docs/operacao/deploy.md` | T1 |
| T5 | 1 | ui-ux | `docs/ux/design-system.md` (tokens mínimos), `docs/ux/telas/login.md`, `docs/ux/telas/shell.md` | — |
| T6 | 2 | backend | Config nova, migration `0003_auth_sessions`, `src/auth/*` (password, totp, throttle, sessions, cookie, csrf), rotas de auth, `sessionCaller`, helmet/trustProxy/no-store, `scripts/auth-setup.ts` (exige TTY), `env.example` | T3 |
| T7 | 2 | frontend | Tokens em `styles.css`/`index.html`, fonte local + `assetsInlineLimit`, `/login`, layout protegido com guard, header + menu "Sair", tratamento de 401, `changeOrigin:false` | T3, T5 |
| T8 | 2 | mcp | `revoke_web_sessions` | T3 |
| T9 | 3 | backend | `db/app-role.ts` (`ensureAppRole`, `assertLeastPrivilege`), `migrate.ts` com `MIGRATION_DATABASE_URL`, verificações de produção no `main.ts` | T6 |
| T10 | 3 | devops | `deploy.md` final, `dev-local.md` (`auth:setup` de dev, `yufin-dev`), `.mcp.json` → `yufin-dev`; `docker build` + `run` local com Postgres descartável | T4, T6, T9 |
| G1 | 4 | **qa + cybersecurity** (paralelos) | Gates **antes** do deploy (testes abaixo; revisão do diff) e correções pelos donos | T6–T10 |
| T11 | 5 | orquestrador + devops (CLI, com aprovação) + **Yuri** | Provisionamento e primeiro deploy (próxima seção) | G1 |
| T12 | 6 | cybersecurity | Sondas ao vivo, não destrutivas, na URL pública | T11 |
| T13 | 6 | devops + Yuri | Drill de backup: `pg_dump` → restore em Postgres descartável → registro | T11 |
| — | 7 | curador → commit | Memórias e commit final | T12, T13 |

O orquestrador também ajusta o `settings.local.json`: `YUFIN_TOKEN` passa a se chamar `YUFIN_DEV_TOKEN`.

## O que você vai fazer (eu te guio na hora, clique a clique)

Eu commito; **você faz o push** pelo botão **Sync Changes** do VS Code, porque o `git push` é bloqueado para os agentes.

**No seu terminal** (os segredos nunca passam por mim):
1. `pnpm auth:setup --label "YuFin (prod)"`: você cria a senha, escaneia o QR no app autenticador e o comando imprime `WEB_PASSWORD_HASH` e `WEB_TOTP_SECRET`.
2. `pnpm mcp:token`: gera o token MCP de produção. O hash vai para o Railway; o token vai no comando `claude mcp add --scope user …`, que eu te passo pronto.
3. `openssl rand -hex 32`: gera o `APP_DB_PASSWORD`.

**No painel do Railway:**
1. Colar os 4 segredos em serviço **yufin** → aba **Variables** → **New Variable**.
2. Se o agente não conseguir ligar o repo pela CLI: autorizar o GitHub App do Railway **só** no repo `YuFin`.
3. Serviço yufin → **Settings**: ligar **Wait for CI** e conferir a região.
4. Postgres → aba **Backups**: ligar o agendamento, se o Hobby oferecer.
5. Recomendado: 2FA nas contas do GitHub e do Railway.

**O que o agente faz pela CLI** (cada comando com sua aprovação):
1. Criar o Postgres.
2. Conferir e remover o TCP proxy.
3. Criar o serviço `yufin`.
4. Variáveis sem segredo (`PUBLIC_ORIGIN`, `TRUST_PROXY_HOPS=1`, `DATABASE_URL` e `MIGRATION_DATABASE_URL` por referência, `LOG_LEVEL`).
5. Gerar o domínio e ligar o repo.

## Testes do gate G1 (antes do deploy)

- **Unitários:**
  - formato PHC (ida e volta, entrada malformada);
  - TOTP pelo vetor da RFC 6238, janela ±1;
  - throttle com relógio falso;
  - política de sessão (30 d, 7 d, fingerprint);
  - config de produção (`PUBLIC_ORIGIN`, obrigatórias, guarda `RAILWAY_*`).
- **API (PGlite):**
  - login ok com os atributos do cookie (prod × dev);
  - `/api/status` com cookie devolve `web`;
  - senha errada e TOTP errado devolvem respostas idênticas;
  - replay do código dá 401; 11ª tentativa dá 429 com `Retry-After`;
  - logout revoga; expiração de 7 d e 30 d; rotação de credencial invalida;
  - CSRF: Origin ausente ou errado dá 403, `text/plain` dá 415;
  - deny-by-default cobre as rotas novas;
  - **log sem token, cookie, senha ou código**;
  - cabeçalhos do helmet; `trustProxy` com XFF forjado.
- **MCP:** `revoke_web_sessions` listada e funcionando (canal `mcp`).
- **Web e2e (390×844, CSP real):** login com o TOTP gerado no teste → home `web` → logout; sem erro de console nem de CSP; redirect que não seja caminho interno vai para `/`.
- **Imagem:** `docker build` + `run` local contra Postgres descartável: subida ok, `/api/health` 200, `yufin_app` sem privilégios extras.

**Pontos de atenção do cybersecurity:**
- segredos nunca em transcrição (`auth:setup` exige TTY);
- CSRF e Origin; rate limit, throttle e disjuntor (DoS aceito: reiniciar destrava);
- papel `yufin_app` e o resíduo da credencial de superusuário no ambiente do container (ADR 0011);
- CSP; `trustProxy`; `.dockerignore`; Actions por SHA;
- `DrizzleQueryError` não loga segredo.

## Verificação ponta a ponta (T11–T13)

1. CI verde no GitHub → deploy no Railway (preDeploy aplica migrations e `ensureAppRole`; healthcheck ok).
2. Celular: URL pública → `/login` → senha + código → home (`web`, `production`, commit) → Sair → reusar o mesmo código falha.
3. `claude mcp list` mostra `yufin` (prod) e `yufin-dev`; `get_status` em prod → `pg`, `production`, `mcp`.
4. Sondas ao vivo:
   - `curl -sI` traz CSP, HSTS e `frame-ancestors`;
   - `/api/status` dá 401; `/mcp` sem token dá 401;
   - 11 logins com XFF forjado dão 429;
   - `tcp-proxy list` vazio;
   - como `yufin_app`: TRUNCATE e DISABLE TRIGGER são negados.
5. Drill de backup: `pg_dump` pelo túnel → `pg_restore` em `postgres:<major>` local → contagens, triggers e migrations conferidas → registro no `deploy.md`.
6. `/fechar-etapa 02` (curador + commit).

## Riscos

| Risco | Mitigação |
|---|---|
| `crypto.argon2` ainda não é estável no Node | Fallback `@node-rs/argon2`, mesmo formato |
| Layout do pnpm dentro da imagem | `docker build` local na T10 |
| preDeploy: exec × shell e referências `${{}}` | Comando único, conferido no primeiro deploy |
| XFF do Railway mudar | Sonda na T12 |
| Backups de volume indisponíveis no Hobby | `pg_dump` testado é o backup garantido |
| CSP estrita × Radix/shadcn na 03 | Reavaliar na 03 |
| Perder o celular ou o TOTP | Rodar `auth:setup` de novo + trocar variáveis; as sessões caem pelo fingerprint; `revoke_web_sessions` via MCP |


---

# Anexo A — Detalhamento técnico (arquiteto, devops, ui-ux — 2026-09-30)

Referência para os executores. Divergências → ADR 0010/0011 ou pergunta ao orquestrador. **[verificar]** = confirmar no primeiro uso.

## A.1 Autenticação (backend)

**Libs (npm view 2026-09-30):** `@fastify/cookie@11.1.2`, `@fastify/helmet@13.1.1`, `@fastify/rate-limit@11.2.0`, `otpauth@9.5.2`, `uqr@0.1.3` (devDep, QR no terminal). argon2: `crypto.argon2` nativo (Node ≥24.7); fallback `@node-rs/argon2@2.2.1` (mesmo PHC).

**Config nova (`loadConfig`):** `WEB_PASSWORD_HASH` (PHC estrito `$argon2id$v=19$m=…,t=…,p=…$salt$hash`, m ≥ 19456, t ≥ 2; gerado com m=65536,t=3,p=1), `WEB_TOTP_SECRET` (base32 ≥ 32 chars), `TRUST_PROXY_HOPS` (0–3, default 0), `MIGRATION_DATABASE_URL`, `APP_DB_PASSWORD` (hex 64) — os dois últimos só para o CLI de migrate. **Obrigatórias em production:** `PUBLIC_ORIGIN` (https, `new URL(v).origin === v`, sem userinfo/caminho), `WEB_PASSWORD_HASH`, `WEB_TOTP_SECRET`, `TRUST_PROXY_HOPS`. Guarda: variável `RAILWAY_ENVIRONMENT_ID` [verificar nome] presente e `NODE_ENV !== 'production'` → boot falha.

**Tabela `auth_sessions`** (migration `0003_auth_sessions`, **sem** `yufin_attach_audit` — exceção registrada no ADR 0010; teste de catálogo com `UNAUDITED_TABLES = ['auth_sessions']`): `id uuid pk (v7)` · `token_hash text not null unique` · `credential_fp text not null` (sha256(hash senha + "\n" + segredo TOTP), 16 hex) · `totp_step bigint not null unique` · `created_at`, `last_seen_at`, `expires_at timestamptz not null` · `revoked_at timestamptz null` · `revoked_reason text check in ('logout','revoke_all','revoke_others')` · `revoked_by text` (canal) · `user_agent text` (≤200) · `ip text`.

**Política de sessão (função pura `isSessionValid(row, now, fp)`):** 30 d absoluto (`expires_at`), 7 d de inatividade (`last_seen_at`), fp igual ao atual, não revogada. `touch` de `last_seen_at` no máximo a cada 5 min.

**Contratos (`packages/contracts/src/endpoints/auth.ts`):**
```ts
SessionInfoSchema = z.object({ id: IdSchema, createdAt: z.iso.datetime({offset:true}), expiresAt: …, idleExpiresAt: … })
LoginBodySchema   = z.object({ password: z.string().min(1).max(256), totp: z.string().regex(/^\d{6}$/) })
SessionStateSchema = z.discriminatedUnion('authenticated', [
  z.object({ authenticated: z.literal(false) }),
  z.object({ authenticated: z.literal(true), session: SessionInfoSchema }) ])
auth.login          POST /api/auth/login           public        body LoginBody → SessionInfo
auth.logout         POST /api/auth/logout          authenticated (só canal web) → 204 (idempotente)
auth.session        GET  /api/auth/session         public        → SessionState  (200 sempre)
auth.revokeSessions POST /api/auth/sessions/revoke authenticated body {scope: 'all'|'others'} → {revoked: int}  ('others' com caller mcp → 400)
AuthErrorCode = INVALID_CREDENTIALS | TOO_MANY_ATTEMPTS (429 + Retry-After + details.retryAfterSeconds) | AUTH_NOT_CONFIGURED (503) | ORIGIN_REJECTED (403) | UNAUTHENTICATED (401 das rotas protegidas)
```
`registerEndpoint`: contexto ganha `reply` (cookie) e 4º parâmetro opcional `{ config?: { rateLimit } }`.

**Fluxo do login:** CSRF → rate limit → throttle (bloqueado → 429) → sem `webAuth` → 503 → semáforo argon2 (2 simultâneos, fila 4, excedente → 429) → `verifyPassword` **e** `matchTotpStep(code, now, ±1)` sempre os dois → transação: `step > max(totp_step)` + insert (violação UNIQUE = replay → 401) → sucesso: zera throttle, cookie, `SessionInfo` / falha: `throttle.fail(ip)`, `401 INVALID_CREDENTIALS` com corpo idêntico, log `warn {ip, reason}` sem segredo. Todas as respostas `/api/*`: `Cache-Control: no-store`.

**Throttle (`LoginThrottle`, memória, relógio injetável):** por IP, a partir de 5 falhas seguidas bloqueio 60 s × 2^(falhas−5), **teto 15 min** (decisão do orquestrador, mitigando DoS de usuário único); sucesso zera. Disjuntor global: > 50 falhas/h → login fechado 15 min (log error). Rate limit: `/api/auth/login` 10/min por IP; demais `/api/auth/*` 30/min; erro no formato único.

**Cookie:** prod `__Host-yufin_session; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=2592000`; dev (http/LAN) `yufin_session` sem `Secure`. Token: 32 bytes base64url; banco guarda sha256.

**CSRF:** (1) SameSite=Strict; (2) POST/PUT/PATCH/DELETE vindos da rede (não inject): `Origin` obrigatório e == `PUBLIC_ORIGIN`; sem `PUBLIC_ORIGIN` (dev) `new URL(Origin).host === Host`; (3) com corpo, `Content-Type: application/json` senão 415. Vale para o login. Vite: proxy `/api` com `changeOrigin: false`.

**`sessionCaller` (auth-gate):** assíncrono; só para rotas cujo padrão começa com `/api` e sem caller interno. cookie → formato → sha256 → `SELECT … WHERE token_hash=$1 AND revoked_at IS NULL` → `isSessionValid` → `{ channel:'web', actor:'web#<sessionId>' }` + `req.session`. Sessão inválida no `GET /api/auth/session` apaga o cookie.

**`pnpm auth:setup`** (`apps/api/scripts/auth-setup.ts`): exige TTY (recusa rodar sem); pede senha 2× sem eco (≥16 chars); gera segredo TOTP, `--label "YuFin (prod)"|"(dev)"`, mostra QR (uqr) + URI otpauth; pede um código para confirmar; imprime **uma vez** `WEB_PASSWORD_HASH='…'` (aspas simples por causa do `$`) e `WEB_TOTP_SECRET=…` + instrução de onde colar.

## A.2 Endurecimento (backend)

- **helmet** `contentSecurityPolicy.useDefaults:false`: `default-src 'self'`; `script-src 'self'`; `script-src-attr 'none'`; `style-src 'self'`; `img-src 'self' data:`; `font-src 'self'`; `connect-src 'self'`; `manifest-src 'self'`; `worker-src 'self'`; `object-src 'none'`; `base-uri 'self'`; `form-action 'self'`; `frame-ancestors 'none'`; `upgrade-insecure-requests` e HSTS (`max-age=31536000; includeSubDomains`) **só em prod**; `Referrer-Policy: no-referrer`; COOP/CORP `same-origin`. O dist atual não tem script/style inline.
- **trustProxy:** função `trustProxyFor(hops)` = `(addr, hop) => hop < hops` (prod = 1). **Não** usar `trustProxy: <número>`: no Fastify 5.12.5 número significa "não confiar em nenhum proxy" e `req.ip` viraria sempre o IP do edge (achado da T6). O edge do Railway acrescenta o IP real ao fim do XFF e reescreve `X-Real-IP`.
- **Papéis** (`apps/api/src/db/app-role.ts`, chamado no CLI `migrate.ts` após migrations, só driver `pg` e com `APP_DB_PASSWORD`, conectando via `MIGRATION_DATABASE_URL`): idempotente — `CREATE ROLE yufin_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS` (em `DO … IF NOT EXISTS`); `ALTER ROLE … PASSWORD` só se o login com a senha atual falhar (senha validada como hex antes de entrar no SQL); `GRANT CONNECT` no banco; `REVOKE CREATE ON SCHEMA public FROM PUBLIC`; `GRANT USAGE ON SCHEMA public`; `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public` + `USAGE, SELECT ON ALL SEQUENCES`; `ALTER DEFAULT PRIVILEGES` idem; `GRANT USAGE ON SCHEMA drizzle` + `SELECT ON drizzle.__drizzle_migrations`; `REVOKE EXECUTE ON FUNCTION yufin_attach_audit FROM PUBLIC`. Triggers já barram DELETE/UPDATE onde importa.
- **Asserção no boot** (prod + pg): falha se o papel atual for `rolsuper`/`rolbypassrls`/`rolcreaterole`, dono de tabela em `public`, ou tiver TRUNCATE em `audit_log`; falha se `migrationsApplied` < `_journal`; `select 1`; apaga `MIGRATION_DATABASE_URL` e `APP_DB_PASSWORD` de `process.env`.
- **Variáveis Railway:** `DATABASE_URL=postgresql://yufin_app:${{APP_DB_PASSWORD}}@${{Postgres.RAILWAY_PRIVATE_DOMAIN}}:5432/${{Postgres.PGDATABASE}}`; `MIGRATION_DATABASE_URL=${{Postgres.DATABASE_URL}}` [verificar nomes no serviço criado]. Resíduo aceito (ADR 0011): a credencial do dono fica no ambiente do container (preDeploy compartilha variáveis) — protege contra abuso SQL, não contra RCE.

## A.3 Imagem e Railway (devops)

**Dockerfile** (base `node:24.21.0-bookworm-slim@sha256:<digest>`, `corepack enable`, pnpm 12.8.1 via `packageManager`):
- `deps-prod`: manifests (raiz, `pnpm-workspace.yaml`, `pnpm-lock.yaml`, `package.json` de cada pacote/app) → `pnpm install --frozen-lockfile --prod --filter @yufin/api...`.
- `web-build`: `COPY . .` → `pnpm install --frozen-lockfile --filter @yufin/web...` → `pnpm --filter @yufin/web build`.
- `runtime`: `ENV NODE_ENV=production HOST=0.0.0.0 WEB_DIST=apps/web/dist`; copia `node_modules` da raiz e dos pacotes **preservando symlinks** (`@yufin/*` → `/app/packages/*`, fora de `node_modules`, type stripping ok), `apps/api/{package.json,src,drizzle}`, `packages/*/{package.json,src}`, `apps/web/dist`; `USER node`; `CMD ["node","apps/api/src/main.ts"]`. Sem `pnpm deploy`, sem bundle, sem cache mount (exige service id; depois). Validar com `docker run … ls -l apps/api/node_modules/@yufin` e boot. Imagem estimada ~400–450 MB.
- **`.dockerignore`:** `.git`, `.github`, `.claude`, `.turbo`, `.data`, `amostras`, `docs`, `**/node_modules`, `**/dist`, `coverage`, `playwright-report`, `test-results`, `.env`, `.env.*`, `*.log`, `.mcp.json`, `CLAUDE.md`, `AGENTS.md`, `scripts`, `**/test`, `**/*.test.ts`, `**/e2e`. **Não** excluir lockfile, `pnpm-workspace.yaml`, `apps/api/drizzle/**`, `**/package.json`.

**`railway.json`** (config-as-code JSON; migração para `.railway/` IaC até dez/2026 = pendência):
```json
{ "$schema": "https://railway.com/railway.schema.json",
  "build": { "builder": "DOCKERFILE", "dockerfilePath": "Dockerfile",
    "watchPatterns": ["apps/**","packages/**","Dockerfile","railway.json","pnpm-lock.yaml","pnpm-workspace.yaml","package.json",".dockerignore"] },
  "deploy": { "preDeployCommand": ["node apps/api/src/db/migrate.ts"], "healthcheckPath": "/api/health",
    "healthcheckTimeout": 120, "restartPolicyType": "ON_FAILURE", "restartPolicyMaxRetries": 5 } }
```
Healthcheck chega com `Host: healthcheck.railway.app` — `/api/health` nunca pode exigir Host. preDeploy: comando único sem `&&` [verificar exec × shell].

**CLI (5.63.1)** — com aprovação do Yuri em cada comando: `railway add --database postgres --json`; `railway tcp-proxy list --service Postgres --json` / `railway tcp-proxy delete <id> --yes`; `railway add --service yufin` (sem repo, para não disparar build sem variáveis); `railway variable set K=V --service yufin --skip-deploys` (segredos: só o Yuri, painel ou `--stdin` no terminal dele; **nunca** `--json`/`--kv` em listagens); `railway domain --service yufin --port 3000`; `railway service source connect --repo yjdutra/YuFin --branch main --service yufin` (se falhar: GitHub App pelo painel) [verificar se dispara deploy]; `railway usage limit set --soft … --hard …` (recomendado). Negados no settings: `railway up/down/delete`, `git push`. Não rodar `railway setup agent`.

**CI** (`.github/workflows/ci.yml`): `on: push (main)` + `pull_request`; `permissions: contents: read`; `concurrency`; ubuntu-24.04; checkout (fetch-depth 0) → `corepack enable` → setup-node (`.nvmrc`, cache pnpm) → `pnpm install --frozen-lockfile` → `pnpm check` → gitleaks. Actions fixadas por SHA [verificar versões: checkout v6, setup-node v7, gitleaks-action v3 ou binário 8.30.1 com checksum]. `.gitleaks.toml` com allowlist de `env.example`/placeholders. Railway "Wait for CI" ligado.

**Backup (Hobby):** ativar backups de volume se a aba existir. Garantido = drill: `railway connect postgres --tunnel-only` (Yuri, terminal) → `pg_dump --format=custom --no-owner` (via container `postgres:<major>` se não houver cliente local) → `docker run postgres:<major>` descartável → `pg_restore --no-owner --exit-on-error` → conferir contagens, `drizzle.__drizzle_migrations`, triggers (`audit_log_append_only` bloqueia UPDATE) → registrar data/tamanho/tempos/versão no `deploy.md`. Dumps fora do git (`~/backups/yufin/`), cifrados se saírem da máquina.

**`docs/operacao/deploy.md`:** topologia; pré-requisitos; tabela de variáveis (nome, origem, obrigatória, quem lê; nunca valores); primeiro deploy (painel × CLI); fluxo normal (push → CI → Wait for CI → build → preDeploy → healthcheck); migrations (expand/contract, dump antes de destrutiva, preDeploy falhou); rollback (redeploy anterior; migration não volta); backup/restore + registro de drills; rotação de segredos (token MCP com 2 hashes, senha do banco, senha web/TOTP — sessões caem pelo fp); MCP remoto; troubleshooting (401/403/503, healthcheck, preDeploy, Host/Origin, trustProxy); custos (Hobby ~US$ 5–10/mês estimado).

**MCP:** `.mcp.json` do projeto passa a ter só `yufin-dev` (`${YUFIN_URL:-http://127.0.0.1:3000}/mcp`, `Bearer ${YUFIN_DEV_TOKEN}`). Produção: Yuri roda `claude mcp add --scope user --transport http yufin https://<domínio>/mcp --header "Authorization: Bearer <token-prod>"` (token só em `~/.claude.json`).

## A.4 Web (ui-ux → frontend)

**Login (uma tela):** campo `username` oculto (`autocomplete="username"`, `tabindex=-1`, fora da tela, não enviado); senha (`type=password`, `current-password`, `enterkeyhint=next`, `autocapitalize=off`, `spellcheck=false`, botão 48×48 mostrar/ocultar com `aria-pressed`, autofocus); código num **único** input (`one-time-code`, `inputmode=numeric`, `enterkeyhint=go`, remove não-dígitos ao digitar/colar, sem `maxlength` no cru, exibe `123 456`, tabular). Auto-envio só quando o código chega completo de uma vez (colar/autofill) e a senha está preenchida. `<form method="post" action="/api/auth/login" noValidate>` + fetch. Inputs ≥16px. Tela pública não mostra o nome do dono.

**Estados e textos:** validação local ("Digite a senha." / "Digite os 6 dígitos do código."); enviando (readOnly, `aria-busy`, "Entrando…"); 401 (`role=alert`, mantém senha, limpa código, foca código: "Senha ou código incorretos. Confira a senha e use um código novo."); 429 (âmbar, contagem por `retryAfterSeconds`, botão disabled, anuncia só início/fim: "Muitas tentativas. Tente de novo em 4 min 32 s." → "Pode tentar de novo."); rede/5xx ("Sem conexão com o YuFin…" / "O YuFin não respondeu…"); `?motivo=expirada` ("Sua sessão terminou. Entre de novo para continuar."); `?motivo=saiu` ("Você saiu do YuFin."); já autenticado em `/login` → redirect; sucesso → `navigate(replace)`.

**Wireframe 390×844:** form alinhado ao topo (base do botão Entrar ≤ y=500, folga para o teclado): marca [Y] YuFin → h1 "Entrar" + "Senha e código do app autenticador." → Senha (48px + olho) → "Código de 6 dígitos" (48px) + ajuda "Do app autenticador. Ao colar, a entrada é automática." → aviso (quando houver) → botão "Entrar" 48px largura total. Desktop: coluna 380px centralizada, topo ~18vh, sem card/ilustração. Header autenticado 56px: [Y] YuFin + botão conta 44×44 (`aria-label="Menu da conta"`, `aria-expanded`, `aria-haspopup`) → popover nativo: "Sessão até dd/mm" (muted) + "Sair" (48px, sem confirmação, Esc fecha e devolve foco).

**Tokens mínimos** (nomes shadcn em `:root`, escuro em `@media (prefers-color-scheme: dark)`, `@theme inline`; doc em `docs/ux/design-system.md`):

| Token | Claro | Escuro |
|---|---|---|
| background | #F5F6F8 | #0E1217 |
| card/popover | #FFFFFF | #161B22 |
| foreground (texto e despesa) | #141A22 | #E6EAF0 |
| muted-foreground | #586271 | #98A2B0 |
| muted | #ECEFF3 | #1E242C |
| border | #DCE0E6 | #29303A |
| input (borda de campo, ≥3:1) | #788291 | #6B7584 |
| primary / -foreground | #5B3FD1 / #FFF | #A18CF7 / #16102E |
| ring | #5B3FD1 | #A78BFA |
| income | #0B7A47 | #45D08F |
| warning / -soft | #8F5300 / #FFF3D6 | #F2B544 / #2B2210 |
| danger=destructive / -soft | #B42318 / #FDECEA | #FF7B70 / #2E1614 |
| interest / -soft | #A8155F / #FBE7F1 | #F06DAE / #2C1422 |

Despesa sem vermelho (texto + "−" U+2212); vermelho só erro/estourado; juros magenta com rótulo/ícone "%". Fonte IBM Plex Sans variável via Fontsource (`@fontsource-variable/ibm-plex-sans`, latin + latin-ext, `swap`), fallback `system-ui…`; `build.assetsInlineLimit` não pode embutir `.woff2` (CSP). Escala 13/14/15/16/18/22/28/36; pesos 400/500/600; `tabular-nums` em dinheiro/código. `--radius: 10px` (sm 6, lg 16, xl 24); sem sombras exceto popover/sheet; foco global `:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px }`. `index.html`: body com tokens, `theme-color` #F5F6F8/#0E1217, viewport `interactive-widget=resizes-content`; manifest `theme_color`/`background_color` #0E1217; remover classes cruas `neutral-/red-/emerald-/violet-`.

**Guard (TanStack Router):** `createRootRouteWithContext<{ queryClient }>()`; layout sem caminho `_app` (header + Outlet) com as rotas protegidas; `/login` fora. `_app.beforeLoad`: `ensureQueryData(sessionQuery)` (staleTime ~5 min, refetchOnWindowFocus); `!authenticated` → `redirect({ to:'/login', search:{ redirect: location.href } })`. `/login.beforeLoad` inverso. `redirect` sanitizado (começa com `/`, não `//` nem `/\`, não `/login`; senão `/`). `pendingComponent` só com a marca (pendingMs/MinMs ~300). Erro de rede/5xx no session → tela de erro com "Tentar de novo" (sem redirect). `onError` em QueryCache/MutationCache: 401 `UNAUTHENTICATED` → `queryClient.clear()` + navigate login `motivo=expirada`, replace. Logout: POST → clear → `router.invalidate()` → `/login?motivo=saiu` replace; `pageshow` persisted → invalidate. SW nunca cacheia `/api/*`. Home: card de `/api/status` (canal, env, commit).

**Revisão visual (fechamento):** 390×844 e 1280×800, claro/escuro; estados acima; sem scroll horizontal (390 e 320); tokens (grep sem classes cruas); inputs ≥16px; fonte só da própria origem e sem violação de CSP; contraste AA (texto 4,5:1; bordas/foco 3:1); Tab order e anel de foco; alvos ≥44px (48 no login); semântica/labels/aria; atributos `autocomplete`/`inputmode`/`enterkeyhint`; colar "123 456"; redirect preservado e `//evil.example` → `/`; sem flash; Voltar após logout. Manual no aparelho do Yuri: gerenciador de senha salva/preenche; `one-time-code` sugerido.


## Fechamento (2026-10-01)

**Entregue:** YuFin no ar no Railway (domínio em `PUBLIC_ORIGIN`; serviço `yufin` + Postgres privado). Login web só com senha, sessão por cookie (30 d / 7 d sem uso); MCP de produção `yufin` conectado no Claude Code; papel `yufin_app` restrito criado pelo preDeploy; deploy automático da `main` com Wait for CI; infraestrutura como código em `.railway/railway.ts`; `pnpm prod:setup` configura todos os segredos de produção num comando.

**Testes:** api 198 (+20 opt-in Postgres), contracts 12, mcp 32, web 35, e2e 5, todos verdes. Verificação ao vivo: `/api/health` 200, `/api/status` e `/mcp` sem credencial 401, HSTS presente, login do Yuri ok no desktop e no celular.

**Segurança:** gate G1 antes do deploy, com achados corrigidos. Depois o escopo foi simplificado a pedido do Yuri (TOTP removido, sondas da T12 reduzidas a um smoke test).

**Dívidas:**
- Drill de backup (T13) adiado para depois da primeira importação, quando houver dado real. Até lá, o banco de produção está vazio.
- Rotacionar a senha do `postgres`, que apareceu numa transcrição (banco sem acesso público; risco baixo).
- O IaC não expõe `watchPatterns`: um push só de docs também faz redeploy.
