# ADR 0009 — Toolchain: Node 24 type stripping, TS 7 para typecheck, Biome, Vitest

Status: **Aceito**, 2026-09-30 · Etapa 01

## Contexto

Queremos o menor ciclo possível entre editar e rodar, sem etapa de build nos pacotes internos (ADR 0001), e validação rápida (`pnpm check`) durante a execução das etapas, com testes concentrados no fechamento.

## Decisão

- **Runtime:** Node **24 LTS**, rodando `.ts` nativamente (type stripping), sem tsx: `node --env-file-if-exists=../../.env --watch src/main.ts`. drizzle-kit usa seu próprio esbuild.
- **TypeScript 7.0.2** (compilador nativo), **só para typecheck** (`noEmit`). tsconfig base: `target es2024`, `module`/`moduleResolution nodenext`, `strict`, `noUncheckedIndexedAccess`, `verbatimModuleSyntax`, `erasableSyntaxOnly`, `allowImportingTsExtensions`, `skipLibCheck`, `"types": ["node"]` (no TS 7 o default de `types` é `[]` e `baseUrl` foi removido).
- **LSP:** o TS 7 não traz `tsserver`. O plugin de LSP usa **TypeScript 6.0.3 global** (`npm i -g typescript@6.0.3` via nvm, sem sudo; decisão do Yuri). O workspace continua em TS 7.
- **Biome 2.5.14** para lint e formatação. `pnpm check` = `biome check . && turbo run typecheck` (aceita `--filter`).
- **Testes:** Vitest 5 (projects na raiz), fast-check para propriedades de dinheiro e datas, PGlite em memória para integração, cliente MCP oficial para ponta a ponta, Playwright (390×844) para a web.
- **Versões** fixadas no `catalog:` do pnpm com `minimumReleaseAge` de 1 dia; `packageManager` pnpm 12.8.1; `engines.node` 24; `.nvmrc`.

## Alternativas descartadas

- **tsx/ts-node em runtime**: dependência extra e divergência em relação ao que o Node executa nativamente.
- **TS 6 como padrão**: mais lento no typecheck; fica como fallback.
- **ESLint + Prettier**: duas ferramentas e mais configuração; fica como fallback junto com o TS 6.

## Consequências

- Código restrito ao TS "apagável": sem `enum`, `namespace`, parameter properties nem decorators com emit; imports relativos com `.ts`.
- **Risco:** o LSP pode escolher o TS 7 do workspace em vez do 6.0.3 global; conferido na T10, ajustando a configuração do plugin se necessário. O plano de construção §8 ainda cita `sudo npm i -g typescript`; vale a versão fixada aqui.
- **Risco:** type stripping não roda em arquivos com realpath dentro de `node_modules` (ver ADR 0001, Dockerfile da Etapa 02).
- **Fallback geral:** se o TS 7 bloquear (bug de checagem, incompatibilidade com tipos de libs), voltar a TS 6.0.3 + ESLint trocando só o catalog e o script `check`, sem mudar o código.
