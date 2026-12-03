# ADR 0011 — Produção no Railway: imagem, deploy, papéis do Postgres e backup

Status: **Aceito**, 2026-09-30 · Etapa 02 (plano Hobby e MCP de prod no escopo do usuário decididos pelo Yuri)

## Contexto

O ADR 0002 fixou um serviço único com Postgres no projeto Railway `yu-fin`, com deploy a partir do repo privado `yjdutra/YuFin`. Falta definir como esse serviço vira imagem, como as migrations rodam sem dar ao app poder de dono do banco, como o backup funciona no plano Hobby e como o MCP de produção chega ao Claude Code sem expor o token. O resíduo A3 do ADR 0006 (quem é dono das tabelas pode desligar os triggers) também precisa ser fechado.

## Decisão

- **Imagem.** Dockerfile multi-stage sobre `node:24.21.0-bookworm-slim`, fixado por digest:
  - Copia o monorepo com os `node_modules` do pnpm e seus symlinks (`@yufin/*` → `packages/*`) e roda a fonte TS por type stripping (ADR 0009). Sem `pnpm deploy` e sem bundle.
  - Só a web é compilada (`apps/web/dist`).
  - `NODE_ENV=production` fica fixo na imagem, e o processo roda como `USER node`.
  - O `.dockerignore` é restritivo: deixa fora `.git`, `.claude`, `docs`, testes, `.env*` e `.mcp.json`.
- **Deploy.** `railway.json` com builder `DOCKERFILE` e `watchPatterns` (mudanças só em docs não disparam deploy). `preDeployCommand` roda `node apps/api/src/db/migrate.ts`. O healthcheck é `/api/health`, que nunca exige `Host`, porque a requisição chega com `healthcheck.railway.app`. Restart `ON_FAILURE` (5). O autodeploy da `main` só acontece depois do CI (**Wait for CI**). O CI roda `pnpm check` + gitleaks (histórico completo), com Actions fixadas por SHA e o binário do gitleaks verificado por checksum.
- **Papéis do Postgres.**
  - O preDeploy conecta como dono (`MIGRATION_DATABASE_URL`), aplica as migrations e roda `ensureAppRole`, que é idempotente.
  - O app conecta como **`yufin_app`**: só DML em `public` e leitura de `drizzle.__drizzle_migrations`. Sem CREATE, sem TRUNCATE, sem TRIGGER e sem ser dono de nada. Sem ser dono, `ALTER TABLE ... DISABLE TRIGGER` é negado, e isso fecha o A3.
  - **Asserção no boot** (prod + `pg`): o boot falha se o papel tiver `rolsuper`, `rolbypassrls` ou `rolcreaterole`, se for dono de tabela em `public`, se tiver TRUNCATE em `audit_log` ou se faltar migration. Em seguida, o processo é reexecutado com `process.execve` sem `MIGRATION_DATABASE_URL` e `APP_DB_PASSWORD`: `delete process.env.X` não limpa `/proc/self/environ` (o valor continuaria legível por qualquer primitiva de leitura de arquivo), e a reexecução limpa.
- **Resíduo aceito.** O Railway compartilha variáveis entre o preDeploy e o processo, então a credencial do dono existe no ambiente do container. O papel restrito protege contra abuso pela via SQL (bug, injeção), mas **não contra RCE** no processo. A reexecução com `process.execve` tira a credencial do `/proc/self/environ` do processo do app, mas o ambiente do container no Railway continua a tê-la.
- **Rede e HTTP.**
  - O Postgres fica só na rede privada: o TCP proxy é removido e conferido pela CLI. `DATABASE_URL` é montada por referência ao domínio privado.
  - `trustProxy` de **1 hop** (`TRUST_PROXY_HOPS`, de 0 a 3, default 0): o edge do Railway acrescenta o IP real ao fim do `X-Forwarded-For`. Implementado como função `(addr, hop) => hop < hops` — no Fastify 5.12.5 `trustProxy: <número>` não confia em proxy algum (todos os clientes teriam o IP do edge e o throttle travaria o login de todos).
  - `@fastify/helmet` com CSP estrita (`default-src 'self'`, `frame-ancestors 'none'`, `object-src 'none'`, sem inline). A fonte é servida pela própria origem. HSTS e `upgrade-insecure-requests` só em prod. Também `Referrer-Policy: no-referrer` e COOP/CORP `same-origin`.
  - Obrigatórias em prod: `PUBLIC_ORIGIN` (origem https pura), `WEB_PASSWORD_HASH`, `WEB_TOTP_SECRET` e `TRUST_PROXY_HOPS`. Se houver variável `RAILWAY_*` com `NODE_ENV` diferente de `production`, o boot falha.
- **Backup no Hobby.** Os backups de volume entram se o painel oferecer. O backup **garantido** é um `pg_dump --format=custom` pelo túnel `railway connect`, que o Yuri roda no terminal dele. Cada dump é restaurado num `postgres:<major>` descartável e o drill fica registrado no `deploy.md`. Os dumps ficam fora do git. Backup off-site automático só na Etapa 12.
- **MCP de produção.** `yufin` = produção, no **escopo do usuário** (`~/.claude.json`). O token de prod fica no **chaveiro do sistema** (GNOME Keyring, `secret-tool`, atributos `service=yufin attribute=mcp-prod`) e o Claude Code o lê a cada conexão por um `headersHelper` (`scripts/yufin-prod-mcp-headers.sh`, sem segredo); nada em texto puro em `~/.claude.json`, no repo ou no histórico do shell. Como o escopo de usuário expõe `mcp__yufin__*` a todos os subagentes, os agentes de dev ficam bloqueados para ele e as chamadas ao `yufin` neste repo pedem confirmação. `yufin-dev` fica no `.mcp.json` do projeto, com `${YUFIN_DEV_TOKEN}`. Senha, TOTP e token MCP de prod são distintos dos de dev.
- **Operação.** O agente roda a CLI do Railway com aprovação do Yuri em cada comando. Segredos só pelo Yuri (painel ou `--stdin`). `railway up/down/delete` e `git push` estão negados. **`railway setup agent` foi recusado:** o MCP do Railway contornaria os denys de CLI. A região é US East, e o domínio fica em `*.up.railway.app` até haver um próprio.

## Alternativas descartadas

- **`pnpm deploy` ou bundle (esbuild)**: imagem menor, mas diverge do dev (fonte TS) e acrescenta um build com sourcemaps. Os symlinks funcionam.
- **Railpack/Nixpacks**: menos controle sobre base, digest, usuário e conteúdo da imagem.
- **App conectando como `postgres`**: TRUNCATE e DISABLE TRIGGER contornariam a auditoria.
- **Migrations no boot do app**: o processo que serve tráfego precisaria de DDL a vida toda.
- **Plano Pro pelos backups nativos**: custo sem necessidade. O `pg_dump` testado basta para um usuário.
- **IaC `.railway/` já**: formato novo e ainda em transição.

## Consequências

- ~~Pendência: migrar o `railway.json` para IaC~~ feito em 2026-09-30 (`.railway/railway.ts`; ver revisão abaixo).
- Rollback = redeploy da imagem anterior. Migration não volta, então as migrations seguem expand/contract, com `pg_dump` antes de qualquer mudança destrutiva.
- Até a Etapa 12, o RPO é o último drill manual. Imagem estimada em ~400–450 MB.
- **[verificar no 1º deploy]:** preDeploy exec × shell, nomes `RAILWAY_ENVIRONMENT_ID` e `${{Postgres.*}}`, formato do XFF (sonda na T12).

## Revisão 2026-09-30: simplificação (decisão do Yuri)

- MCP de produção: sem chaveiro/`headersHelper`. `pnpm prod:setup` registra o `yufin` no escopo de usuário com o token no header (`~/.claude.json`) e grava os segredos no Railway por `--stdin`.
- Login web só com senha (ADR 0010, revisão). Onde este ADR citar TOTP ou chaveiro, vale esta revisão.
- Deploy: `railway.json` substituído por `.railway/railway.ts` (IaC): no primeiro deploy o config-as-code não foi aplicado (preDeploy/healthcheck nulos). `watchPatterns` saiu (o IaC não o expõe); push só de docs também redeploya, custo aceito.
