# ADR 0002 — Serviço único no Railway servindo /api, /mcp e a SPA

Status: **Aceito**, 2026-09-30 · Etapa 01 (decisão D1 do Yuri)

## Contexto

Usuário único, tráfego mínimo, orçamento de operação baixo. Três superfícies precisam do mesmo banco e das mesmas regras. A web e a API na mesma origem eliminam CORS e simplificam cookies de sessão (`__Host-`, `SameSite=Strict`).

## Decisão

- **Um processo Fastify** (`apps/api`) em um serviço Railway, no mesmo domínio:
  - `/api/*`: REST (contratos de `packages/contracts`).
  - `/mcp`: MCP Streamable HTTP, montado como plugin (`packages/mcp`, ADR 0004).
  - `/*`: SPA estática (`apps/web/dist`) via `@fastify/static`, com fallback para `index.html` só em GET com `Accept: text/html` fora de `/api` e `/mcp`. Qualquer outro 404 é JSON.
- **Postgres** do Railway acessível só pela rede privada (TCP proxy público desligado).
- `preDeploy` roda as migrations; healthcheck em `/api/health`.
- Autodeploy da `main` do GitHub privado (D4). Sem `@fastify/cors`.
- Em dev: a API escuta em `127.0.0.1:3000`; só o Vite (`0.0.0.0:5173`, proxy de `/api`) fica exposto na LAN para o celular. O Claude Code fala direto com `127.0.0.1:3000/mcp`. `pnpm serve` (build da web + API em `0.0.0.0`) testa o shell servido pela própria API.

## Alternativas descartadas

- **Três serviços (api, web, mcp)**: triplica deploy, segredos e rede interna, exige CORS e um canal autenticado MCP→API, sem ganho de escala para um usuário.
- **SPA em CDN separada**: outra origem, cookies cross-site e mais uma peça para manter.

## Consequências

- Uma única unidade de deploy, logs e healthcheck. O MCP chega à API in-process, sem rede (ADR 0004).
- **Risco:** o serviço único concentra falhas. Mitigação: healthcheck, política de restart e backup com restore testado na Etapa 02.
- **Risco:** `*.up.railway.app` sempre fica acessível; camadas como Cloudflare Access não substituem a autenticação do app (ADR 0008).
- Limites de corpo: 1 MiB em `/api`, 4 MiB no handler MCP.
- Nota: o plano de construção §3 cita proxy de `/mcp` no Vite; o desenho da Etapa 01 fixou proxy só de `/api` (o Claude Code usa a porta 3000 direto).
