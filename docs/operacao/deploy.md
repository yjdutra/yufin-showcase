# Deploy no Railway

Guia de operação de produção do YuFin. Decisões de fundo: ADR 0010 (autenticação web) e ADR 0011 (produção no Railway). Itens marcados **[verificar]** só se confirmam no primeiro deploy real; depois de confirmados, remova a marca.

## 1. Topologia

- **Um serviço** `yufin` (Fastify: `/api`, `/mcp` e a SPA) + **Postgres** gerenciado do Railway, região US East.
- O Postgres fica só na rede privada (`RAILWAY_PRIVATE_DOMAIN`). O TCP proxy público deve estar **desligado**.
- Autodeploy a partir da `main` do GitHub privado. A CI (GitHub Actions) roda `pnpm check` e gitleaks; no Railway, **Wait for CI** ligado.
- Imagem: `Dockerfile` multi-stage (Node 24, digest fixo), sem bundle e sem `pnpm deploy`; roda como usuário `node`. Testada localmente na T10: 442 MB, build em ~11 s com cache.
- **IaC em `.railway/railway.ts`** (SDK `railway`, devDependency da raiz): fonte GitHub `main` com **Wait for CI** (`checkSuites`), preDeploy de migrations, healthcheck `/api/health` (timeout 120 s), variáveis como `preserve()` (valores só no Railway). Builder Dockerfile por detecção. Aplicar mudanças: `railway config plan` → `railway config apply` (terminal do Yuri; conferir `0 to destroy`).
- Lição do primeiro deploy (2026-09-30): o `railway.json` não foi aplicado (preDeploy e healthcheck vieram nulos e o app caiu sem o papel `yufin_app`). Migrado para IaC; o `railway.json` foi removido.
- Dois papéis no Postgres: `postgres` (dono; só o preDeploy usa) e `yufin_app` (o app; sem superusuário, sem TRUNCATE nem TRIGGER). O app recusa subir com privilégio demais ou com migration faltando.

## 2. Pré-requisitos

- Conta Railway (plano Hobby) e repositório GitHub privado com o GitHub App do Railway autorizado só nesse repo.
- 2FA ligado nas contas do GitHub e do Railway.
- Node 24 e pnpm 12 locais (para `pnpm auth:setup` e `pnpm mcp:token`).
- Docker local (teste de imagem e drill de backup). Opcional: Railway CLI 5.63.1.

## 3. Variáveis (nomes e origem; nunca valores)

| Variável | Quem gera / origem | Obrigatória | Quem lê |
|---|---|---|---|
| `NODE_ENV` | fixa na imagem (`production`) | sim | API |
| `HOST` | fixa na imagem (`0.0.0.0`) | sim | API |
| `WEB_DIST` | fixa na imagem (`apps/web/dist`) | sim | API |
| `PORT` | injetada pelo Railway | sim | API |
| `RAILWAY_ENVIRONMENT_ID` | injetada pelo Railway (guarda: força `NODE_ENV=production`) | automática | API |
| `RAILWAY_GIT_COMMIT_SHA` | injetada pelo Railway | automática | `/api/status` |
| `APP_DB_PASSWORD` | `pnpm prod:setup` (64 hex aleatórios) | sim | preDeploy; referenciada em `DATABASE_URL` |
| `DATABASE_URL` | referência: `postgresql://yufin_app:${{APP_DB_PASSWORD}}@${{Postgres.RAILWAY_PRIVATE_DOMAIN}}:5432/${{Postgres.PGDATABASE}}` | sim | API |
| `MIGRATION_DATABASE_URL` | referência: `${{Postgres.DATABASE_URL}}` (usuário dono) | sim | preDeploy (migrate) |
| `PUBLIC_ORIGIN` | `https://<domínio gerado>`, só esquema://host, sem barra final; definir **depois** de gerar o domínio | sim | API (CSRF, cookie, Host do `/mcp`) |
| `TRUST_PROXY_HOPS` | `1` | sim | API (IP real no rate limit) |
| `MCP_TOKEN_SHA256` | `pnpm prod:setup` (hash; até 2, separados por vírgula) | sim | API (`/mcp`) |
| `MCP_TOKEN_SHA256_CLAUDE` / `MCP_TOKEN_SHA256_AGENTE` | `pnpm prod:setup mcp` / `mcp-agente` (hash de cada cliente; o script monta `MCP_TOKEN_SHA256` com os dois) | não | só o script |
| `WEB_PASSWORD_HASH` | `pnpm prod:setup` (ou `pnpm auth:setup --railway`) no terminal do Yuri | sim | API (login) |
| `ALLOWED_HOSTS` | opcional; o domínio de `PUBLIC_ORIGIN` já é aceito | não | API |
| `LOG_LEVEL` | opcional (`info`) | não | API |

Regras:

- Segredos só em variáveis do Railway: nunca em repositório, log, journal ou saída de `--json`/`--kv`.
- **O preDeploy usa o ambiente do serviço e valida a configuração inteira de produção** (verificado na T10: sem `DATABASE_URL`, `PUBLIC_ORIGIN`, `WEB_*`, `MCP_TOKEN_SHA256` e `TRUST_PROXY_HOPS` o migrate recusa). Por isso todas as variáveis precisam existir antes do primeiro deploy. Na primeira vez, o papel `yufin_app` ainda não existe e isso não atrapalha: o migrate só conecta como dono e cria o papel.
- O boot do app apaga `MIGRATION_DATABASE_URL` e `APP_DB_PASSWORD` do `process.env`. Para a credencial não ficar legível em `/proc/self/environ` (`delete process.env` não limpa esse arquivo), o `main` reexecuta o processo com `process.execve` sem essas variáveis. Resíduo aceito (ADR 0011): o Railway mantém a credencial do dono no ambiente do container e o papel restrito protege contra abuso de SQL, não contra execução de código arbitrário.
- Trocar `WEB_PASSWORD_HASH` derruba todas as sessões web. O login é só com senha (ADR 0010, revisão 2026-09-30); uma `WEB_TOTP_SECRET` que tenha sobrado no serviço é ignorada e pode ser apagada.

## 4. Primeiro deploy

Cada comando abaixo altera a conta: o Yuri executa ou aprova. Segredos nunca passam por agente.

### 4.1 Segredos: um comando (`pnpm prod:setup`)

No terminal do Yuri, na raiz do repo (com `railway login` e `railway link` feitos), **depois** do passo 3 da tabela abaixo:

```
pnpm prod:setup
```

Ele pede a senha do site duas vezes (sem eco, 12+ caracteres) e grava, sem mostrar nada:
`WEB_PASSWORD_HASH`, `APP_DB_PASSWORD` (aleatória) e `MCP_TOKEN_SHA256` no serviço `yufin` (`--stdin --skip-deploys`), e registra o MCP `yufin` (produção) no escopo de usuário do Claude Code com o token no header. Para refazer só uma parte: `pnpm prod:setup senha|banco|mcp`.

Guarde só a senha do site no gerenciador de senhas; o resto pode ser regenerado a qualquer momento.

### 4.2 Passo a passo (ordem importa)

| # | Passo | Painel | CLI |
|---|---|---|---|
| 1 | Criar o Postgres | New > Database > PostgreSQL | `railway add --database postgres --json` |
| 2 | Desligar o TCP proxy | Postgres > Settings > Networking | `railway tcp-proxy list --service Postgres --json`; `railway tcp-proxy delete <id> --yes` |
| 3 | Criar o serviço **sem repositório** (evita build sem variáveis) | New > Empty Service `yufin` | `railway add --service yufin` |
| 4 | Variáveis sem segredo | Service > Variables | `railway variable set K=V --service yufin --skip-deploys` |
| 4b | Os 3 segredos (`APP_DB_PASSWORD`, `MCP_TOKEN_SHA256`, `WEB_PASSWORD_HASH`) | — | `pnpm prod:setup` no terminal do Yuri (seção 4.1) |
| 5 | Gerar o domínio | Settings > Networking > Generate Domain (porta 3000) | `railway domain --service yufin --port 3000` |
| 6 | Definir `PUBLIC_ORIGIN=https://<domínio gerado>` | Variables | `railway variable set PUBLIC_ORIGIN=... --service yufin --skip-deploys` |
| 7 | Ligar **Wait for CI** | Settings > Source > Wait for CI | só painel |
| 8 | Conectar o repositório (dispara o primeiro deploy) | Settings > Source > GitHub repo, branch `main` | `railway service source connect --repo yjdutra/YuFin --branch main --service yufin` **[verificar se dispara deploy]** |
| 9 | Limite de gasto | Usage > limits | `railway usage limit set --soft ... --hard ...` |

Variáveis do passo 4: `TRUST_PROXY_HOPS=1`, `LOG_LEVEL=info`, `MIGRATION_DATABASE_URL` e `DATABASE_URL` por referência (seção 3). Confira no serviço do Postgres os nomes reais `RAILWAY_PRIVATE_DOMAIN`, `PGDATABASE` e `DATABASE_URL` **[verificar]** e o major do Postgres (a prova local usou 17).

Se o passo 8 não conectar pela CLI, autorize o GitHub App do Railway só no repo `YuFin` e conecte pelo painel. O push é feito pelo Yuri (Sync Changes do VS Code).

### 4.3 O que acompanhar no primeiro deploy

1. Build da imagem.
2. preDeploy: o log deve mostrar `migrations aplicadas (pg): 5, última: 0004_drop_totp_step` e `papel yufin_app: criado, senha definida, privilégios reaplicados`. **[verificar]** que o login do `yufin_app` pela rede privada passa no `pg_hba` do template (se não passar, o migrate falha cedo, com o SQLSTATE).
3. Novo processo sobe, healthcheck `/api/health` responde 200 e o tráfego passa.
4. Abra `https://<domínio>/`, entre com a senha. Em `/api/status`, `db.driver` deve ser `pg`.
5. Registre o drill de backup (seção 8) **antes** do primeiro dado real.

### 4.4 Prova local da imagem (T10, sem Railway)

Reproduz o que o Railway fará: `docker build`, Postgres 17 descartável em rede docker privada, preDeploy dentro da imagem, depois o app com a role `yufin_app`.

| Verificação | Resultado |
|---|---|
| Build | 442 MB, ~11 s com cache |
| preDeploy 1x e 2x (idempotente) | exit 0 nas duas; ~1 s cada; 1ª `papel criado, senha definida`, 2ª `existente, senha inalterada` |
| `/api/health` | 200 (também com `Host: healthcheck.railway.app`) |
| `/` | 200, SPA, CSP estrita + HSTS + nosniff + `Referrer-Policy: no-referrer` |
| `/api/status` sem sessão | 401 |
| `/mcp` sem token / token errado | 401 / 401 |
| `/mcp` com token, `get_status` | `db.driver=pg`, `app.env=production`, 4 migrations, `caller.channel=mcp` |
| Login sem `Origin` | 403 |
| Login com `Origin: https://exemplo.invalid` (na época, com TOTP) | 200; cookie `__Host-` com HttpOnly, Secure, SameSite=Strict, Path=/, sem Domain |
| `/api/status` com cookie | 200, `caller.channel=web` |
| Logout, depois `/api/status` com o mesmo cookie | 204, depois 401 |
| `revoke_web_sessions` via MCP | 200 |
| Papel `yufin_app` | sem superusuário, criação de banco/papel ou replicação |
| Log do app | 0 ocorrências de senha, token e `APP_DB_PASSWORD` |

## 5. Fluxo normal

`git push main` > CI (`pnpm check` + gitleaks) > Wait for CI > build da imagem > preDeploy (`node apps/api/src/db/migrate.ts`) > novo processo > healthcheck `/api/health` > tráfego.

O healthcheck chega com `Host: healthcheck.railway.app`: `/api/health` nunca pode exigir Host. Mudanças só em `docs/` ou `.claude/` não disparam deploy (`watchPatterns`).

## 6. Migrations

- Rodam no preDeploy, antes do novo processo, como dono (`MIGRATION_DATABASE_URL`). Se falharem, o deploy não sobe e o anterior continua.
- Toda execução também reaplica papel, senha (só se o login falhar) e privilégios do `yufin_app`; tabelas novas herdam DML por `ALTER DEFAULT PRIVILEGES`, nunca TRUNCATE.
- Compatíveis em duas fases (expand/contract): a versão anterior roda contra o schema novo durante o deploy.
- Migration destrutiva: faça um dump antes (seção 8).
- O app recusa subir se `migrationsApplied` for menor que o `_journal` da imagem.

## 7. Rollback

- **Código:** Deployments > deploy anterior > Redeploy. Funciona enquanto o schema novo for compatível com a versão antiga (expand/contract).
- **Migrations não voltam.** Em último caso: restaurar o dump anterior (seção 8) num banco novo e apontar o serviço para ele.
- Dado errado (não deploy ruim): use `undo_operation` pelo MCP; é o caminho de reversão do negócio.

## 8. Backup e restore

- Ative os backups de volume do Postgres se a aba **Backups** existir no Hobby **[verificar]**. Não são a garantia.
- **A garantia é o drill de restore** em banco descartável, antes do primeiro dado real e depois a cada mudança relevante de schema. Backup automático off-site fica para a Etapa 12.

### 8.1 Roteiro do drill

No terminal do Yuri. Dumps ficam fora do git (`~/backups/yufin/`, permissão 0700), cifrados se saírem da máquina.

1. `railway connect postgres --tunnel-only` (mantém o túnel aberto; anote host e porta locais). A senha do dono não vai para histórico: use `PGPASSWORD` lido de arquivo 0600 ou prompt.
2. Dump (cliente do mesmo major do servidor, via container se preciso):
   `docker run --rm --network host -e PGPASSWORD postgres:<major> pg_dump --format=custom --no-owner -h 127.0.0.1 -p <porta> -U postgres railway > ~/backups/yufin/yufin-AAAAMMDD.dump`
3. Banco descartável: `docker run -d --name yufin-restore -e POSTGRES_PASSWORD=<aleatória> postgres:<major>`.
4. Restore: `pg_restore --no-owner --exit-on-error -U postgres -d postgres` com o dump montado/enviado ao container (crie o banco `railway` antes).
5. Conferir: contagem de linhas das tabelas principais; `select count(*) from drizzle.__drizzle_migrations` igual ao `_journal`; triggers presentes (`audit_log_append_only` bloqueia `UPDATE` em `audit_log`); rodar `node apps/api/src/db/migrate.ts` da imagem contra o banco restaurado deve terminar sem alterar nada e recriar o papel `yufin_app`.
6. Remover o container e o dump de teste; registrar abaixo.

### 8.2 Registro de drills

| Data | Tamanho | Tempo dump / restore | Versão Postgres | Resultado |
|---|---|---|---|---|
| (pendente: depois do primeiro deploy, antes de dado real) | | | | |

## 9. Runbooks

### 9.1 Rotacionar o token do MCP

`pnpm prod:setup mcp` (terminal do Yuri): grava o hash novo no Railway e refaz o `yufin` no Claude Code. Faça **Redeploy** no painel e reconecte o MCP (`/mcp`). O token antigo deixa de valer no deploy.

### 9.2 Rotacionar a senha do banco (`APP_DB_PASSWORD`)

`pnpm prod:setup banco` e redeploy: o preDeploy detecta que o login antigo falha e redefine a senha do `yufin_app` (verificador SCRAM calculado no Node; o texto puro não chega ao Postgres). `DATABASE_URL` acompanha por referência.

### 9.3 Trocar a senha web

`pnpm auth:setup --railway` no terminal do Yuri (raiz do repo com `railway link` feito): pede a senha nova duas vezes e grava `WEB_PASSWORD_HASH` no serviço `yufin` sem disparar deploy (`--skip-deploys`). A senha nova vale a partir do próximo deploy (push ou **Redeploy** no painel). Todas as sessões caem nesse deploy.

### 9.4 Perdi o celular (ou suspeito de sessão alheia)

- **Com o Claude Code funcionando:** peça `revoke_web_sessions` pelo MCP de produção (`yufin`). Derruba todas as sessões web na hora. Se a senha estava salva no aparelho, troque-a também (9.3).
- **Sem MCP:** troque a senha (9.3) e faça o redeploy. Trocar a senha invalida as sessões.
- O token do MCP não está no celular; rotacione (9.1) só se o aparelho também guardava esse token.
- Com tentativa de força bruta em curso: o bloqueio é só por IP (teto de 15 min) e não tranca o seu IP; reiniciar o serviço zera os bloqueios (ficam em memória). Se suspeitar que a senha vazou, troque-a (9.3).

### 9.5 preDeploy falhou

1. Leia o log do deploy (a mensagem nunca contém URL ou senha). Causas comuns na seção 11.
2. Corrija a variável ou a migration e faça novo push ou **Redeploy**. O deploy anterior continua no ar enquanto isso.
3. Não edite uma migration já aplicada: crie outra.
4. Se a falha for de login do `yufin_app` (SQLSTATE no log), confira `APP_DB_PASSWORD` e se `DATABASE_URL` referencia a variável certa.

### 9.6 Rollback

Seção 7.

## 10. MCP remoto

O `pnpm prod:setup` (ou `pnpm prod:setup mcp`) registra o servidor `yufin` no **escopo de usuário** do Claude Code (`~/.claude.json`), com `Authorization: Bearer <token>` no header. Decisão do Yuri (2026-09-30): app individual, sem chaveiro/`headersHelper`; o token fica só nesse arquivo da home e no hash do Railway.

- Confira com `claude mcp list` (`yufin` conectado).
- O escopo de usuário expõe `mcp__yufin__*` (produção) a todas as sessões; os agentes de desenvolvimento ficam bloqueados para ele e as chamadas ao `yufin` dentro deste repo pedem confirmação.
- O `.mcp.json` do projeto tem só o `yufin-dev` (local, `YUFIN_DEV_TOKEN`). A URL do MCP vem de `PUBLIC_ORIGIN` no Railway (lida em processo, nunca impressa); o domínio real não fica no repositório (o gitleaks barra qualquer `*.up.railway.app`).
- **Dois clientes, dois tokens.** O Claude Code usa o token de `pnpm prod:setup mcp`; um agente fora do Claude Code (o consultor financeiro no OpenBot) usa o de `pnpm prod:setup mcp-agente <arquivo>`, que escreve `{ url, token }` num arquivo com permissão 600 para quem configura o agente (apague o arquivo depois). Cada script troca só o token do seu cliente. Na auditoria, o ator mostra qual dos dois agiu (`claude-code#<8 hex do hash>`).
- Para trocar o domínio por um subdomínio aleatório: `pnpm prod:setup dominio`. Ele renomeia o domínio do serviço (`yufin-<12 hex>`), grava `PUBLIC_ORIGIN`, redeploya e re-registra o MCP do Claude Code com token novo. Imprime o novo endereço do dashboard (guarde-o) e pede para reiniciar o Claude Code; sessões e favoritos do endereço antigo deixam de valer. O token do agente continua valendo, mas a URL dele precisa ser atualizada no agente.

## 11. Troubleshooting

| Sintoma | Causa provável |
|---|---|
| 401 em `/api/*` | sessão ausente ou expirada (30 dias, ou 7 sem uso); login de novo |
| 401 no `/mcp` | token errado ou hash fora de `MCP_TOKEN_SHA256` |
| 403 `ORIGIN_REJECTED` no login/mutação | `Origin` diferente de `PUBLIC_ORIGIN` (domínio novo? variável com barra final?) |
| 403 no `/mcp` | Host fora de `ALLOWED_HOSTS` e de `PUBLIC_ORIGIN` |
| 503 `AUTH_NOT_CONFIGURED` | `WEB_PASSWORD_HASH` ausente |
| 429 no login | limite por IP ou bloqueio progressivo; espere o `Retry-After` |
| Todos os IPs iguais / throttle global | `TRUST_PROXY_HOPS` incorreto (esperado `1`) |
| Healthcheck falha | boot quebrou (config inválida em production, privilégio do `yufin_app`, migration faltando: ver log) ou porta errada (3000 no domínio, `PORT` do Railway no app) |
| Boot recusa por privilégio | `DATABASE_URL` aponta para o dono (`postgres`) em vez de `yufin_app` |
| Boot recusa por migrations | o preDeploy não rodou ou usou outro banco |
| preDeploy: "Configuração inválida" | falta alguma variável de produção (a lista aparece só com nomes); ver seção 3 |
| preDeploy: "MIGRATION_DATABASE_URL e APP_DB_PASSWORD são obrigatórias" | variáveis do passo 4 ausentes |
| `auth:setup --railway` falha | CLI do Railway ausente, sem `railway login` ou sem `railway link` na raiz do repo; a mensagem do railway aparece na saída |
| Cookie não grava | `PUBLIC_ORIGIN` não é https; em prod o cookie é `__Host-` e exige https |

## 12. Custos

Estimativa Hobby: US$ 5 a 10 por mês (serviço + Postgres). Configure o limite de uso no painel.
