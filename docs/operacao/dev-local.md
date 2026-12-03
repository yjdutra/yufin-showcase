# Desenvolvimento local

Guia para rodar o YuFin na sua máquina. Tudo roda sem Docker e sem Postgres instalado: em dev o banco é o PGlite (Postgres em WASM) gravado em `.data/dev`.

## Pré-requisitos

- **Node 24** via nvm (o `.nvmrc` da raiz fixa a versão): `nvm install && nvm use`. O `package.json` exige `>=24.11 <25`.
- **pnpm 12** via corepack: `corepack enable` (o `packageManager` do `package.json` escolhe a versão exata).

## Instalar

```bash
pnpm install
```

O pnpm recusa versões publicadas há menos de 24 h (`minimumReleaseAge` em `pnpm-workspace.yaml`). Se uma dependência do dia falhar, fixe a versão anterior no catalog.

## Gerar o token do MCP

```bash
pnpm mcp:token
```

O comando imprime um par, uma única vez (nada é gravado em disco):

1. `YUFIN_TOKEN=<token>`: o comando imprime com esse nome, mas em dev grave como **`YUFIN_DEV_TOKEN`**. Fica no **cliente** (Claude Code), em `.claude/settings.local.json` (ignorado pelo git), dentro do bloco `env`:

   ```json
   {
     "env": {
       "YUFIN_DEV_TOKEN": "<token gerado>"
     }
   }
   ```

   Se o arquivo já existir, acrescente a chave ao `env` existente em vez de sobrescrever.

2. `MCP_TOKEN_SHA256=<hash>`: fica no **servidor**, no `.env` da raiz (ignorado pelo git). Em produção é variável do Railway. Para rotacionar sem downtime, use `<novo>,<antigo>` (máximo 2 hashes) e remova o antigo depois.

Reinicie a API e o Claude Code depois de gravar. Nunca cole o token em commit, doc ou chat.

## Login web em dev

A SPA exige login (só senha). Gere o hash de dev no **seu terminal** (exige TTY; recusa rodar com saída redirecionada):

```bash
pnpm auth:setup
```

Digite a senha duas vezes (12 caracteres ou mais, sem eco). O comando imprime `WEB_PASSWORD_HASH='…'` uma vez: cole a linha no `.env` da raiz (com as aspas simples, por causa dos `$`) e reinicie a API. Sem ela, `/api/auth/login` responde 503. Uma `WEB_TOTP_SECRET` antiga no `.env` é ignorada (pode apagar). Senha e token de dev são **diferentes** dos de produção (em produção: `pnpm auth:setup --railway`, ver `deploy.md`); trocar a senha derruba as sessões. Em dev (http) o cookie se chama `yufin_session`; em produção, `__Host-yufin_session`.

Depois de atualizar o repositório, rode `pnpm db:migrate` (a `0004_drop_totp_step` remove a coluna do TOTP de `auth_sessions`).

## Subir em desenvolvimento

```bash
pnpm dev
```

Sobe em paralelo (via turbo):

| Processo | Endereço | Observação |
|---|---|---|
| API (Fastify, `node --watch`) | `127.0.0.1:3000` | só loopback; lê `.env` da raiz se existir |
| Web (Vite) | `0.0.0.0:5173` | proxy de `/api` para a API; `/mcp` não passa pelo Vite |

A porta do Vite é fixa (`strictPort`): se estiver ocupada, o comando falha em vez de trocar de porta.

### Acesso pelo celular (LAN)

Com o celular na mesma rede Wi-Fi, abra `http://<ip-da-máquina>:5173`. Para descobrir o IP:

```bash
ip -4 -br addr        # procure a interface de rede local (ex.: 192.168.x.x)
hostname -I           # alternativa curta
```

Só o Vite fica exposto na LAN. A API continua em loopback e recebe `/api` pelo proxy. Se não abrir, confira o firewall da máquina (porta 5173/tcp).

## Conectar o Claude Code

Há dois servidores MCP, com tokens separados:

| Servidor | Onde | Config | Token |
|---|---|---|---|
| `yufin-dev` | local (`127.0.0.1:3000`) | `.mcp.json` do projeto | `YUFIN_DEV_TOKEN` no `env` de `.claude/settings.local.json` |
| `yufin` | produção (Railway) | escopo do usuário (`~/.claude.json`), registrado por `pnpm prod:setup mcp` | token de produção no header, só em `~/.claude.json` (ver `docs/operacao/deploy.md`, seção 10) |

Os agentes de desenvolvimento usam só o `yufin-dev`; o `yufin` de produção é bloqueado para eles e pede confirmação neste repo. O `.mcp.json` aponta para `${YUFIN_URL:-http://127.0.0.1:3000}/mcp` com `Authorization: Bearer ${YUFIN_DEV_TOKEN}`. O `pnpm dev` precisa estar rodando **antes** de abrir o Claude Code; se o servidor subir depois, use `/mcp` → yufin-dev → Reconnect. Trocar o `YUFIN_DEV_TOKEN` (ex.: rotação) exige reiniciar o Claude Code, porque o `env` do `settings.local.json` só é lido na abertura.

1. Gere o token e grave `YUFIN_DEV_TOKEN` e `MCP_TOKEN_SHA256` (seções acima).
2. Suba a API (`pnpm dev`).
3. **Reinicie a sessão do Claude Code** (variáveis de `settings.local.json` e `.mcp.json` são lidas no início).
4. Confira com `claude mcp list`: o servidor `yufin-dev` deve aparecer como conectado. Na primeira vez, aprove o servidor do projeto.

Para apontar o `yufin-dev` para outra instância local (outra porta), defina `YUFIN_URL` no `env` do `settings.local.json`. Não use o `.mcp.json` para produção.

## Servir como em produção

```bash
pnpm serve
```

Faz o build do web e sobe um único processo Fastify com `/api`, `/mcp` e a SPA (`apps/web/dist`), escutando em `0.0.0.0:3000` (`HOST=0.0.0.0`). Use para validar o comportamento de produção localmente.

## Banco de dados

Em dev, sem `DATABASE_URL`, a API usa PGlite em `.data/dev` (ignorado pelo git; o diretório é criado e migrado no primeiro boot). Com `DATABASE_URL` definida, usa Postgres via `pg`.

| Comando | O que faz |
|---|---|
| `pnpm db:generate` | gera migration SQL a partir do schema Drizzle (`apps/api/drizzle/`) |
| `pnpm db:migrate` | aplica migrations pendentes |
| `pnpm db:reset` | apaga e recria o banco de dev (destrutivo; respeita o lock) |

Regras de migration (detalhes no ADR 0005):

- Toda tabela de negócio termina com `SELECT yufin_attach_audit('<tabela>');`.
- Nunca escreva o marcador `--> statement-breakpoint` dentro de comentário SQL: o migrator divide o arquivo nele.
- Comandos de uma migration customizada são separados por `--> statement-breakpoint`.

### Lock do PGlite

O PGlite não aceita dois processos no mesmo diretório (corrompe o banco). A API grava um lock por PID em `.data/dev.lock`; `pnpm dev`, `db:migrate` e `db:reset` respeitam. Por isso não rode `pnpm db:migrate` enquanto `pnpm dev` estiver ativo: pare o dev antes (a API migra sozinha ao subir).

Banco em memória, descartável (útil para testes): `PGLITE_DIR=memory://`.

## Qualidade

| Comando | Quando | O que faz |
|---|---|---|
| `pnpm check` | sempre, antes de concluir | Biome (lint + format) em tudo e typecheck dos pacotes (turbo, com cache) |
| `pnpm test:etapa` | fechamento de etapa | `check` + testes (unitários e e2e) só dos pacotes afetados desde a ref git da etapa (`ETAPA_REF` ou primeiro argumento sobrescrevem) |
| `pnpm test:full` | antes de release | todos os testes e e2e de todos os pacotes |

Correção automática de formato e imports: `pnpm biome check --write .`.

## Troubleshooting

**Porta ocupada (`EADDRINUSE` na 3000 ou Vite "Port 5173 is already in use").**
Há outra instância rodando. Encontre e encerre: `ss -ltnp | grep -E ':(3000|5173)'`, depois `kill <pid>`. Não mude a porta do Vite: o proxy e o acesso pelo celular contam com a 5173.

**Erro de lock do PGlite.**
Outro processo usa `.data/dev`. Pare o `pnpm dev` (ou o processo indicado na mensagem) e repita. Se o processo do PID não existe mais, o lock é obsoleto: apague `.data/dev.lock`. Em último caso, `pnpm db:reset` recria o banco de dev.

**`/mcp` responde 503.**
A API subiu sem `MCP_TOKEN_SHA256`: o MCP fica desligado por segurança. Gere o par (`pnpm mcp:token`), grave o hash no `.env` da raiz e reinicie a API.

**`/mcp` responde 401.**
O token enviado não bate com o hash do servidor. Confira: `YUFIN_DEV_TOKEN` em `.claude/settings.local.json` é o mesmo do qual saiu o hash do `.env`; a sessão do Claude Code foi reiniciada depois de gravar; não há espaço ou quebra de linha sobrando no valor. Se perdeu o token, gere outro par (não há como recuperá-lo).

**`/mcp` responde 403.**
Host ou Origin fora da lista permitida. O padrão aceita `localhost`, `127.0.0.1` e `[::1]`; use `http://localhost:3000` ou ajuste `ALLOWED_HOSTS` (hostnames sem porta, separados por vírgula).

**`/api/status` responde 401 no navegador.**
Esperado sem sessão: faça login em `/login`. `GET /api/health` e `GET /api/auth/session` são públicos.

**Login responde 503 (`AUTH_NOT_CONFIGURED`).**
Falta `WEB_PASSWORD_HASH` no `.env`: rode `pnpm auth:setup` (seção "Login web em dev") e reinicie a API.

**Login responde 403 pela LAN.**
Sem `PUBLIC_ORIGIN` (dev), o `Origin` precisa ter o mesmo host do `Host`; acesse sempre pelo mesmo endereço (`http://<ip>:5173`) e não misture `localhost` com o IP. O proxy do Vite repassa o `Host` original (`changeOrigin: false`).

**Login responde 429 (`TOO_MANY_ATTEMPTS`).**
5 senhas erradas seguidas bloqueiam o IP por 60 s (dobrando até 15 min), e há um limite de 10 tentativas por minuto. Espere o `Retry-After` ou reinicie a API (o bloqueio fica em memória).

**Celular não abre `:5173`.**
Confirme que está na mesma rede, que o IP é o da interface certa (`ip -4 -br addr`) e que o firewall libera a porta.
