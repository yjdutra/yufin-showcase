# ADR 0001 — Monorepo pnpm + Turborepo, pacotes consumidos como fonte TS

Status: **Aceito**, 2026-09-30 · Etapa 01

## Contexto

O YuFin tem três superfícies (API, web, MCP) que compartilham regras financeiras e contratos. Um único desenvolvedor mantém tudo, com agentes trabalhando em paralelo. Queremos typecheck e testes incrementais por pacote (`test:etapa` com `--filter=...[ref]`) sem pagar por pipelines de build internos.

## Decisão

- Monorepo **pnpm** (workspaces) + **Turborepo 2**.
- Layout:
  - `packages/domain`: regras puras, sem I/O; folha do grafo.
  - `packages/contracts`: schemas Zod e cliente tipado; depende **só do zod**.
  - `packages/mcp`: biblioteca que monta o servidor MCP; depende de `contracts`.
  - `apps/api`: processo único; depende de `domain`, `contracts` e `mcp`.
  - `apps/web`: SPA; depende de `contracts`.
- Pacotes internos são consumidos **como fonte TS**: `"type": "module"`, `"exports": { ".": "./src/index.ts" }`, sem `dist`. Só `apps/web` tem build (Vite).
- Regras de código para funcionar com type stripping (ver ADR 0009): imports relativos **com extensão `.ts`**, sem `enum`/`namespace`/parameter properties (`erasableSyntaxOnly`), `verbatimModuleSyntax`, sem `paths` nos pacotes Node (usar `exports`/`imports`).
- Versões de dependências fixadas no **`catalog:`** do `pnpm-workspace.yaml`, com `minimumReleaseAge` de 1 dia (defesa de supply chain). Se a versão mais recente saiu hoje, fixa-se a anterior.
- `turbo.json`: `typecheck` com `dependsOn: ["^typecheck"]` e cache (mudar `domain` invalida `api`); `test` e `test:e2e` sem cache; `dev` persistente.

## Alternativas descartadas

- **Build por pacote (tsc/tsup para `dist`)**: etapa extra em dev e em CI, mapas de origem e watch em cascata sem ganho para um único consumidor.
- **Nx**: mais poderoso, mas pesado e opinativo demais para 5 pacotes.
- **Polyrepo**: versionar contratos entre repositórios contradiz "uma fonte da verdade".

## Consequências

- Mudança em `domain` ou `contracts` é vista imediatamente pela API, pelo MCP e pela web, sem rebuild.
- O grafo de dependências é a fronteira arquitetural: `domain` não importa nada interno; `contracts` não importa `domain` (tipos de dinheiro/data são repetidos como schemas Zod primitivos).
- **Risco (Etapa 02):** o Node recusa type stripping de arquivos cujo realpath está dentro de `node_modules`. `pnpm deploy` copia os pacotes internos para lá, então a imagem quebraria. Fallback no Dockerfile: copiar o monorepo preservando os symlinks do pnpm, ou bundlar a API (esbuild) só para produção.
- `test:etapa` depende de o Turbo enxergar mudanças não commitadas em `--filter=...[ref]`; o QA confirma na primeira execução.
